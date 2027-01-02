//! One pending, persisted profile per reader. The Web K window receives only
//! the requested peer and channel scope, never the address book or run ID.
use super::{
    clean, evaluate, numeric_id, pool, Reply, Session, WebAccess, GROUPS, JOB, REOPEN, RETRY,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager};

const PROFILE: &str = include_str!("../webk_profile.js");
const RENEW: &str = include_str!("../webk_renew.js");
// Local pacing, not a Telegram quota. A slow read consumes its own
// interval. Never queue another navigation while a reader is active.
const PROFILE_INTERVAL: Duration = Duration::from_millis(420);
const ERROR_INTERVAL: Duration = Duration::from_secs(2);
const POLL: Duration = Duration::from_millis(85);

// Reservations belong to the still-authorized read. Never re-open a
// cancelled grant, start a new queue, or retry a challenge/rate limit.
#[derive(Default)]
pub(super) struct Recovery {
    run: String,
    spent: u8,
}

impl Recovery {
    fn reserve(&mut self, run: &str, status: &str, attempt: u8, hidden: bool) -> Option<Duration> {
        let limit = match status {
            "moved" | "offline" => 2,
            "timeout" => 1,
            _ => 0,
        };
        if !hidden || attempt >= limit {
            return None;
        }
        if run != self.run {
            self.run = run.to_owned();
            self.spent = 0;
        }
        if self.spent >= 6 {
            return None;
        }
        self.spent += 1;
        Some(Duration::from_secs(if attempt == 0 { 2 } else { 6 }))
    }
}

// Hints from Web K may only shorten the next local status check. They
// cannot advance a Telegram navigation, an error cooldown or a timeout.
fn poll_interval(elapsed: Duration, hint: Option<u32>) -> Duration {
    if elapsed >= Duration::from_secs(3) {
        return Duration::from_millis(200);
    }
    hint.filter(|ms| (24..=85).contains(ms))
        .map_or(POLL, |ms| Duration::from_millis(ms.into()))
}

fn next_start(start: Instant, ok: bool) -> Instant {
    start + if ok { PROFILE_INTERVAL } else { ERROR_INTERVAL }
}
const OUT_OF_SCOPE: &str = "Контакт или канал не входит в текущую очередь.";

fn handle(s: &str) -> bool {
    s.strip_prefix('@').is_some_and(|name| {
        (3..=32).contains(&name.len())
            && name.as_bytes()[0].is_ascii_alphabetic()
            && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
    })
}

fn channel_id(s: &str) -> bool {
    s.strip_prefix('-').is_some_and(numeric_id)
}

#[derive(PartialEq, Debug)]
pub(super) struct Grant {
    card: String,
    stamp: String,
    channel: Option<String>,
    pub retry: bool,
}

pub(super) struct Scope {
    pub run_id: String,
    pub queued: HashMap<String, Grant>,
}

impl Scope {
    // Cache IDs only. A successful checkpoint replaces the scope from the
    // committed document. Lock, cancellation and navigation revoke it.
    pub(super) fn committed(data: &Value) -> Option<Self> {
        Self::new(data, data["profileRun"]["id"].as_str()?).ok()
    }

    fn new(data: &Value, run_id: &str) -> Reply<Self> {
        let run = &data["profileRun"];
        if run_id.is_empty() || run_id.len() > 64 || run["id"] != run_id {
            return Err(OUT_OF_SCOPE.into());
        }
        let saved: HashSet<_> = data["contacts"]
            .as_array()
            .ok_or(OUT_OF_SCOPE)?
            .iter()
            .filter_map(|card| {
                Some((
                    card["id"].as_str()?,
                    card["tgId"].as_str()?,
                    card["updatedAt"].as_str()?,
                ))
            })
            .collect();
        let mut queued = HashMap::new();
        for item in run["items"].as_array().ok_or(OUT_OF_SCOPE)? {
            if item["state"] != "queued" {
                continue;
            }
            let Some(id) = item["tgId"].as_str().filter(|s| numeric_id(s)) else {
                continue;
            };
            let key = format!("tg:{id}");
            let (Some(card), Some(stamp)) = (item["id"].as_str(), item["updatedAt"].as_str())
            else {
                continue;
            };
            if !saved.contains(&(card, id, stamp))
                || !data["reviews"][&key]["archived"].is_null()
                || data["deleted"].get(&key).is_some()
            {
                continue;
            }
            let channel = match &item["channel"] {
                Value::Null => None,
                _ if run["packsOnly"] == true => continue,
                Value::String(s) if s == "linked" || handle(s) || channel_id(s) => Some(s.clone()),
                _ => continue,
            };
            let grant = Grant {
                card: card.to_owned(),
                stamp: stamp.to_owned(),
                channel,
                retry: item["retry"] == true,
            };
            if queued.insert(id.to_owned(), grant).is_some() {
                return Err(OUT_OF_SCOPE.into());
            }
        }
        Ok(Self {
            run_id: run_id.to_owned(),
            queued,
        })
    }

