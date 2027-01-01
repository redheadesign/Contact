//! Independent, hidden Web K views in the existing browser profile.
//! There is one user, one queue, one pacing gate and one stop condition.
use super::{
    evaluate,
    profiles::{Grant, Scope},
    Reply, ResultPage, Session, WebAccess, BUSY, CANCELLED, LABEL, REOPEN, RETRY, STATUS,
};
use crate::web_login::{allowed, build_webk, ADDRESS};
use std::collections::VecDeque;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, Url, WebviewWindow};

const MAX: usize = 16;
const SPACING: Duration = Duration::from_millis(80);
const LIMITED: &str = "Telegram ограничил запросы. Продолжите позже.";

struct Job {
    key: u128,
    run: String,
    id: String,
    grant: Grant,
}

#[derive(Default)]
pub(super) struct Readers {
    pub recovery: super::profiles::Recovery,
    jobs: [Option<Job>; MAX],
    pub next: [Option<Instant>; MAX],
    start: Option<Instant>,
    waiting: VecDeque<u128>,
    width: usize,
    run: Option<String>,
    setup: Option<u128>,
    limited: bool,
    // A group we actually opened and matched during this run. Only the
    // original hidden window may return to that already loaded chat.
    anchor: Option<(String, String)>,
}

impl Readers {
    pub fn remember_group(&mut self, run: &str, group: &str) {
        if self.anchor.as_ref().is_none_or(|(id, _)| id != run) {
            self.anchor = Some((run.to_owned(), group.to_owned()));
        }
    }

    pub fn group(&self, run: &str) -> Option<String> {
        self.anchor
            .as_ref()
            .filter(|(id, _)| id == run)
            .map(|(_, group)| group.clone())
    }
    pub fn multiple(&self) -> bool {
        self.width > 1
    }
    pub fn busy(&self) -> bool {
        self.setup.is_some() || self.jobs.iter().any(Option::is_some)
    }
    pub fn cancel(&mut self) {
        self.anchor = None;
        self.setup = None;
        self.waiting.clear();
        self.jobs.fill_with(|| None);
        self.width = 0;
        self.run = None;
        self.limited = false;
    }
    pub fn available(&self, lane: usize, run: &str) -> Reply<()> {
        if self.limited {
            return Err(LIMITED.into());
        }
        if self.setup.is_some()
            || lane >= self.width.max(1)
            || self.jobs[lane].is_some()
            || self.run.as_deref().is_some_and(|s| s != run)
        {
            return Err(BUSY.into());
        }
        Ok(())
    }
    pub fn begin(&mut self, lane: usize, run: &str, id: &str, grant: Grant) -> u128 {
        let key = rand::random();
        self.jobs[lane] = Some(Job {
            key,
            run: run.into(),
            id: id.into(),
            grant,
        });
        key
    }
    pub fn check(&self, lane: usize, key: u128) -> Reply<()> {
        if self.limited {
            return Err(LIMITED.into());
        }
        if self.jobs[lane].as_ref().is_none_or(|j| j.key != key) {
            return Err(CANCELLED.into());
        }
        Ok(())
    }
    pub fn pace(&mut self, key: u128) -> Option<Duration> {
        // A busy lane cannot keep overtaking readers with slower timers.
        if !self.waiting.contains(&key) {
            self.waiting.push_back(key)
        }
        if self.waiting.front() != Some(&key) {
            return Some(SPACING);
        }
        let now = Instant::now();
        if let Some(wait) = self.start.and_then(|t| t.checked_duration_since(now)) {
            return Some(wait);
        }
        self.start = Some(now + SPACING);
        self.waiting.pop_front();
        None
    }
    pub fn finish(&mut self, lane: usize, key: u128, status: Option<&str>) -> Reply<()> {
        self.check(lane, key)?;
        self.jobs[lane] = None;
        if status == Some("limited") {
            // A single-window run has no resize/teardown phase. It will
            // return the limit to the user and require an explicit resume.
            self.limited = self.run.is_some();
            self.jobs.fill_with(|| None);
        }
        Ok(())
    }
    pub fn reconcile(&mut self, scope: &mut Option<Scope>) {
        for slot in &mut self.jobs {
            let Some(job) = slot.as_ref() else { continue };
            let fresh = scope
                .as_mut()
                .filter(|s| s.run_id == job.run)
                .and_then(|s| s.queued.remove(&job.id));
            if fresh.as_ref() != Some(&job.grant) {
                self.waiting.retain(|key| *key != job.key);
                *slot = None
            }
        }
    }
}

pub(super) fn label(lane: usize) -> Reply<String> {
    match lane {
        0 => Ok(LABEL.into()),
        1..MAX => Ok(format!("telegram-reader-{lane}")),
        _ => Err(CANCELLED.into()),
    }
}

fn slots(lane: usize) -> [String; 2] {
    [
        format!("telegram-reader-{lane}"),
        format!("telegram-spare-{lane}"),
    ]
}

