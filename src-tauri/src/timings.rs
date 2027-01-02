//! Performance measurements are kept apart from the vault. Each series has
//! a fixed key, unsigned counters and a bounded latency window. Never persist
//! text, user IDs, errors, request/response bodies or wall-clock timestamps.
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, VecDeque},
    path::PathBuf,
    sync::{LazyLock, Mutex, OnceLock},
    time::{Duration, Instant},
};

#[derive(Serialize, Deserialize, Clone, Copy, PartialOrd, Ord, PartialEq, Eq, Debug)]
#[serde(rename_all = "camelCase")]
pub enum Stage {
    OpenVault,
    SaveVault,
    VaultRetry,
    VaultRecovered,
    VaultFailure,
    ProfileStartFailure,
    CancelWeb,
    Export,
    Codex,
    Analyze,
    AnalyzeMissingRows,
    AnalyzeLimit,
    AnalyzeLogin,
    AnalyzeTimeout,
    AnalyzeSettings,
    AnalyzeSplit,
    AnalyzeInvalid,
    AnalyzeCancelled,
    AnalyzeFailure,
    OpenLink,
    Groups,
    Members,
    Connection,
    Readers,
    MemoryCap,
    PoolWidth,
    StackDepth,
    Refresh,
    Refreshed,
    RefreshFailure,
    RefreshDeferred,
    RefreshPressure,
    ReusedAccount,
    HistoryTrim,
    HistoryMiss,
    FeedIncomplete,
    FeedSettled,
    FeedMissing,
    FeedOne,
    FeedTwo,
    FeedThree,
    PageFailure,
    PageDispatch,
    PageLate,
    PageTimeout,
    PageClosed,
    PageSize,
    PageDecode,
    RouteFailure,
    ValidationFailure,
    ViewCancelled,
    ReaderFailure,
    TelegramLogin,
    TelegramOffline,
    TelegramLimited,
    TelegramDialog,
    TelegramCancelled,
    TelegramMoved,
    RetryMoved,
    RetryOffline,
    RetryPageTimeout,
    Recovered,
    TelegramUnsupported,
    NoProfileTrace,
    CompletePanel,
    Profile,
    Wait,
    Run,
    Polls,
    Header,
    Panel,
    Settle,
    Channel,
    FeedHeader,
    FeedPanel,
    FeedSettle,
    Deferred,
    Unavailable,
    Success,
    Other,
    Retry,
    NoHeader,
    OldHeader,
    WrongRoute,
    NoPanel,
    NoActive,
    NoProfile,
    SelfPanel,
    MultipleNames,
    NoIdentity,
    Reopened,
    MissingName,
    WrongPane,
    Clipped,
    Matched,
    Toast,
    Empty,
    SignedPost,
    Preview,
    HasUsername,
    UsernameRoute,
    NoUsername,
    PackRead,
    PackFound,
    PackGift,
    PackUnlinked,
    PackNoDialog,
    PackNoImage,
    PackNoOwner,
    PackMismatch,
    PackBlocked,
    PackSkipped,
}

// Only a closed set of progress codes crosses the diagnostics boundary.
// The status image, sticker ID, set title and peer never enter timings.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PackStep {
    Skipped,
    NoDialog,
    NoImage,
    NoOwner,
    Mismatch,
    Blocked,
    Gift,
    Unlinked,
    Found,
}

#[derive(Default, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct WebReport {
    pub pack_ms: Option<u32>,
    pub pack_step: Option<PackStep>,
    pub depth: Option<u32>,
    pub complete: bool,
    pub header: Option<u32>,
    pub panel: Option<u32>,
    pub settle: Option<u32>,
    pub channel: Option<u32>,
    pub feed_header: Option<u32>,
    pub feed_panel: Option<u32>,
    pub feed_settle: Option<u32>,
    pub feed_incomplete: bool,
    pub feed_settled: bool,
    pub reopened: bool,
    pub missing_name: bool,
    pub no_active: bool,
    pub no_profile: bool,
    pub self_panel: bool,
    pub multiple_names: bool,
    pub no_identity: bool,
    pub wrong_pane: bool,
    pub clipped: bool,
    pub old_header: bool,
    pub wrong_route: bool,
    pub toast: bool,
    pub has_username: bool,
    pub username_route: bool,
}

