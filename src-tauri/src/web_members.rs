//! User-initiated readers for the bundled WebK window. Only the local
//! main window can start a job. The remote page never gets a command bridge.
pub mod directory;
mod pool;
pub mod prepare;
mod profiles;
use crate::{web_login::LABEL, Reply, Session};
use base64::{engine::general_purpose::STANDARD, Engine};
pub(super) use pool::close_readers;
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::HashSet,
    sync::{mpsc, Mutex},
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager, State, WebviewWindow};

const GROUPS: &str = include_str!("webk_groups.js");
const ROSTER: &str = include_str!("webk_roster.js");
const JOB: &str = include_str!("webk_job.js");
const STATUS: &str = include_str!("webk_status.js");
const REOPEN: &str = "Откройте Telegram Web в Contact и снова загрузите чаты.";
const RETRY: &str = "Не удалось прочитать список Telegram Web. Обновите список или откройте нужную папку в веб-окне.";
const CANCELLED: &str = "Загрузка отменена.";
const BUSY: &str = "Дождитесь загрузки или нажмите «Отменить».";
const PHOTO_PREFIX: &str = "data:image/jpeg;base64,";
const PHOTO_LIMIT: usize = 4096;
const PHOTO_BUDGET: usize = 16 * 1024 * 1024;
const BATCH_SIZE: usize = 128;
const MAX_MEMBERS: usize = 10000;

#[derive(Default)]
pub struct WebAccess(Mutex<Access>);
#[derive(Default)]
struct Access {
    generation: u64,
    page: u128,
    groups: HashSet<String>,
    active: Option<u128>,
    profiles: Option<profiles::Scope>,
    readers: pool::Readers,
}
impl Access {
    fn invalidate_readers(&mut self) {
        self.generation = self.generation.wrapping_add(1);
        self.readers.cancel();
        self.profiles = None;
    }

    fn current(&self, generation: u64) -> Reply<()> {
        if self.generation == generation {
            Ok(())
        } else {
            Err(CANCELLED.into())
        }
    }
    // IDs must come from the group picker for the same open WebK document.
    fn begin(&mut self, group: Option<&str>) -> Reply<(u128, u128)> {
        if self.active.is_some() || self.readers.busy() {
            return Err(BUSY.into());
        }
        let key = rand::random();
        if let Some(id) = group {
            if !self.groups.contains(id) {
                return Err(REOPEN.into());
            }
        } else {
            self.groups.clear();
            self.page = rand::random();
        }
        self.active = Some(key);
        Ok((key, self.page))
    }

    fn finish(&mut self, key: u128, groups: Option<HashSet<String>>) -> Reply<()> {
        if self.active != Some(key) {
            return Err(CANCELLED.into());
        }
        if let Some(ids) = groups {
            self.groups = ids;
        }
        self.active = None;
        Ok(())
    }
}

pub fn reset(app: &AppHandle) {
    if let Ok(mut access) = app.state::<WebAccess>().0.lock() {
        *access = Access {
            generation: access.generation.wrapping_add(1),
            ..Default::default()
        };
    }
}

// Reuse the exact document that was just committed, instead of decrypting
// the whole address book again on the first read after every checkpoint.
pub fn profiles_saved(app: &AppHandle, data: &Value) {
    if let Ok(mut access) = app.state::<WebAccess>().0.lock() {
        // A checkpoint for another lane must not revoke unrelated grants.
        // A changed target, revision, archive, run or channel still does.
        let mut scope = profiles::Scope::committed(data);
        access.readers.reconcile(&mut scope);
        access.profiles = scope;
    }
}

pub(super) fn numeric_id(id: &str) -> bool {
    (1..=16).contains(&id.len())
        && !id.starts_with('0')
        && id.bytes().all(|b| b.is_ascii_digit())
        && id.parse::<u64>().is_ok_and(|v| v < 1 << 52)
}

fn clean(text: &str) -> String {
    text.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .filter(|c| {
            !c.is_control() && !matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
        })
        .take(128)
        .collect()
}