pub(super) fn find(app: &AppHandle, lane: usize) -> Option<WebviewWindow> {
    slots(lane).iter().find_map(|s| app.get_webview_window(s))
}

// Only the account window stays alive across rotations. Prepared Web K
// group state therefore has a live owner even with a single active reader.
pub(super) fn fresh(
    app: &AppHandle,
    lane: usize,
    old: &WebviewWindow,
) -> Reply<Option<WebviewWindow>> {
    if lane >= MAX {
        return Err(REOPEN.into());
    }
    // Pressure is temporary. It is not a lost authorization or an invalid
    // peer. Leave the healthy window attached until we have a replacement.
    if headroom().1 {
        return Ok(None);
    }
    let name = slots(lane)
        .into_iter()
        .find(|s| s != old.label())
        .ok_or(REOPEN)?;
    if app.get_webview_window(&name).is_some() {
        return Err(BUSY.into());
    }
    build_webk(app, &name, Url::parse(ADDRESS).map_err(|_| REOPEN)?).map(Some)
}

fn trim(app: &AppHandle, keep: usize) -> bool {
    let mut ok = true;
    for lane in keep..MAX {
        for name in slots(lane) {
            if let Some(view) = app.get_webview_window(&name) {
                ok &= view.destroy().is_ok();
            }
        }
    }
    ok
}

pub(crate) fn close_readers(app: &AppHandle) -> bool {
    trim(app, 0)
}

pub(super) fn state(view: &WebviewWindow) -> Reply<String> {
    let url = view.url().map_err(|_| REOPEN)?;
    if url.as_str() == "about:blank" {
        return Ok("loading".into());
    }
    // An alternate account query is not the default Web K tab.
    if !allowed(&url) || !matches!(url.path(), "/k/" | "/k") || url.query().is_some() {
        return Err(REOPEN.into());
    }
    let mut budget = 128;
    let page: ResultPage = evaluate(view, STATUS.to_owned(), &mut budget)?;
    Ok(page.status)
}

#[cfg(windows)]
pub(super) fn headroom() -> (bool, bool) {
    use windows_sys::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
    // Keep headroom for the main window, the OS and Codex. Check before
    // opening each extra view, without touching other processes.
    unsafe {
        let mut info: MEMORYSTATUSEX = std::mem::zeroed();
        info.dwLength = std::mem::size_of::<MEMORYSTATUSEX>() as u32;
        if GlobalMemoryStatusEx(&mut info) == 0 {
            return (false, false);
        }
        let free = info.ullAvailPhys / (1024 * 1024);
        (free >= 2304, free < 1280)
    }
}
#[cfg(not(windows))]
pub(super) fn headroom() -> (bool, bool) {
    (true, false)
}

fn capacity() -> usize {
    let cores = std::thread::available_parallelism().map_or(2, usize::from);
    (cores * 2).clamp(1, MAX)
}