#[derive(Default)]
struct Series {
    calls: u64,
    total: u64,
    peak: u64,
    recent: VecDeque<u64>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Summary {
    count: u64,
    sum: u64,
    p50: u64,
    p95: u64,
    max: u64,
}
impl Series {
    fn record(&mut self, value: u64) {
        self.calls += 1;
        self.total += value;
        self.peak = self.peak.max(value);
        if self.recent.len() >= 1024 {
            self.recent.pop_front();
        }
        self.recent.push_back(value);
    }
    fn summary(&self) -> Summary {
        let mut values: Vec<_> = self.recent.iter().copied().collect();
        values.sort_unstable();
        let rank = |percent: usize| values[(values.len() * percent).div_ceil(100) - 1];
        Summary {
            count: self.calls,
            sum: self.total,
            p50: rank(50),
            p95: rank(95),
            max: self.peak,
        }
    }
}
// A short, anonymous trace for slow-lane diagnosis. No wall time or
// stable identifier that could be used to look up a particular contact.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Step {
    lane: u8,
    result: Stage,
    retry: bool,
    ms: u64,
    wait: u64,
    polls: u32,
    header: Option<u32>,
    panel: Option<u32>,
    settle: Option<u32>,
    channel: Option<u32>,
    feed_header: Option<u32>,
    feed_panel: Option<u32>,
    feed_settle: Option<u32>,
}

const TRACE_LIMIT: usize = 256;
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Saved {
    summary: Report,
    trace: VecDeque<Step>,
}
#[derive(Default)]
struct Book {
    series: BTreeMap<Stage, Series>,
    flushed: Option<Instant>,
    trace: VecDeque<Step>,
}
type Report = BTreeMap<Stage, Summary>;
static METRICS: LazyLock<Mutex<Book>> = LazyLock::new(Mutex::default);
static PATH: OnceLock<PathBuf> = OnceLock::new();