#[derive(Deserialize)]
struct Group {
    id: String,
    title: String,
    #[serde(default)]
    uncertain: bool,
    #[serde(default)]
    avatar: Option<String>,
}
#[derive(Deserialize)]
struct Member {
    id: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    username: String,
    #[serde(default)]
    bio: Option<String>,
    #[serde(default)]
    avatar: Option<String>,
}
#[derive(Deserialize)]
struct ResultPage {
    status: String,
    #[serde(default)]
    groups: Vec<Group>,
    #[serde(default)]
    members: Vec<Member>,
    #[serde(default, rename = "avatarsLimited")]
    avatars_limited: bool,
    #[serde(default, rename = "groupAvatar")]
    group_avatar: Option<String>,
    #[serde(default)]
    saved: Vec<String>,
    #[serde(default)]
    stage: u8,
}

// Accept the bounded baseline JPEG canvas output only. Check the actual
// frame dimensions before giving it to the UI. Do not retain EXIF, comments
// or other metadata even if the remote page supplies a modified data URI.
fn thumbnail(uri: &str) -> Option<String> {
    checked_jpeg(uri.strip_prefix(PHOTO_PREFIX)?, true)
}

// TDLib embeds a small JPEG directly in photo/video messages. Validate it
// just like a Web K avatar, allowing a non-square miniature but no large frame.
pub(super) fn post_thumbnail(data: &str) -> Option<String> {
    checked_jpeg(data, false)
}

fn checked_jpeg(data: &str, avatar: bool) -> Option<String> {
    if data.len() > PHOTO_LIMIT - PHOTO_PREFIX.len() {
        return None;
    }
    let clean = clean_jpeg(&STANDARD.decode(data).ok()?, |w, h| {
        (!avatar || (w, h) == (64, 64)) && (1..=96).contains(&w) && (1..=96).contains(&h)
    })?;
    Some(format!("{PHOTO_PREFIX}{}", STANDARD.encode(clean)))
}

// Use the same metadata-stripping baseline JPEG parser for the bounded
// emoji grid. The much smaller per-photo limits above remain unchanged.
pub(crate) fn clean_jpeg(bytes: &[u8], dimensions: impl Fn(u16, u16) -> bool) -> Option<Vec<u8>> {
    let mut rest = bytes
        .strip_prefix(&[0xff, 0xd8])?
        .strip_suffix(&[0xff, 0xd9])?;
    let mut clean = vec![0xff, 0xd8];
    let (mut frame, mut quant, mut huffman) = (false, false, false);
    while let [0xff, marker, hi, lo, ..] = rest {
        let length = usize::from(u16::from_be_bytes([*hi, *lo])) + 2;
        let segment = rest.get(..length)?;
        let body = segment.get(4..)?;
        rest = &rest[length..];
        match *marker {
            0xe0..=0xef | 0xfe => continue,
            0xdb if body.len() >= 65 => quant = true,
            0xc4 if body.len() >= 18 => huffman = true,
            0xdd if body.len() == 2 => {}
            0xc0 if !frame && body.len() == 15 && body[0] == 8 && body[5] == 3 => {
                let h = u16::from_be_bytes([body[1], body[2]]);
                let w = u16::from_be_bytes([body[3], body[4]]);
                if !dimensions(w, h) {
                    return None;
                }
                frame = true;
            }
            0xda if frame && quant && huffman && body.len() == 10 && body[0] == 3 => {
                if rest.is_empty()
                    || rest.ends_with(&[0xff])
                    || rest
                        .windows(2)
                        .any(|p| p[0] == 0xff && !matches!(p[1], 0x00 | 0xd0..=0xd7))
                {
                    return None;
                }
                clean.extend_from_slice(segment);
                clean.extend_from_slice(rest);
                clean.extend_from_slice(&[0xff, 0xd9]);
                return Some(clean);
            }
            _ => return None,
        }
        clean.extend_from_slice(segment);
    }
    None
}