pub(super) fn resize(
    app: &AppHandle,
    run: &str,
    requested: usize,
    generation: u64,
) -> Reply<usize> {
    let access = app.state::<WebAccess>();
    if requested == 0 {
        {
            let mut a = access.0.lock().map_err(|_| RETRY)?;
            a.current(generation)?;
            if a.readers.run.as_deref().is_some_and(|s| s != run) {
                return Err(CANCELLED.into());
            }
            a.invalidate_readers();
        }
        return if trim(app, 0) {
            Ok(0)
        } else {
            Err(REOPEN.into())
        };
    }
    if requested > MAX {
        return Err(BUSY.into());
    }
    let ticket = rand::random::<u128>();
    {
        let session = app.state::<Session>();
        let _guard = session.guard()?;
        let mut a = access.0.lock().map_err(|_| RETRY)?;
        a.current(generation)?;
        if a.active.is_some() || a.readers.busy() {
            return Err(BUSY.into());
        }
        a.readers.available(0, run)?;
        if a.profiles.as_ref().is_none_or(|s| s.run_id != run) {
            return Err(CANCELLED.into());
        }
        a.readers.setup = Some(ticket);
        a.readers.run = Some(run.into());
    }
    // Never hold the access or session mutex across a UI-thread operation.
    let live = || {
        access
            .0
            .lock()
            .is_ok_and(|a| a.readers.setup == Some(ticket))
    };
    let prepare = || -> Reply<usize> {
        let main = app.get_webview_window(LABEL).ok_or(REOPEN)?;
        if state(&main).as_deref() != Ok("ready") {
            return Ok(1);
        }
        let mut budget = 64;
        if evaluate::<bool>(
            &main,
            "typeof SharedWorker === 'function'".into(),
            &mut budget,
        ) != Ok(true)
        {
            return Ok(1);
        }
        let mut width = 1;
        for lane in 1..requested.min(capacity()) {
            if !live() {
                return Err(CANCELLED.into());
            }
            let name = label(lane)?;
            let view = if let Some(view) = find(app, lane) {
                view
            } else {
                if !headroom().0 {
                    #[cfg(contact_debug)]
                    crate::timings::sample(crate::timings::Stage::MemoryCap, width as u64);
                    break;
                }
                let Ok(view) = build_webk(app, &name, Url::parse(ADDRESS).map_err(|_| REOPEN)?)
                else {
                    break;
                };
                view
            };
            let deadline = Instant::now() + Duration::from_secs(10);
            loop {
                if !live() {
                    return Err(CANCELLED.into());
                }
                match state(&view).as_deref() {
                    Ok("ready") => {
                        width += 1;
                        break;
                    }
                    Ok("loading") if Instant::now() < deadline => {
                        std::thread::sleep(Duration::from_millis(160))
                    }
                    _ => return Ok(width),
                }
            }
        }
        if state(&main).as_deref() != Ok("ready") {
            return Err(REOPEN.into());
        }
        Ok(width)
    };
    let result = prepare();
    #[cfg(contact_debug)]
    if let Ok(actual) = &result {
        crate::timings::sample(crate::timings::Stage::PoolWidth, *actual as u64);
    }
    let width = {
        let mut a = access.0.lock().map_err(|_| RETRY)?;
        if a.readers.setup != Some(ticket) {
            drop(a);
            trim(app, 0);
            return Err(CANCELLED.into());
        }
        a.readers.setup = None;
        let width = result.as_ref().copied().unwrap_or(1);
        a.readers.width = width;
        width
    };
    if !trim(app, width) {
        return Err(REOPEN.into());
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn document() -> serde_json::Value {
        json!({"contacts":[
          {"id":"a","tgId":"1","updatedAt":"orig"},{"id":"b","tgId":"2","updatedAt":"orig"}],
          "profileRun":{"id":"r","items":[
          {"id":"a","tgId":"1","updatedAt":"orig","state":"queued","channel":"linked"},
          {"id":"b","tgId":"2","updatedAt":"orig","state":"queued","channel":"linked"}]}})
    }

    fn pending() -> (Readers, u128, u128) {
        let mut r = Readers {
            width: 2,
            run: Some("r".into()),
            ..Default::default()
        };
        let mut scope = Scope::committed(&document()).unwrap();
        let a = r.begin(0, "r", "1", scope.queued.remove("1").unwrap());
        let b = r.begin(1, "r", "2", scope.queued.remove("2").unwrap());
        (r, a, b)
    }

    #[test]
    fn prepared_group_is_scoped_to_one_run_and_revoked_with_the_readers() {
        let mut r = Readers::default();
        r.remember_group("a", "-3");
        r.remember_group("a", "-4");
        assert_eq!(r.group("a").as_deref(), Some("-3"));
        assert_eq!(r.group("b"), None);
        r.remember_group("b", "-5");
        assert_eq!(r.group("a"), None);
        r.cancel();
        assert_eq!(r.group("b"), None);
    }

    #[test]
    fn one_owner_per_view_and_late_results_cannot_complete_a_new_reader() {
        let (mut r, a, b) = pending();
        assert!(r.available(0, "r").is_err());
        assert!(r.available(2, "r").is_err());
        assert!(r.finish(0, b, Some("ok")).is_err());
        r.finish(0, a, Some("ok")).unwrap();
        assert!(r.available(0, "r").is_ok());
        assert!(r.available(0, "other").is_err());
        assert!(r.check(1, b).is_ok());
        r.cancel();
        assert!(r.check(1, b).is_err());
        assert!(!r.busy());
        assert!(label(MAX).is_err());
        assert_eq!(label(0).unwrap(), LABEL);
        assert_ne!(label(1).unwrap(), LABEL);
    }

    #[test]
    fn saving_other_lanes_preserves_current_grants_but_never_reissues_them() {
        let (mut r, a, b) = pending();
        let mut data = document();
        let mut scope = Scope::committed(&data);
        r.reconcile(&mut scope);
        assert!(scope.unwrap().queued.is_empty());
        assert!(r.check(0, a).is_ok() && r.check(1, b).is_ok());
        data["contacts"][1]["updatedAt"] = json!("edit");
        data["profileRun"]["items"][1]["updatedAt"] = json!("edit");
        r.reconcile(&mut Scope::committed(&data));
        assert!(r.check(1, b).is_err());
        assert!(r.check(0, a).is_ok());
        data["reviews"]["tg:1"]["archived"] = json!("personal");
        r.reconcile(&mut Scope::committed(&data));
        assert!(r.check(0, a).is_err());
    }

    #[test]
    fn shared_limit_stops_every_view_and_prevents_restarts_before_cleanup() {
        let (mut r, a, b) = pending();
        assert!(r.pace(a).is_none());
        assert!(r.pace(b).is_some());
        r.finish(1, b, Some("limited")).unwrap();
        assert_eq!(r.check(0, a).unwrap_err(), LIMITED);
        assert_eq!(r.available(0, "r").unwrap_err(), LIMITED);
        r.cancel();
        assert!(r.available(0, "r").is_ok());
    }
}