    fn consume(&mut self, id: &str, channel: Option<&str>) -> Reply<Grant> {
        if self.queued.get(id).map(|s| s.channel.as_deref()) != Some(channel) {
            return Err(OUT_OF_SCOPE.into());
        }
        self.queued.remove(id).ok_or_else(|| OUT_OF_SCOPE.into())
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Profile {
    #[cfg(contact_debug)]
    metrics: Option<crate::timings::WebReport>,
    status: String,
    next_ms: Option<u32>,
    issue: Option<String>,
    id: Option<String>,
    bio: Option<String>,
    username: Option<String>,
    telegram_contact: Option<bool>,
    status_icon: Option<String>,
    status_label: Option<String>,
    status_doc_id: Option<String>,
    status_pack_title: Option<String>,
    status_gift: Option<bool>,
    channel: Option<String>,
    channel_id: Option<String>,
    channel_avatar: Option<String>,
    linked: Option<bool>,
    channel_title: Option<String>,
    channel_state: Option<String>,
    channel_bio: Option<String>,
    channel_posts: Option<Vec<Post>>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Post {
    #[serde(rename = "serverId")]
    server_id: Option<i32>,
    text: String,
    date: String,
    thumbnail: Option<String>,
    #[serde(default)]
    authored: bool,
}

fn text(raw: &str, limit: usize) -> String {
    raw.lines()
        .map(|line| line.split_whitespace().collect::<Vec<_>>().join(" "))
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("\n")
        .chars()
        .filter(|c| {
            *c == '\n'
                || (!c.is_control()
                    && !matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}'))
        })
        .take(limit)
        .collect()
}

fn checked(page: Profile, id: &str, channel: Option<&str>) -> Reply<Value> {
    match page.status.as_str() {
        "unavailable" => {
            let issue = match page.issue.as_deref() {
                Some(code @ ("peer" | "panel" | "changed")) => code,
                _ => "unknown",
            };
            return Ok(json!({"status":"unavailable","issue":issue}));
        }
        "deferred" | "offline" | "dialog" | "limited" | "login" | "unsupported" | "cancelled"
        | "moved" => {
            return Ok(json!({"status":page.status}));
        }
        "ok" if page.id.as_deref() == Some(id) => {}
        _ => return Err(OUT_OF_SCOPE.into()),
    }
    let state = match page.channel_state.as_deref() {
        Some(v @ ("available" | "none" | "unknown")) => v,
        _ => return Err(RETRY.into()),
    };
    let mut result = json!({
        "status":"ok", "id":id, "bio":text(page.bio.as_deref().ok_or(RETRY)?,256),
        "channelState":state
    });
    if let Some(username) = page.username.as_deref().filter(|name| handle(name)) {
        result["username"] = json!(username);
    }
    if let Some(flag) = page.telegram_contact {
        result["telegramContact"] = json!(flag);
    }
    if let Some(icon) = page.status_icon.as_deref().and_then(super::thumbnail) {
        result["statusIcon"] = json!(icon);
    }
    if let Some(label) = page.status_label {
        result["statusLabel"] = json!(text(&label, 48));
    }
    // Telegram document IDs are 64-bit. Never round them through JS numbers.
    if let Some(doc) = page.status_doc_id.filter(|s| {
        s.parse::<u64>()
            .is_ok_and(|n| n != 0 && n.to_string() == *s)
    }) {
        result["statusDocId"] = json!(doc);
        if page.status_gift == Some(true) {
            result["statusGift"] = json!(true);
        } else if let Some(name) = page
            .status_pack_title
            .filter(|s| !s.is_empty() && !s.contains(['\n', '\r']) && text(s, 96) == *s)
        {
            result["statusPackTitle"] = json!(name);
        }
    }
    if state == "none" {
        return Ok(result);
    }
    let username = page.channel.as_deref().filter(|name| handle(name));
    let peer = page.channel_id.as_deref().filter(|s| channel_id(s));
    if let Some(name) = username {
        result["channel"] = json!(name);
    }
    if let Some(peer) = peer {
        result["channelId"] = json!(peer);
    }
    if let Some(name) = page.channel_title.as_deref() {
        result["channelTitle"] = json!(clean(name));
    }
    // Seeing a link in a profile grants no access to the channel content.
    let linked = page.linked == Some(true) && peer.is_some();
    if linked {
        result["linked"] = json!(true);
    }
    let allowed = match channel {
        Some("linked") => linked,
        Some(key) => {
            linked && (peer == Some(key) || username.is_some_and(|s| s.eq_ignore_ascii_case(key)))
        }
        None => false,
    };
    if !allowed || state != "available" {
        return Ok(result);
    }
    if let Some(photo) = page.channel_avatar.as_deref().and_then(super::thumbnail) {
        result["channelAvatar"] = json!(photo);
    }
    if let Some(bio) = page.channel_bio {
        result["channelBio"] = json!(text(&bio, 256));
    }
    if let Some(posts) = page.channel_posts {
        if posts.len() > 3 {
            return Err(RETRY.into());
        }
        let mut accepted = Vec::new();
        for post in posts {
            let body = text(&post.text, 500);
            let thumbnail = post.thumbnail.as_deref().and_then(super::thumbnail);
            let Ok(date) = chrono::DateTime::parse_from_rfc3339(&post.date) else {
                continue;
            };
            if (body.is_empty() && thumbnail.is_none())
                || date > chrono::Utc::now()
                || date.timestamp() < 0
            {
                continue;
            }
            let date = date
                .to_utc()
                .to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
            let mut item =
                json!({"text":body,"date":date,"authored":post.authored && !body.is_empty()});
            if let Some(photo) = thumbnail {
                item["thumbnail"] = json!(photo);
            }
            if let (Some(channel), Some(number)) = (
                peer.and_then(|id| id.strip_prefix('-')),
                post.server_id.filter(|v| *v > 0),
            ) {
                item["target"] = json!(format!("post:{channel}:{number}"));
            }
            accepted.push(item);
        }
        result["channelPosts"] = json!(accepted);
    }
    Ok(result)
}

fn begin(
    app: &AppHandle,
    run_id: &str,
    id: &str,
    channel: Option<&str>,
    lane: usize,
    generation: u64,
) -> Reply<(u128, Instant, bool, bool)> {
    let session = app.state::<Session>();
    let _guard = session.guard()?;
    let state = app.state::<WebAccess>();
    let mut access = state.0.lock().map_err(|_| RETRY)?;
    access.current(generation)?;
    if access.active.is_some() {
        return Err(super::BUSY.into());
    }
    if access
        .profiles
        .as_ref()
        .is_none_or(|scope| scope.run_id != run_id)
    {
        access.profiles = Some(Scope::new(&crate::vault::load()?["data"], run_id)?);
    }
    access.readers.available(lane, run_id)?;
    let grant = access
        .profiles
        .as_mut()
        .ok_or(OUT_OF_SCOPE)?
        .consume(id, channel)?;
    let retry = grant.retry;
    access.groups.clear();
    access.page = rand::random();
    let key = access.readers.begin(lane, run_id, id, grant);
    let now = Instant::now();
    let start = access.readers.next[lane].unwrap_or(now).max(now);
    Ok((key, start, retry, access.readers.multiple()))
}

fn start_script(
    key: u128,
    id: &str,
    channel: Option<&str>,
    retry: bool,
    recycle: bool,
    hidden: bool,
) -> String {
    let params = json!(["start", key.to_string(), null, null, {
        "id":id, "channel":channel, "retry":retry, "measure":cfg!(contact_debug),
        "recycle":recycle && hidden, "packs":hidden
    }]);
    format!("(()=>{{\n{GROUPS}\n{PROFILE}\n{JOB}\nreturn webkJob(...{params});\n}})()")
}

// Only one spare opens at a time. A successful handover leaves the
// account window intact and closes the previous disposable tab. Never
// change the hash of a tab with a pending grant or a Telegram blocker.
fn renew(
    app: &AppHandle,
    run: &str,
    lane: usize,
    window: &mut tauri::WebviewWindow,
    live: impl Fn() -> Reply<()>,
) -> Reply<Option<Value>> {
    static REFRESH: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _turn = loop {
        live()?;
        match REFRESH.try_lock() {
            Ok(permit) => break permit,
            Err(std::sync::TryLockError::WouldBlock) => std::thread::sleep(POLL),
            Err(_) => return Err(REOPEN.into()),
        }
    };
    let prepare = format!("(()=>{{\n{GROUPS}\n{RENEW}\nreturn webkRenew();\n}})()");
    let check = |old: &tauri::WebviewWindow| -> Reply<String> {
        live()?;
        let url = old.url().map_err(|_| REOPEN)?;
        if !crate::web_login::allowed(&url)
            || !matches!(url.path(), "/k/" | "/k")
            || url.query().is_some()
            || !matches!(old.is_visible(), Ok(false))
        {
            return Err(REOPEN.into());
        }
        let mut budget = 128;
        evaluate(old, prepare.clone(), &mut budget)
    };
    match check(window)?.as_str() {
        "skip" => return Ok(None),
        "ready" => {}
        s @ ("login" | "offline" | "limited" | "dialog") => return Ok(Some(json!({"status":s}))),
        _ => return Err(REOPEN.into()),
    }
    let anchor = if window.label() == super::LABEL {
        app.state::<WebAccess>()
            .0
            .lock()
            .map_err(|_| RETRY)?
            .readers
            .group(run)
    } else {
        None
    };
    if let Some(group) = anchor.filter(|s| channel_id(s)) {
        let started = Instant::now();
        let mut first = true;
        loop {
            live()?;
            let url = window.url().map_err(|_| REOPEN)?;
            if !crate::web_login::allowed(&url)
                || !matches!(url.path(), "/k/" | "/k")
                || url.query().is_some()
                || !matches!(window.is_visible(), Ok(false))
            {
                return Err(REOPEN.into());
            }
            let script =
                format!("(()=>{{\n{GROUPS}\n{RENEW}\nreturn webkTrim('{group}',{first});\n}})()");
            let mut budget = 128;
            let status: String = evaluate(window, script, &mut budget)?;
            match status.as_str() {
                "trimmed" => {
                    #[cfg(contact_debug)]
                    crate::timings::sample(
                        crate::timings::Stage::HistoryTrim,
                        started.elapsed().as_millis() as u64,
                    );
                    return Ok(None);
                }
                "waiting" if started.elapsed() < Duration::from_millis(2600) => {
                    first = false;
                    std::thread::sleep(POLL)
                }
                "skip" | "waiting" => break,
                s @ ("login" | "offline" | "limited" | "dialog") => {
                    return Ok(Some(json!({"status":s})))
                }
                _ => return Err(REOPEN.into()),
            }
        }
        #[cfg(contact_debug)]
        crate::timings::sample(
            crate::timings::Stage::HistoryMiss,
            started.elapsed().as_millis() as u64,
        );
        match check(window)?.as_str() {
            "skip" => return Ok(None),
            "ready" => {}
            s @ ("login" | "offline" | "limited" | "dialog") => {
                return Ok(Some(json!({"status":s})))
            }
            _ => return Err(REOPEN.into()),
        }
    }
    #[cfg(contact_debug)]
    let _timer = crate::timings::watch(crate::timings::Stage::Refresh);
    let since = Instant::now();
    let next = loop {
        live()?;
        if let Some(next) = pool::fresh(app, lane, window)? {
            break next;
        }
        // A spare temporarily doubles memory. Defer it without consuming
        // the grant, marking a person unavailable or disabling other lanes.
        // Stop growth at a hard limit and wait for pressure to subside.
        #[cfg(contact_debug)]
        crate::timings::sample(crate::timings::Stage::RefreshPressure, lane as u64);
        match check(window)?.as_str() {
            "skip" => return Ok(None),
            "ready" => {}
            s @ ("login" | "offline" | "limited" | "dialog") => {
                return Ok(Some(json!({"status":s})))
            }
            _ => return Err(REOPEN.into()),
        }
        // The account tab was retained to own the shared session. If the
        // first disposable reader is full, return to that healthy tab and
        // free the disposable WebView before trying to allocate another.
        if lane == 0 && window.label() != super::LABEL {
            if let Some(main) = app.get_webview_window(super::LABEL) {
                if matches!(main.is_visible(), Ok(false))
                    && pool::state(&main).as_deref() == Ok("ready")
                    && matches!(check(&main)?.as_str(), "skip" | "ready")
                {
                    live()?;
                    window.destroy().map_err(|_| REOPEN)?;
                    *window = main;
                    #[cfg(contact_debug)]
                    crate::timings::sample(crate::timings::Stage::ReusedAccount, 0);
                    return Ok(None);
                }
            }
        }
        let mut budget = 128;
        let depth: u32 = evaluate(
            window,
            "document.querySelectorAll('#column-center .chat').length".into(),
            &mut budget,
        )?;
        if can_defer(depth) {
            #[cfg(contact_debug)]
            crate::timings::sample(crate::timings::Stage::RefreshDeferred, depth as u64);
            return Ok(None);
        }
        if since.elapsed() >= Duration::from_secs(45) {
            return Err("Мало свободной памяти. Очередь сохранена.".into());
        }
        std::thread::sleep(Duration::from_millis(500));
    };
    let handover = || -> Reply<Option<Value>> {
        let started = Instant::now();
        loop {
            live()?;
            match pool::state(&next)?.as_str() {
                "ready" => break,
                "loading" if started.elapsed() < Duration::from_secs(14) => {
                    std::thread::sleep(Duration::from_millis(160))
                }
                "login" => return Ok(Some(json!({"status":"login"}))),
                _ => return Err(REOPEN.into()),
            }
        }
        match check(window)?.as_str() {
            "ready" => {}
            s @ ("login" | "offline" | "limited" | "dialog") => {
                return Ok(Some(json!({"status":s})))
            }
            _ => return Err(REOPEN.into()),
        }
        live()?;
        if window.label() != super::LABEL {
            window.destroy().map_err(|_| REOPEN)?;
        }
        Ok(None)
    };
    let result = handover();
    if matches!(result, Ok(None)) {
        *window = next;
        #[cfg(contact_debug)]
        crate::timings::sample(crate::timings::Stage::Refreshed, lane as u64);
    } else {
        let _ = next.destroy();
    }
    result
}

fn can_defer(depth: u32) -> bool {
    depth < 48
}

pub(super) fn read(
    app: &AppHandle,
    run_id: &str,
    id: &str,
    channel: Option<&str>,
    lane: usize,
    generation: u64,
) -> Reply<Value> {
    let start_failed = |_: &String| {
        #[cfg(contact_debug)]
        crate::timings::sample(crate::timings::Stage::ProfileStartFailure, 1);
    };
    let name = pool::label(lane).inspect_err(start_failed)?;
    let mut window = pool::find(app, lane)
        .or_else(|| app.get_webview_window(&name))
        .ok_or_else(|| REOPEN.to_owned())
        .inspect_err(start_failed)?;
    let state = app.state::<WebAccess>();
    #[cfg(contact_debug)]
    let opened = Instant::now();
    #[cfg(contact_debug)]
    let mut measurements = (crate::timings::WebReport::default(), 0);
    let (key, mut start, retry, multiple) =
        begin(app, run_id, id, channel, lane, generation).inspect_err(start_failed)?;
    let result = (|| {
        let poll = super::script("poll", key, 0, None);
        let mut first = true;
        let mut renewed = false;
        let mut recoveries = 0;
        let mut budget = 64 * 1024;
        loop {
            {
                let mut access = state.0.lock().map_err(|_| RETRY)?;
                access.readers.check(lane, key)?;
                if first {
                    if let Some(wait) = start.checked_duration_since(Instant::now()) {
                        drop(access);
                        std::thread::sleep(wait.min(POLL));
                        continue;
                    }
                    if let Some(wait) = access.readers.pace(key) {
                        drop(access);
                        std::thread::sleep(wait.min(POLL));
                        continue;
                    }
                    start = Instant::now();
                    access.readers.next[lane] = Some(next_start(start, false));
                }
            }
            if start.elapsed() > Duration::from_secs(90) {
                return Err("Telegram не успел загрузить профиль. Попробуйте позже.".into());
            }
            let url = window.url().map_err(|_| REOPEN)?;
            if !crate::web_login::allowed(&url)
                || !matches!(url.path(), "/k/" | "/k")
                || (multiple && url.query().is_some())
            {
                #[cfg(contact_debug)]
                crate::timings::sample(crate::timings::Stage::RouteFailure, lane as u64);
                return Err(REOPEN.into());
            }
            if first && recoveries > 0 && !matches!(window.is_visible(), Ok(false)) {
                return Ok(json!({"status":"cancelled"}));
            }
            let code = if first {
                start_script(
                    key,
                    id,
                    channel,
                    retry,
                    cfg!(windows) && !renewed,
                    matches!(window.is_visible(), Ok(false)),
                )
            } else {
                poll.clone()
            };
            first = false;
            let reply: Result<Profile, _> = super::evaluate_page(&window, code, &mut budget, true)
                .inspect_err(|_| {
                    #[cfg(contact_debug)]
                    crate::timings::sample(crate::timings::Stage::PageFailure, lane as u64);
                });
            let retry_reason = match &reply {
                Ok(page) if matches!(page.status.as_str(), "moved" | "offline") => {
                    page.status.as_str()
                }
                Err(super::PageError::Timeout) => "timeout",
                _ => "",
            };
            if !multiple && !retry_reason.is_empty() {
                let hidden = matches!(window.is_visible(), Ok(false));
                let mut access = state.0.lock().map_err(|_| RETRY)?;
                access.readers.check(lane, key)?;
                if let Some(wait) =
                    access
                        .readers
                        .recovery
                        .reserve(run_id, retry_reason, recoveries, hidden)
                {
                    // Loop through the usual pace/session/route checks; the
                    // UI can revoke this key during every slice of the wait.
                    #[cfg(contact_debug)]
                    {
                        use crate::timings::{sample, Stage};
                        sample(
                            match retry_reason {
                                "moved" => Stage::RetryMoved,
                                "timeout" => Stage::RetryPageTimeout,
                                _ => Stage::RetryOffline,
                            },
                            wait.as_millis() as u64,
                        );
                        measurements.0 = crate::timings::WebReport::default();
                    }
                    recoveries += 1;
                    first = true;
                    start = Instant::now() + wait;
                    continue;
                }
            }
            let page = reply.map_err(|reason| reason.message(true))?;
            #[cfg(contact_debug)]
            let page = {
                measurements.1 += 1;
                let mut row = page;
                if let Some(data) = row.metrics.take() {
                    measurements.0 = data;
                }
                row
            };
            if page.status == "refresh" && !renewed {
                renewed = true;
                let live = || state.0.lock().map_err(|_| RETRY)?.readers.check(lane, key);
                if let Some(reply) =
                    renew(app, run_id, lane, &mut window, live).inspect_err(|_| {
                        #[cfg(contact_debug)]
                        crate::timings::sample(crate::timings::Stage::RefreshFailure, lane as u64);
                    })?
                {
                    return Ok(reply);
                }
                first = true;
                start = Instant::now();
                continue;
            }
            if page.status != "waiting" {
                #[cfg(contact_debug)]
                if recoveries > 0 && page.status == "ok" {
                    crate::timings::sample(crate::timings::Stage::Recovered, recoveries.into());
                }
                return checked(page, id, channel).inspect_err(|_| {
                    #[cfg(contact_debug)]
                    crate::timings::sample(crate::timings::Stage::ValidationFailure, lane as u64);
                });
            }
            std::thread::sleep(poll_interval(start.elapsed(), page.next_ms));
        }
    })();
    #[cfg(contact_debug)]
    if let Err(reason) = &result {
        use crate::timings::{sample, Stage};
        sample(
            if reason == super::CANCELLED {
                Stage::ViewCancelled
            } else {
                Stage::ReaderFailure
            },
            lane as u64,
        );
    }
    #[cfg(contact_debug)]
    crate::timings::profile(
        result.as_ref().ok(),
        measurements.0,
        lane,
        retry,
        opened,
        start,
        measurements.1,
    );
    let _ = window.eval(super::script("clear", key, 0, None));
    let session = app.state::<Session>();
    let _guard = session.guard()?;
    let mut access = state.0.lock().map_err(|_| RETRY)?;
    let status = result.as_ref().ok().and_then(|v| v["status"].as_str());
    access.readers.finish(lane, key, status)?;
    if status == Some("ok") {
        access.readers.next[lane] = Some(next_start(start, true));
    } else if !matches!(status, Some("unavailable" | "deferred")) && !access.readers.busy() {
        access.profiles = None;
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn retry_is_scoped_to_the_same_hidden_read_and_finite_across_the_queue() {
        let mut budget = Recovery::default();
        for reason in [
            "limited",
            "dialog",
            "login",
            "unsupported",
            "cancelled",
            "ok",
            "deferred",
            "unavailable",
        ] {
            assert_eq!(budget.reserve("a", reason, 0, true), None);
        }
        assert_eq!(budget.reserve("time", "timeout", 0, false), None);
        assert_eq!(
            budget.reserve("time", "timeout", 0, true),
            Some(Duration::from_secs(2))
        );
        assert_eq!(budget.reserve("time", "timeout", 1, true), None);
        assert_eq!(budget.reserve("a", "moved", 0, false), None);
        assert_eq!(budget.reserve("a", "offline", 0, false), None);
        for _ in 0..3 {
            assert_eq!(
                budget.reserve("a", "moved", 0, true),
                Some(Duration::from_secs(2))
            );
            assert_eq!(
                budget.reserve("a", "offline", 1, true),
                Some(Duration::from_secs(6))
            );
            assert_eq!(budget.reserve("a", "moved", 2, true), None);
        }
        assert_eq!(budget.reserve("a", "offline", 0, true), None);
        assert_eq!(
            budget.reserve("b", "offline", 0, true),
            Some(Duration::from_secs(2))
        );
    }

    #[test]
    fn a_low_memory_deferral_is_bounded_even_when_the_reader_is_alone() {
        assert!(can_defer(24));
        assert!(can_defer(47));
        assert!(!can_defer(48));
        assert!(!can_defer(500));
    }

    fn example() -> Value {
        json!({
            "contacts":[{"id":"local","tgId":"42","updatedAt":"stamp"}],
            "profileRun":{"id":"run","items":[{
                "id":"local","tgId":"42","updatedAt":"stamp","state":"queued","channel":"linked"
            }]}
        })
    }

    #[test]
    fn polling_hints_have_a_floor_and_do_not_override_slow_read_backoff() {
        for hint in [None, Some(0), Some(23), Some(86), Some(u32::MAX)] {
            assert_eq!(poll_interval(Duration::ZERO, hint), POLL);
        }
        for ms in [24, 67, 79, 85] {
            assert_eq!(
                poll_interval(Duration::from_secs(1), Some(ms)),
                Duration::from_millis(ms.into())
            );
            assert_eq!(
                poll_interval(Duration::from_secs(3), Some(ms)),
                Duration::from_millis(200)
            );
        }
        let value = profile(json!({"status":"waiting","nextMs":67}));
        assert_eq!(value.next_ms, Some(67));
    }

    #[test]
    fn only_a_success_shortens_the_interval_and_it_never_accumulates() {
        let start = Instant::now();
        let fast = next_start(start, true);
        assert!(fast > start && fast < start + Duration::from_secs(1));
        assert_eq!(next_start(start, false), start + Duration::from_secs(2));
        let slow = start + Duration::from_secs(5);
        assert_eq!(fast.max(slow), slow);
    }

    #[test]
    fn checkpoints_rebuild_only_the_remaining_profile_grants() {
        let mut data = example();
        let mut scope = Scope::committed(&data).unwrap();
        scope.consume("42", Some("linked")).unwrap();
        data["profileRun"]["items"][0]["state"] = json!("ready");
        assert!(Scope::committed(&data).unwrap().queued.is_empty());
        data["profileRun"] = Value::Null;
        assert!(Scope::committed(&data).is_none());
    }

    #[test]
    fn only_a_current_saved_target_can_be_consumed_once() {
        let data = example();
        assert!(Scope::new(&data, "different").is_err());
        let mut scope = Scope::new(&data, "run").unwrap();
        assert!(scope.consume("43", Some("linked")).is_err());
        assert!(scope.consume("42", Some("@other")).is_err());
        assert!(scope.consume("42", None).is_err());
        scope.consume("42", Some("linked")).unwrap();
        assert!(scope.consume("42", Some("linked")).is_err());

        for field in ["id", "tgId", "updatedAt", "state", "channel"] {
            let mut data = example();
            data["profileRun"]["items"][0][field] = json!("invalid");
            assert!(Scope::new(&data, "run").unwrap().queued.is_empty());
        }
        let mut data = example();
        data["deleted"] = json!({"tg:42":"time"});
        assert!(Scope::new(&data, "run").unwrap().queued.is_empty());
        let mut data = example();
        data["reviews"] = json!({"tg:42":{"archived":"manual"}});
        assert!(Scope::new(&data, "run").unwrap().queued.is_empty());
        let mut data = example();
        data["profileRun"]["items"][0]["channel"] = Value::Null;
        let mut scope = Scope::new(&data, "run").unwrap();
        assert!(scope.consume("42", Some("linked")).is_err());
        scope.consume("42", None).unwrap();
    }

    fn response() -> Value {
        json!({
            "status":"ok","id":"42","bio":"X".repeat(300),
            "channelState":"available","linked":true,"channelId":"-123","channel":"@Demo",
            "channelTitle":"Example","channelBio":"Bio",
            "channelPosts":[
                {"date":"2024-01-01T00:00:00.000Z","text":"Local preview"},
                {"date":"bad","text":"Invalid date","authored":true},
                {"date":"2023-01-01T00:00:00.000Z","text":"Profile content","authored":true}
            ]
        })
    }
    fn profile(value: Value) -> Profile {
        serde_json::from_value(value).unwrap()
    }

    #[test]
    fn retry_belongs_to_the_persisted_slot_and_diagnostics_are_bounded() {
        let mut data = example();
        let mut first = Scope::committed(&data).unwrap();
        assert!(!first.consume("42", Some("linked")).unwrap().retry);
        data["profileRun"]["items"][0]["retry"] = json!(true);
        let mut second = Scope::committed(&data).unwrap();
        assert!(second.consume("42", Some("linked")).unwrap().retry);
        assert!(second.consume("42", Some("linked")).is_err());
        for code in ["peer", "panel", "changed", "unexpected private text"] {
            let reply = checked(
                profile(json!({"status":"unavailable","issue":code})),
                "42",
                None,
            )
            .unwrap();
            let expected = if code.contains(' ') { "unknown" } else { code };
            assert_eq!(reply, json!({"status":"unavailable","issue":expected}));
        }
        for status in ["deferred", "offline", "dialog", "limited", "moved"] {
            let reply = checked(
                profile(json!({"status":status,"bio":"ignored"})),
                "42",
                None,
            )
            .unwrap();
            assert_eq!(reply, json!({"status":status}));
        }
    }

    #[test]
    fn preview_images_are_local_bounded_thumbnails_only() {
        for unsafe_image in [
            "https://example.invalid/avatar",
            "file:///test",
            "data:image/svg+xml;base64,YQ==",
            "data:image/jpeg;base64,/9j/AAAA",
        ] {
            let mut data = response();
            data["statusIcon"] = json!(unsafe_image);
            data["channelAvatar"] = json!(unsafe_image);
            data["channelPosts"][0]["thumbnail"] = json!(unsafe_image);
            data["statusLabel"] = json!("Сбер");
            let checked = checked(profile(data), "42", Some("-123")).unwrap();
            assert!(checked.get("channelAvatar").is_none());
            assert!(checked.get("statusIcon").is_none());
            assert_eq!(checked["statusLabel"], "Сбер");
            assert!(checked["channelPosts"][0].get("thumbnail").is_none());
            assert_eq!(checked["channelPosts"][0]["text"], "Local preview");
        }
    }

    #[test]
    fn a_collectible_is_not_a_sticker_set_and_needs_a_document() {
        let mut data = response();
        data["statusGift"] = json!(true);
        data["statusPackTitle"] = json!("Test");
        let none = checked(profile(data.clone()), "42", None).unwrap();
        assert!(none.get("statusGift").is_none());
        data["statusDocId"] = json!("42");
        let gift = checked(profile(data), "42", None).unwrap();
        assert_eq!(gift["statusGift"], true);
        assert!(gift.get("statusPackTitle").is_none());
    }

    #[test]
    fn status_titles_require_exact_document_ids_and_clean_single_line_text() {
        let valid = "5926048179931251887";
        for (doc, title, allowed) in [
            (valid, "Т-Банк Design", true),
            ("", "Team", false),
            ("00042", "Team", false),
            ("18446744073709551616", "Team", false),
            (valid, "First\nSecond", false),
            (valid, "Hidden\u{202e}text", false),
            (valid, &"x".repeat(97), false),
        ] {
            let mut data = response();
            data["statusDocId"] = json!(doc);
            data["statusPackTitle"] = json!(title);
            let card = checked(profile(data), "42", None).unwrap();
            assert_eq!(card.get("statusPackTitle").is_some(), allowed);
            if allowed {
                assert_eq!(card["statusDocId"], valid);
                assert_eq!(card["statusPackTitle"], title);
            }
        }
    }

    #[test]
    fn post_links_only_use_the_checked_broadcast_and_positive_post_number() {
        let mut data = response();
        data["channelPosts"][0]["serverId"] = json!(911);
        data["channelPosts"][1]["serverId"] = json!(-1);
        let accepted = checked(profile(data), "42", Some("linked")).unwrap();
        assert_eq!(accepted["channelPosts"][0]["target"], "post:123:911");
        assert!(accepted["channelPosts"][1].get("target").is_none());
    }

    #[test]
    fn channel_content_requires_its_own_scope_and_verified_link() {
        for grant in [None, Some("@another"), Some("-77")] {
            let accepted = checked(profile(response()), "42", grant).unwrap();
            assert_eq!(accepted["channelTitle"], "Example");
            assert!(accepted.get("channelBio").is_none());
            assert!(accepted.get("channelPosts").is_none());
        }
        for grant in ["linked", "-123", "@demo"] {
            let accepted = checked(profile(response()), "42", Some(grant)).unwrap();
            assert_eq!(accepted["bio"].as_str().unwrap().len(), 256);
            assert_eq!(accepted["channelBio"], "Bio");
            let posts = accepted["channelPosts"].as_array().unwrap();
            assert_eq!(posts.len(), 2);
            assert_eq!(posts[0]["authored"], false);
            assert_eq!(posts[1]["authored"], true);

            let mut data = response();
            data["linked"] = json!(false);
            let unlinked = checked(profile(data), "42", Some(grant)).unwrap();
            assert!(unlinked.get("channelPosts").is_none());
        }
    }

    #[test]
    fn wrong_replies_and_unrelated_remote_fields_are_not_admitted() {
        assert!(checked(profile(response()), "43", Some("linked")).is_err());
        let mut data = response();
        data["channelPosts"][0]["forwarded"] = json!(true);
        assert!(serde_json::from_value::<Profile>(data).is_err());
        let mut data = response();
        data["channelPosts"]
            .as_array_mut()
            .unwrap()
            .push(json!({"text":"Fourth","date":"bad"}));
        assert!(checked(profile(data), "42", Some("linked")).is_err());
        let mut data = response();
        data["status"] = json!("limited");
        assert_eq!(
            checked(profile(data), "42", Some("linked")).unwrap(),
            json!({"status":"limited"})
        );
    }
}