// Never forward free-form values returned by a website to the main window.
fn checked(data: ResultPage, roster: bool) -> Reply<(Value, Option<HashSet<String>>)> {
    let mut limited = match data.status.as_str() {
        "ok" => false,
        "partial" => true,
        "hidden" | "unavailable" if roster => true,
        "loading" | "login" if !roster => {
            return Ok((json!({"state":data.status,"groups":[]}), None))
        }
        "cancelled" => return Err(CANCELLED.into()),
        "limited" => return Err("Telegram ограничил запросы. Продолжите позже.".into()),
        "offline" => {
            return Err("Нет подключения к Telegram. Проверьте сеть и нажмите «Продолжить».".into())
        }
        "dialog" => {
            return Err(
                "Telegram ждёт действия. Закройте диалог в Telegram Web и продолжите.".into(),
            )
        }
        "stale" | "login" | "unavailable" => return Err(REOPEN.into()),
        _ => return Err(RETRY.into()),
    };
    let mut ids = HashSet::new();
    let mut rows = vec![];
    if roster {
        if data.members.len() > MAX_MEMBERS || !data.groups.is_empty() {
            return Err(RETRY.into());
        }
        let mut photo_budget = PHOTO_BUDGET;
        let mut avatars_limited = data.avatars_limited;
        for item in data.members {
            let name = clean(&item.name);
            if !numeric_id(&item.id) || name.is_empty() {
                limited = true;
                continue;
            }
            if !ids.insert(item.id.clone()) {
                continue;
            }
            let user = item.username.trim_start_matches('@');
            let user = if user.len() <= 32
                && user.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_')
            {
                user
            } else {
                ""
            };
            let mut row = json!({"id":item.id,"name":name,"username":user});
            if let Some(bio) = item.bio {
                let text = bio
                    .lines()
                    .map(clean)
                    .filter(|line| !line.is_empty())
                    .collect::<Vec<_>>()
                    .join("\n");
                if !text.is_empty() {
                    row["bio"] = Value::String(text.chars().take(256).collect());
                }
            }
            if let Some(raw) = item.avatar {
                if let Some(photo) = thumbnail(&raw).filter(|s| s.len() <= photo_budget) {
                    photo_budget -= photo.len();
                    row["avatar"] = Value::String(photo);
                } else {
                    avatars_limited = true;
                }
            }
            rows.push(row);
        }
        let mut reply = json!({"items":rows,"limited":limited});
        if avatars_limited {
            reply["avatarsLimited"] = Value::Bool(true);
        }
        match data.status.as_str() {
            "hidden" => reply["access"] = json!("hidden"),
            "unavailable" => reply["access"] = json!("denied"),
            _ => {}
        }
        Ok((reply, None))
    } else {
        if data.groups.len() > 1000 || !data.members.is_empty() {
            return Err(RETRY.into());
        }
        let mut photo_budget = 768 * 1024;
        for group in data.groups {
            let title = clean(&group.title);
            if !group.id.strip_prefix('-').is_some_and(numeric_id) || title.is_empty() {
                limited = true;
                continue;
            }
            if ids.insert(group.id.clone()) {
                let mut row = json!({"id":group.id,"title":title,"uncertain":group.uncertain});
                if let Some(photo) = group
                    .avatar
                    .as_deref()
                    .and_then(thumbnail)
                    .filter(|s| s.len() <= photo_budget)
                {
                    photo_budget -= photo.len();
                    row["avatar"] = Value::String(photo);
                }
                rows.push(row);
            }
        }
        Ok((
            json!({"state":"ready","groups":rows,"limited":limited}),
            Some(ids),
        ))
    }
}

fn evaluate<T: serde::de::DeserializeOwned>(
    window: &WebviewWindow,
    script: String,
    budget: &mut usize,
) -> Reply<T> {
    evaluate_page(window, script, budget, false).map_err(|failure| failure.message(false))
}

#[derive(Debug, PartialEq)]
enum PageError {
    Dispatch,
    Timeout,
    Closed,
    Size,
    Decode,
}

impl PageError {
    fn message(self, profile: bool) -> String {
        if profile {
            #[cfg(contact_debug)]
            {
                use crate::timings::{sample, Stage};
                sample(
                    match self {
                        Self::Dispatch => Stage::PageDispatch,
                        Self::Timeout => Stage::PageTimeout,
                        Self::Closed => Stage::PageClosed,
                        Self::Size => Stage::PageSize,
                        Self::Decode => Stage::PageDecode,
                    },
                    1,
                );
            }
            return match self {
                Self::Timeout => "Окно Telegram не ответило. Продолжите с сохранённого места.",
                Self::Dispatch | Self::Closed => {
                    "Окно Telegram закрылось. Продолжите с сохранённого места."
                }
                Self::Size | Self::Decode => "Не удалось прочитать данные профиля Telegram.",
            }
            .into();
        }
        match self {
            Self::Size | Self::Decode => RETRY,
            _ => REOPEN,
        }
        .into()
    }
}