pub fn begin_session(root: &std::path::Path) {
    // Diagnostic workers deliberately never set a destination.
    let _ = PATH.set(root.join("debug-timings-v1.json"));
}
pub struct Watch(Stage, Instant);
impl Drop for Watch {
    fn drop(&mut self) {
        record(self.0, self.1.elapsed().as_millis() as u64);
        flush(true);
    }
}
pub fn watch(phase: Stage) -> Watch {
    Watch(phase, Instant::now())
}
pub fn sample(phase: Stage, value: u64) {
    record(phase, value)
}
fn record(phase: Stage, value: u64) {
    if let Ok(mut book) = METRICS.lock() {
        book.series.entry(phase).or_default().record(value)
    }
}
pub fn profile(
    reply: Option<&serde_json::Value>,
    trace: WebReport,
    lane: usize,
    retry: bool,
    started: Instant,
    work: Instant,
    polls: u32,
) {
    use Stage::*;
    let wall = started.elapsed().as_millis() as u64;
    let active = work.elapsed().as_millis() as u64;
    record(Profile, wall);
    record(Wait, wall.saturating_sub(active));
    record(Run, active);
    record(Polls, polls.into());
    let status = reply.and_then(|v| v["status"].as_str());
    let result = match status {
        Some("ok") => Success,
        Some("deferred") => Deferred,
        Some("unavailable") => Unavailable,
        _ => Other,
    };
    record(result, wall);
    let cause = match status {
        Some("login") => Some(TelegramLogin),
        Some("offline") => Some(TelegramOffline),
        Some("limited") => Some(TelegramLimited),
        Some("dialog") => Some(TelegramDialog),
        Some("cancelled") => Some(TelegramCancelled),
        Some("moved") => Some(TelegramMoved),
        Some("unsupported") => Some(TelegramUnsupported),
        _ => None,
    };
    if let Some(reason) = cause {
        record(reason, wall);
    }
    if retry {
        record(Retry, wall)
    }
    for (stage, value) in [
        (StackDepth, trace.depth),
        (Header, trace.header),
        (Panel, trace.panel),
        (Settle, trace.settle),
        (PackRead, trace.pack_ms),
        (Channel, trace.channel),
        (FeedHeader, trace.feed_header),
        (FeedPanel, trace.feed_panel),
        (FeedSettle, trace.feed_settle),
    ] {
        if let Some(v) = value.filter(|v| *v <= 90000) {
            record(stage, v.into())
        }
    }
    if let Some(step) = &trace.pack_step {
        record(
            match step {
                PackStep::Skipped => PackSkipped,
                PackStep::NoDialog => PackNoDialog,
                PackStep::NoImage => PackNoImage,
                PackStep::NoOwner => PackNoOwner,
                PackStep::Mismatch => PackMismatch,
                PackStep::Blocked => PackBlocked,
                PackStep::Gift => PackGift,
                PackStep::Unlinked => PackUnlinked,
                PackStep::Found => PackFound,
            },
            wall,
        );
    }
    if trace.depth.is_none() && trace.header.is_none() {
        record(NoProfileTrace, wall)
    } else if trace.header.is_none() {
        record(NoHeader, wall);
        if trace.old_header {
            record(OldHeader, wall)
        }
        if trace.wrong_route {
            record(WrongRoute, wall)
        }
    } else if trace.panel.is_none() {
        record(NoPanel, wall)
    } else {
        record(Matched, wall)
    }
    if trace.reopened {
        record(Reopened, wall)
    }
    if trace.complete {
        record(CompletePanel, trace.settle.unwrap_or_default().into())
    }
    if trace.feed_incomplete {
        record(FeedIncomplete, wall)
    }
    if trace.feed_settled {
        record(FeedSettled, trace.feed_settle.unwrap_or_default().into())
    }
    if trace.wrong_pane {
        record(WrongPane, wall)
    }
    if trace.missing_name {
        record(MissingName, wall)
    }
    for (stage, seen) in [
        (NoActive, trace.no_active),
        (NoProfile, trace.no_profile),
        (SelfPanel, trace.self_panel),
        (MultipleNames, trace.multiple_names),
        (NoIdentity, trace.no_identity),
    ] {
        if seen {
            record(stage, wall)
        }
    }
    if trace.clipped {
        record(Clipped, wall)
    }
    if trace.toast {
        record(Toast, wall)
    }
    if trace.username_route {
        record(UsernameRoute, wall)
    }
    if status == Some("ok") {
        record(
            if trace.has_username {
                HasUsername
            } else {
                NoUsername
            },
            wall,
        );
        if let Some(v) = reply {
            if v["bio"] == "" && v["linked"] != true {
                record(Empty, wall)
            }
            if trace.channel.is_some() {
                let count = v["channelPosts"].as_array().map_or(0, Vec::len);
                record(
                    match count {
                        0 => FeedMissing,
                        1 => FeedOne,
                        2 => FeedTwo,
                        _ => FeedThree,
                    },
                    0,
                )
            }
            if let Some(posts) = v["channelPosts"].as_array() {
                for p in posts {
                    record(
                        if p["authored"] == true {
                            SignedPost
                        } else {
                            Preview
                        },
                        0,
                    )
                }
            }
        }
    }
    if let Ok(mut book) = METRICS.lock() {
        if book.trace.len() >= TRACE_LIMIT {
            book.trace.pop_front();
        }
        let valid = |time: Option<u32>| time.filter(|t| *t <= 90000);
        book.trace.push_back(Step {
            lane: lane as u8,
            result: cause.unwrap_or(result),
            retry,
            ms: wall,
            wait: wall.saturating_sub(active),
            polls,
            header: valid(trace.header),
            panel: valid(trace.panel),
            settle: valid(trace.settle),
            channel: valid(trace.channel),
            feed_header: valid(trace.feed_header),
            feed_panel: valid(trace.feed_panel),
            feed_settle: valid(trace.feed_settle),
        });
    }
    flush(false);
}
fn summary(book: &Book) -> Report {
    book.series
        .iter()
        .map(|(key, value)| (*key, value.summary()))
        .collect()
}
pub fn snapshot() -> serde_json::Value {
    METRICS
        .lock()
        .ok()
        .map_or_else(|| serde_json::json!({}), |m| serde_json::json!(summary(&m)))
}
pub fn flush(force: bool) {
    let Some(path) = PATH.get() else { return };
    if let Ok(mut m) = METRICS.lock() {
        if m.series.is_empty() {
            return;
        }
        if !force
            && m.flushed
                .is_some_and(|t| t.elapsed() < Duration::from_secs(3))
        {
            return;
        }
        let Ok(raw) =
            serde_json::to_vec(&serde_json::json!({"summary":summary(&m),"trace":&m.trace}))
        else {
            return;
        };
        if crate::write_atomic(path, &raw, true).is_ok() {
            m.flushed = Some(Instant::now())
        }
    }
}
pub fn previous(root: &std::path::Path, trace: bool) -> Option<serde_json::Value> {
    let p = root.join("debug-timings-v1.json");
    let meta = std::fs::symlink_metadata(&p).ok()?;
    if !meta.is_file() || meta.len() > 128 * 1024 {
        return None;
    }
    let data: Saved = serde_json::from_slice(&std::fs::read(p).ok()?).ok()?;
    if data.trace.len() > TRACE_LIMIT {
        return None;
    }
    if trace {
        serde_json::to_value(data.trace).ok()
    } else {
        serde_json::to_value(data.summary).ok()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn bounded_numeric_summary() {
        let mut samples = Series::default();
        for n in 1..=2000 {
            samples.record(n)
        }
        assert_eq!(samples.recent.len(), 1024);
        let s = samples.summary();
        assert_eq!(
            (s.count, s.max, s.sum, s.p50, s.p95),
            (2000, 2000, 2001000, 1488, 1949)
        );
        let root = tempfile::tempdir().unwrap();
        let file = root.path().join("debug-timings-v1.json");
        for bad in [
            br#"{"user":"private"}"#.as_slice(),
            br#"{"profile":{"name":"x","count":1,"sum":2,"p50":2,"p95":2,"max":2}}"#,
        ] {
            std::fs::write(&file, bad).unwrap();
            assert!(previous(root.path(), false).is_none());
        }
        std::fs::write(&file, br#"{"summary":{},"trace":[{"user":"private"}]}"#).unwrap();
        assert!(previous(root.path(), true).is_none());
        std::fs::write(&file, br#"{"summary":{},"trace":[]}"#).unwrap();
        assert_eq!(previous(root.path(), true), Some(serde_json::json!([])));
    }
}