// A busy hidden WebView can deliver the callback late. Wait on the same
// receiver once more, without evaluating the script or opening a peer twice.
fn await_page<T>(
    profile: bool,
    mut receive: impl FnMut(Duration) -> Result<T, mpsc::RecvTimeoutError>,
) -> Result<T, PageError> {
    use mpsc::RecvTimeoutError::{Disconnected, Timeout};
    let result = match receive(Duration::from_secs(6)) {
        Err(Timeout) if profile => {
            #[cfg(contact_debug)]
            crate::timings::sample(crate::timings::Stage::PageLate, 1);
            receive(Duration::from_secs(6))
        }
        result => result,
    };
    result.map_err(|e| match e {
        Disconnected => PageError::Closed,
        Timeout => PageError::Timeout,
    })
}

fn evaluate_page<T: serde::de::DeserializeOwned>(
    window: &WebviewWindow,
    script: String,
    budget: &mut usize,
    profile: bool,
) -> Result<T, PageError> {
    let (tx, rx) = mpsc::sync_channel(1);
    window
        .eval_with_callback(script, move |result| {
            let _ = tx.try_send(result);
        })
        .map_err(|_| PageError::Dispatch)?;
    let raw = await_page(profile, |timeout| rx.recv_timeout(timeout))?;
    if raw.len() > 2 * 1024 * 1024 {
        return Err(PageError::Size);
    }
    *budget = budget.checked_sub(raw.len()).ok_or(PageError::Size)?;
    serde_json::from_str(&raw).map_err(|_| PageError::Decode)
}

// A batch is an intermediate callback, not a result. Discard its photos if
// the window goes away, the page changes or access is revoked mid-transfer.
fn append_batch(pending: &mut Vec<Member>, page: &mut ResultPage) -> Reply<()> {
    if !page.groups.is_empty()
        || page.members.len() > BATCH_SIZE
        || pending.len() + page.members.len() > MAX_MEMBERS
    {
        return Err(RETRY.into());
    }
    if page.status == "batch" {
        if page.members.len() != BATCH_SIZE {
            return Err(RETRY.into());
        }
        pending.append(&mut page.members);
    } else if !pending.is_empty() {
        if !matches!(page.status.as_str(), "ok" | "partial") || page.members.is_empty() {
            return Err(REOPEN.into());
        }
        pending.append(&mut page.members);
        page.members = std::mem::take(pending);
    }
    Ok(())
}

fn script(action: &str, key: u128, page: u128, group: Option<&str>) -> String {
    job_script(action, key, page, group, false, false)
}

fn job_script(
    action: &str,
    key: u128,
    page: u128,
    group: Option<&str>,
    ids_only: bool,
    book: bool,
) -> String {
    // No interpolation of titles, member names or data from the clipboard.
    let params = json!([
        action,
        key.to_string(),
        page.to_string(),
        group,
        null,
        ids_only,
        book
    ]);
    let readers = if action == "start" { GROUPS } else { "" };
    let members = if action == "start" && group.is_some() {
        ROSTER
    } else {
        ""
    };
    format!("(()=>{{\n{readers}\n{members}\n{JOB}\nreturn webkJob(...{params});\n}})()")
}

fn run(app: &AppHandle, group: Option<&str>, ids_only: bool) -> Reply<Value> {
    run_job(app, group, ids_only, false)
}

fn run_job(app: &AppHandle, group: Option<&str>, ids_only: bool, book: bool) -> Reply<Value> {
    let window = app.get_webview_window(LABEL).ok_or(REOPEN)?;
    let main = app.get_webview_window("main").ok_or(REOPEN)?;
    let access = app.state::<WebAccess>();
    let (key, page) = access.0.lock().map_err(|_| RETRY)?.begin(group)?;
    let result = (|| {
        let start = Instant::now();
        let limit = Duration::from_secs(if group.is_some() { 105 } else { 45 });
        let poll = script("poll", key, page, group);
        let mut first = true;
        let mut pending = vec![];
        let mut budget = PHOTO_BUDGET + 12 * 1024 * 1024;
        loop {
            if access.0.lock().map_err(|_| RETRY)?.active != Some(key) {
                return Err(CANCELLED.into());
            }
            if start.elapsed() > limit {
                return Err("Telegram Web не успел загрузить список. Повторите попытку.".into());
            }
            if first {
                let url = window.url().map_err(|_| REOPEN)?;
                if url.as_str() == "about:blank" && group.is_none() {
                    return Ok((json!({"state":"loading","groups":[]}), None));
                }
                if !super::web_login::allowed(&url) || !matches!(url.path(), "/k/" | "/k") {
                    return Err(REOPEN.into());
                }
            }
            let code = if first {
                job_script("start", key, page, group, ids_only, book)
            } else {
                poll.clone()
            };
            first = false;
            let mut response: ResultPage = evaluate(&window, code, &mut budget)?;
            if group.is_some() {
                append_batch(&mut pending, &mut response)?;
                if response.status == "batch" {
                    continue;
                }
            }
            if response.status != "waiting" {
                if book && matches!(response.status.as_str(), "ok" | "partial") {
                    if response.saved.len() > MAX_MEMBERS {
                        return Err(RETRY.into());
                    }
                    let ids: HashSet<_> = response
                        .saved
                        .into_iter()
                        .filter(|s| numeric_id(s))
                        .collect();
                    return Ok((json!({"saved":ids,"stage":response.stage.min(6)}), None));
                }
                if ids_only
                    && group.is_some()
                    && matches!(response.status.as_str(), "ok" | "partial")
                {
                    let ids: HashSet<_> = response
                        .members
                        .into_iter()
                        .filter(|m| numeric_id(&m.id))
                        .map(|m| m.id)
                        .collect();
                    return Ok((
                        json!({"ids":ids,"limited":response.status=="partial",
                            "avatar":response.group_avatar.as_deref().and_then(thumbnail)}),
                        None,
                    ));
                }
                return checked(response, group.is_some());
            }
            // Only wake the local DOM checks sooner for the ID-only pass.
            // Keep the original bounds, overlap and end-of-page waits.
            std::thread::sleep(Duration::from_millis(match (ids_only, group.is_some()) {
                (true, false) => 64,
                (true, true) => 85,
                (false, _) => 180,
            }));
        }
    })();
    let _ = window.eval(script("clear", key, page, group));
    let (answer, ids) = match result {
        Ok(value) => value,
        Err(reason) => {
            access.0.lock().map_err(|_| RETRY)?.finish(key, None)?;
            return Err(reason);
        }
    };
    let ready = ids.is_some();
    access.0.lock().map_err(|_| RETRY)?.finish(key, ids)?;
    drop(app.state::<Session>().guard()?);
    if ready && main.is_visible().unwrap_or(false) && window.is_focused().unwrap_or(false) {
        let _ = main.set_focus();
    }
    Ok(answer)
}

#[tauri::command]
pub async fn telegram_web_prepare(
    app: AppHandle,
    run_id: String,
    progress: tauri::ipc::Channel<[usize; 2]>,
    focus: Option<prepare::Focus>,
) -> Reply<prepare::Summary> {
    prepare::prepare(app, run_id, None, Some(progress), focus).await
}

async fn read(app: AppHandle, group: Option<String>) -> Reply<Value> {
    drop(app.state::<Session>().guard()?);
    tauri::async_runtime::spawn_blocking(move || run(&app, group.as_deref(), false))
        .await
        .map_err(|_| RETRY)?
}

#[tauri::command]
pub async fn telegram_web_status(app: AppHandle) -> Reply<String> {
    #[cfg(contact_debug)]
    let _timer = crate::timings::watch(crate::timings::Stage::Connection);
    drop(app.state::<Session>().guard()?);
    tauri::async_runtime::spawn_blocking(move || {
        let window = app.get_webview_window(LABEL).ok_or(REOPEN)?;
        let url = window.url().map_err(|_| REOPEN)?;
        if url.as_str() == "about:blank" {
            return Ok("loading".into());
        }
        if !super::web_login::allowed(&url) || !matches!(url.path(), "/k/" | "/k") {
            return Err(REOPEN.into());
        }
        let mut budget = 128;
        let page: ResultPage = evaluate(&window, STATUS.to_owned(), &mut budget)?;
        drop(app.state::<Session>().guard()?);
        match page.status.as_str() {
            "loading" | "login" | "ready" => Ok(page.status),
            _ => Err(REOPEN.into()),
        }
    })
    .await
    .map_err(|_| REOPEN)?
}

#[tauri::command]
pub fn telegram_web_capacity(session: State<'_, Session>) -> Reply<Value> {
    drop(session.guard()?);
    #[cfg(contact_debug)]
    let ceiling = crate::debug::reader_limit(&session.dir);
    #[cfg(not(contact_debug))]
    let ceiling = 0;
    let (grow, pressure) = pool::headroom();
    Ok(
        json!({"ceiling": ceiling, "grow": grow, "pressure": pressure,
        "singleForChannels": cfg!(windows)}),
    )
}

#[tauri::command]
pub async fn telegram_web_pool(app: AppHandle, run_id: String, workers: usize) -> Reply<usize> {
    #[cfg(contact_debug)]
    let _timer = crate::timings::watch(crate::timings::Stage::Readers);
    let generation = app
        .state::<WebAccess>()
        .0
        .lock()
        .map_err(|_| RETRY)?
        .generation;
    tauri::async_runtime::spawn_blocking(move || pool::resize(&app, &run_id, workers, generation))
        .await
        .map_err(|_| RETRY)?
}

#[tauri::command]
pub async fn telegram_web_profile(
    app: AppHandle,
    run_id: String,
    id: String,
    channel: Option<String>,
    lane: Option<usize>,
) -> Reply<Value> {
    let generation = app
        .state::<WebAccess>()
        .0
        .lock()
        .map_err(|_| RETRY)?
        .generation;
    drop(app.state::<Session>().guard()?);
    tauri::async_runtime::spawn_blocking(move || {
        profiles::read(
            &app,
            &run_id,
            &id,
            channel.as_deref(),
            lane.unwrap_or(0),
            generation,
        )
        .map_err(|e| {
            if e == REOPEN {
                "Не удалось обновить вкладку Telegram. Нажмите «Продолжить».".into()
            } else {
                e
            }
        })
    })
    .await
    .map_err(|_| RETRY)?
}

#[tauri::command]
pub async fn telegram_web_groups(app: AppHandle) -> Reply<Value> {
    #[cfg(contact_debug)]
    let _timer = crate::timings::watch(crate::timings::Stage::Groups);
    read(app, None).await
}

#[tauri::command]
pub async fn telegram_web_members(app: AppHandle, group_id: String) -> Reply<Value> {
    #[cfg(contact_debug)]
    let _timer = crate::timings::watch(crate::timings::Stage::Members);
    read(app, Some(group_id)).await
}

#[tauri::command]
pub fn telegram_web_cancel(access: State<'_, WebAccess>) -> Reply<()> {
    #[cfg(contact_debug)]
    crate::timings::sample(crate::timings::Stage::CancelWeb, 1);
    let mut access = access.0.lock().map_err(|_| RETRY)?;
    access.active = None;
    access.invalidate_readers();
    drop(access);
    #[cfg(contact_debug)]
    crate::timings::flush(true);
    Ok(())
}

// Uniform red canvas, 64x64, encoded by Chromium at quality 0.74.
#[cfg(test)]
pub(super) const SAMPLE_JPEG: &str = "/9j/2wBDAAgGBgcGBQgHBwcJCQgKDBUODAsLDBkSEw8VHhsgHx4bHR0hJTApISMtJB0dKjkqLTEzNjY2ICg7Pzo0PjA1NjP/2wBDAQkJCQwLDBgODhgzIh0iMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzP/wAARCABAAEADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFgEBAQEAAAAAAAAAAAAAAAAAAAYH/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AiwEy3EAAAAAAAAAAAAAAAAAAAAAAAAAAAAAB/9k=";

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_late_profile_may_finish_once_but_other_windows_never_retry() {
        use mpsc::RecvTimeoutError::{Disconnected, Timeout};
        let mut late = [Err(Timeout), Ok(42)].into_iter();
        assert_eq!(
            await_page(true, |wait| {
                assert_eq!(wait, Duration::from_secs(6));
                late.next().unwrap()
            }),
            Ok(42)
        );
        for (profile, failure, expected, limit) in [
            (true, Timeout, PageError::Timeout, 2),
            (false, Timeout, PageError::Timeout, 1),
            (true, Disconnected, PageError::Closed, 1),
        ] {
            let mut attempts = 0;
            assert_eq!(
                await_page(profile, |_| {
                    attempts += 1;
                    Err::<(), _>(failure)
                }),
                Err(expected)
            );
            assert_eq!(attempts, limit);
        }
    }
    #[test]
    fn cancel_invalidates_tasks_waiting_for_a_blocking_thread() {
        let mut a = Access::default();
        let queued = a.generation;
        a.invalidate_readers();
        assert!(a.current(queued).is_err());
        assert!(a.current(a.generation).is_ok());
    }
    fn page(value: Value) -> ResultPage {
        serde_json::from_value(value).unwrap()
    }

    #[test]
    fn groups_keep_only_valid_local_previews() {
        let photo = format!("{PHOTO_PREFIX}{SAMPLE_JPEG}");
        let (reply, ids) = checked(
            page(json!({"status":"ok","groups":[
                {"id":"-11","title":"Forum","avatar":photo},
                {"id":"-12","title":"Forum","avatar":"https://example.invalid/photo.jpg"},
                {"id":"-13","title":"Test","avatar":"data:image/svg+xml;base64,QQ=="},
                {"id":"88","title":"Person","avatar":photo}
            ]})),
            false,
        )
        .unwrap();
        assert_eq!(ids.unwrap().len(), 3);
        assert_eq!(reply["groups"][0]["avatar"], photo);
        assert!(reply["groups"][1].get("avatar").is_none());
        assert!(reply["groups"][2].get("avatar").is_none());
        assert!(reply["limited"].as_bool().unwrap());
    }

    #[test]
    fn photos_are_small_local_jpegs_without_metadata() {
        let red = SAMPLE_JPEG;
        let uri = format!("{PHOTO_PREFIX}{red}");
        assert_eq!(post_thumbnail(red).as_deref(), Some(uri.as_str()));
        assert_eq!(post_thumbnail(&uri), None);
        assert_eq!(post_thumbnail("https://example.invalid/demo.jpg"), None);
        assert_eq!(thumbnail(&uri).as_deref(), Some(uri.as_str()));
        let encode = |bytes| format!("{PHOTO_PREFIX}{}", STANDARD.encode(bytes));
        let mut bytes = STANDARD.decode(red).unwrap();
        bytes.splice(2..2, [0xff, 0xe1, 0, 6, 1, 2, 3, 4]);
        assert_eq!(thumbnail(&encode(bytes)).as_deref(), Some(uri.as_str()));
        let mut bytes = STANDARD.decode(red).unwrap();
        let frame = bytes
            .windows(2)
            .position(|pair| pair == [0xff, 0xc0])
            .unwrap();
        bytes[frame + 6] = 32;
        assert!(post_thumbnail(&STANDARD.encode(&bytes)).is_some());
        assert_eq!(thumbnail(&encode(bytes.clone())), None);
        bytes[frame + 6] = 128; // Incorrect encoded height.
        assert_eq!(post_thumbnail(&STANDARD.encode(&bytes)), None);
        assert_eq!(thumbnail(&encode(bytes)), None);
        assert_eq!(thumbnail(&uri.replace("jpeg", "png")), None);
        assert_eq!(thumbnail("https://example.invalid/avatar.jpg"), None);
        assert_eq!(
            thumbnail(&format!("{PHOTO_PREFIX}{}", "a".repeat(4096))),
            None
        );
        assert_eq!(thumbnail(&format!("{PHOTO_PREFIX}/9j/2Q==")), None);
        let (answer, _) = checked(
            page(json!({"status":"ok","members":[
                {"id":"1","name":"Photo","avatar":uri},
                {"id":"2","name":"No photo","avatar":"file:///x.jpg"}
            ]})),
            true,
        )
        .unwrap();
        assert_eq!(answer["items"][0]["avatar"], uri);
        assert!(answer["items"][1].get("avatar").is_none());
        assert_eq!(answer["avatarsLimited"], true);
        assert_eq!(answer["limited"], false);
    }

    #[test]
    fn only_a_complete_set_of_packets_reaches_the_picker() {
        let chunk = || {
            page(json!({"status":"batch","members":
                (1..=128).map(|id| json!({"id":id.to_string(),"name":"example"})).collect::<Vec<_>>()
            }))
        };
        let mut pending = vec![];
        assert!(append_batch(
            &mut pending,
            &mut page(json!({"status":"batch","members":[]}))
        )
        .is_err());
        append_batch(&mut pending, &mut chunk()).unwrap();
        assert_eq!(pending.len(), 128);
        assert!(append_batch(&mut pending, &mut page(json!({"status":"unavailable"}))).is_err());
        let mut pending = vec![];
        append_batch(&mut pending, &mut chunk()).unwrap();
        let mut last = page(json!({"status":"partial","members":[{"id":"129","name":"end"}]}));
        append_batch(&mut pending, &mut last).unwrap();
        assert!(pending.is_empty());
        assert_eq!(last.members.len(), 129);
        assert_eq!(last.members[0].id, "1");
        assert_eq!(last.members[128].id, "129");
        for _ in 0..78 {
            append_batch(&mut pending, &mut chunk()).unwrap()
        }
        assert!(append_batch(&mut pending, &mut chunk()).is_err());
    }
    #[test]
    fn only_listed_group_ids_and_current_request_are_valid() {
        let mut a = Access::default();
        assert!(a.begin(Some("-31")).is_err());
        let (key, page1) = a.begin(None).unwrap();
        assert!(a.begin(None).is_err());
        a.finish(key, Some(HashSet::from(["-31".to_owned()])))
            .unwrap();
        assert!(a.begin(Some("-32")).is_err());
        let (job, page2) = a.begin(Some("-31")).unwrap();
        assert_eq!(page1, page2);
        a.active = None; // Cancel
        let (next, _) = a.begin(Some("-31")).unwrap();
        assert!(a.finish(job, None).is_err());
        assert_eq!(a.active, Some(next));
        a.finish(next, None).unwrap();
        let (new, page3) = a.begin(None).unwrap();
        assert_ne!(page3, page1);
        a.finish(new, None).unwrap();
        assert!(a.begin(Some("-31")).is_err());
    }
    #[test]
    fn picker_filters_dms_bad_ids_and_unrelated_fields() {
        let (result, ids) = checked(
            page(json!({"status":"ok","groups":[
                {"id":"-42","title":"  Язык\nGo ","message":"not allowed"},
                {"id":"-42","title":"duplicate"},
                {"id":"42","title":"private"},{"id":"-0","title":"x"},
                {"id":"-3#/@","title":"invalid"}
            ]})),
            false,
        )
        .unwrap();
        assert_eq!(ids.unwrap(), HashSet::from(["-42".to_owned()]));
        assert_eq!(
            result,
            json!({"state":"ready","groups":[{"id":"-42","title":"Язык Go","uncertain":false}],"limited":true})
        );
        for bad in [
            "0",
            "-1",
            "01",
            "+1",
            "7.0",
            "37/7",
            "9007199254740991",
            "１２３",
        ] {
            assert!(!numeric_id(bad));
        }
    }
    #[test]
    fn only_bounded_member_fields_cross_the_webview_boundary() {
        let (answer, _) = checked(
            page(json!({"status":"partial","members":[
                {"id":"10","name":"A","username":"@first_person","phone":"ignored","snippet":"no",
                    "bio":"  Дизайнер  \n Мой канал — @demo ","channel":"not_a_profile"},
                {"id":"10","name":"duplicate"},{"id":"-10","name":"group"},
                {"id":"13","name":"    "},{"id":"14","name":"C","username":"https://example.org"},
                {"id":"19","name":"Я".repeat(256)}
            ]})),
            true,
        )
        .unwrap();
        assert_eq!(
            answer,
            json!({"items":[
           {"id":"10","name":"A","username":"first_person","bio":"Дизайнер\nМой канал — @demo"},
           {"id":"14","name":"C","username":""},
           {"id":"19","name":"Я".repeat(128),"username":""}
        ],"limited":true})
        );
        assert_eq!(
            checked(page(json!({"status":"hidden"})), true).unwrap().0["access"],
            "hidden"
        );
        assert_eq!(
            checked(page(json!({"status":"unavailable"})), true)
                .unwrap()
                .0["access"],
            "denied"
        );
        assert!(checked(page(json!({"status":"stale"})), true).is_err());
        assert!(checked(page(json!({"status":"unsupported"})), false).is_err());
    }
}
