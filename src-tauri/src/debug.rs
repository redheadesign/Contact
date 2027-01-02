//! Offline diagnostics and explicitly requested samples, Windows Debug only.
//! No listening port, DevTools protocol, SQL, arbitrary targets or eval API.
//! The diagnostic worker has its own allowlist and no vault write commands.
use crate::{vault, web_login, web_members, Reply, Session};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::HashSet,
    io::Write,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager, State};

pub(crate) mod resume;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Task {
    Audit,
    Next(usize),
    Retry(usize),
    Source(usize),
    Rescue(usize),
    Sample(usize),
}

struct Worker {
    task: Task,
    started: Instant,
    loaded: AtomicBool,
    allowed: Mutex<HashSet<String>>,
    export: Mutex<Value>,
}

fn parse(args: &[String]) -> Option<Task> {
    match args {
        [cmd] if cmd == "audit" => Some(Task::Audit),
        [cmd, raw]
            if matches!(
                cmd.as_str(),
                "probe" | "retry" | "source" | "rescue" | "sample"
            ) =>
        {
            let n = raw.parse::<usize>().ok()?;
            if !(1..=100).contains(&n) || n.to_string() != *raw {
                return None;
            }
            Some(if cmd == "retry" {
                Task::Retry(n)
            } else if cmd == "source" {
                Task::Source(n)
            } else if cmd == "rescue" {
                Task::Rescue(n)
            } else if cmd == "sample" {
                Task::Sample(n)
            } else {
                Task::Next(n)
            })
        }
        _ => None,
    }
}

fn output(value: Value) {
    let mut pipe = std::io::stdout().lock();
    let _ = writeln!(pipe, "{value}");
    let _ = pipe.flush();
}

fn elapsed(start: Instant) -> u64 {
    start.elapsed().as_millis() as u64
}

// Run the very same projection used for the owner's JSON export. Roundtrip
// it in memory. No plaintext export, user-supplied path or MCP approval.
fn export_check(data: &Value) -> Reply<Value> {
    let now = Instant::now();
    let ids: Vec<_> = crate::active_contacts(data)?
        .filter(|c| c["exportable"] == true)
        .filter_map(|c| c["id"].as_str().map(str::to_owned))
        .collect();
    let rows = crate::project(data, &ids)?;
    let project_ms = elapsed(now);
    let at = Instant::now();
    let raw = zeroize::Zeroizing::new(crate::export_bytes(&rows).map_err(|_| "export")?);
    let serialize_ms = elapsed(at);
    let at = Instant::now();
    let check = serde_json::from_slice::<Value>(&raw).map_err(|_| "export")?;
    let roundtrip = check == rows
        && check["contacts"].as_array().is_some_and(|records| {
            records.len() == ids.len() && records.iter().zip(&ids).all(|(c, id)| c["id"] == *id)
        });
    Ok(
        json!({"rows":ids.len(),"bytes":raw.len(),"roundtrip":roundtrip,"projectMs":project_ms,
        "serializeMs":serialize_ms,"verifyMs":elapsed(at)}),
    )
}

fn select(data: &Value, task: Task) -> Vec<String> {
    let (retry, count) = match task {
        Task::Next(n) | Task::Source(n) | Task::Sample(n) => (false, n),
        Task::Retry(n) | Task::Rescue(n) => (true, n),
        Task::Audit => return vec![],
    };
    let rows = data["profileRun"]["items"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|r| r["state"] == "queued" && (r["retry"] == true) == retry)
        .filter_map(|r| r["tgId"].as_str())
        .filter(|id| web_members::numeric_id(id))
        .filter(|id| {
            let key = format!("tg:{id}");
            data["reviews"][&key]["archived"].is_null() && data["deleted"].get(&key).is_none()
        });
    if matches!(task, Task::Sample(_)) {
        // Take the last member of each equal-sized slice, instead of
        // repeatedly opening the same first chat. No address argument.
        let all: Vec<_> = rows.collect();
        let n = count.min(all.len());
        return (1..=n)
            .map(|i| all[i * all.len() / n - 1].to_owned())
            .collect();
    }
    rows.take(count).map(str::to_owned).collect()
}

#[tauri::command]
async fn debug_snapshot(state: State<'_, Worker>, session: State<'_, Session>) -> Reply<Value> {
    if state.loaded.swap(true, Ordering::AcqRel) {
        return Err("already_started".into());
    }
    let boot = elapsed(state.started);
    let now = Instant::now();
    let mut doc = vault::load().map_err(|_| "vault")?;
    // The headless worker never prompts for or bypasses a vault password.
    if doc.get("pass").is_some() {
        return Err("locked".into());
    }
    let update_options = crate::updates::info(&doc);
    let mut data = doc["data"].take();
    if !data["contacts"].is_array() {
        return Err("no_data".into());
    }
    let loaded = elapsed(now);
    let mut export = export_check(&data)?;
    export["bootMs"] = json!(boot);
    export["automaticChecks"] = update_options["automatic"].clone();
    export["debugUpdates"] = update_options["unattended"].clone();
    export["vaultMs"] = json!(loaded);
    *state.export.lock().map_err(|_| "worker")? = export;
    let selected = select(&data, state.task);
    *state.allowed.lock().map_err(|_| "worker")? = selected.iter().cloned().collect();
    *session.open.lock().map_err(|_| "worker")? = true;
    // Leave files, app configuration, personal notes and credentials out.
    if let Some(fields) = data.as_object_mut() {
        fields.retain(|name, _| {
            matches!(
                name.as_str(),
                "contacts" | "reviews" | "deleted" | "analysis" | "profileRun"
            )
        });
    }
    for key in ["analysis", "profileRun"] {
        if let Some(run) = data[key].as_object_mut() {
            run.remove("instruction");
            run.remove("model");
            run.remove("title");
            run.remove("notices");
        }
    }
    Ok(
        json!({"data":data,"selected":selected,"network":state.task!=Task::Audit,"source":matches!(state.task,Task::Source(_)|Task::Rescue(_)|Task::Sample(_))}),
    )
}

#[tauri::command]
async fn debug_connect(
    app: AppHandle,
    state: State<'_, Worker>,
    session: State<'_, Session>,
) -> Reply<()> {
    drop(session.guard()?);
    if state.task == Task::Audit || state.allowed.lock().map_err(|_| "worker")?.is_empty() {
        return Err("not_requested".into());
    }
    if app.get_webview_window(web_login::LABEL).is_none() {
        let url = tauri::Url::parse(web_login::ADDRESS).map_err(|_| "url")?;
        web_login::build_webk(&app, web_login::LABEL, url)?;
    }
    Ok(())
}

#[tauri::command]
async fn debug_profile(
    app: AppHandle,
    state: State<'_, Worker>,
    run_id: String,
    id: String,
    channel: Option<String>,
    lane: usize,
) -> Reply<Value> {
    if !state.allowed.lock().map_err(|_| "worker")?.remove(&id) {
        return Err("not_selected".into());
    }
    // Production also verifies run, channel, revision, archive, deletion,
    // lane ownership, timing and peer identity against the saved queue.
    web_members::telegram_web_profile(app, run_id, id, channel, Some(lane)).await
}

#[tauri::command]
async fn debug_source(
    app: AppHandle,
    state: State<'_, Worker>,
    run_id: String,
) -> Reply<web_members::prepare::Summary> {
    if !matches!(
        state.task,
        Task::Source(_) | Task::Rescue(_) | Task::Sample(_)
    ) {
        return Err("not_requested".into());
    }
    let selected = state.allowed.lock().map_err(|_| "worker")?.clone();
    if selected.is_empty() {
        return Err("no_queue".into());
    }
    web_members::prepare::prepare(app, run_id, Some(selected), None, None).await
}

// No arbitrary strings in the report, including untrusted Telegram errors.
// Numerics have fixed names. The live reader cannot invoke any of these.
#[derive(Deserialize, Debug)]
#[serde(rename_all = "snake_case")]
enum Outcome {
    Ok,
    Locked,
    NoData,
    NoQueue,
    Login,
    Offline,
    Dialog,
    Limited,
    Unsupported,
    Cancelled,
    Timeout,
    Vault,
    Session,
    Error,
    Inconsistent,
}

#[derive(Deserialize, serde::Serialize, Default)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
struct Counts {
    company_badges: u32,
    company_filters: u32,
    probable_badges: u32,
    badges_with_status: u32,
    badges_from_pack: u32,
    status_packs: u32,
    status_icons: u32,
    channel_avatars: u32,
    post_thumbnails: u32,
    direct_without_badge: u32,
    direct_conflicting: u32,
    direct_excluded: u32,
    direct_unclassified: u32,
    source_lists: u32,
    folder_ms: u32,
    limited_folder: u32,
    source_candidates: u32,
    members_ms: u32,
    limited_members: u32,
    source_matches: u32,
    usernames: u32,
    refs: u32,
    source_chats: u32,
    reported_company: u32,
    reported_role: u32,
    name_only: u32,
    bio_signals: u32,
    channel_signals: u32,
    post_signals: u32,
    ready_signals: u32,
    work_mentions: u32,
    employer_name_only: u32,
    without_evidence: u32,
    unconfirmed_empty: u32,
    unknown_channel: u32,
    weak_accepted: u32,
    potential_misses: u32,
    flagged_claims: u32,
    unflagged_claims: u32,
    unsupported_unflagged: u32,
    unflagged_history: u32,
    unflagged_exclusion: u32,
    unflagged_context: u32,
    unflagged_phrase: u32,
    unflagged_decision: u32,
    company_matches: u32,
    company_conflicts: u32,
    company_abstentions: u32,
    role_matches: u32,
    role_conflicts: u32,
    role_abstentions: u32,
    unresolved_brand: u32,
    unresolved_handle: u32,
    unresolved_context: u32,
    unresolved_line: u32,
    historical_or_client: u32,
    unsupported_claims: u32,
    direct_bio: u32,
    unassigned_direct: u32,
    direct_role: u32,
    evidence_cards: u32,
    work_excluded: u32,
    work_unresolved: u32,
    company_mentions: u32,
    role_mentions: u32,
    anonymous_mentions: u32,
    anonymous_work: u32,
    missing_profile: u32,
    with_sources: u32,
    exact_posts: u32,
    desktop_channels: u32,
    contacts: u32,
    active: u32,
    archived: u32,
    deleted: u32,
    protected_archive: u32,
    checked: u32,
    empty: u32,
    with_bio: u32,
    with_channel: u32,
    linked: u32,
    with_channel_bio: u32,
    posts: u32,
    authored: u32,
    eligible_posts: u32,
    preview_only: u32,
    company: u32,
    role: u32,
    manual: u32,
    auto_company: u32,
    unclear: u32,
    reviewed: u32,
    with_signals: u32,
    prepared: u32,
    suppressed: u32,
    lost_bio: u32,
    lost_channel: u32,
    ambiguous: u32,
    rejected_auto: u32,
    archived_with_signals: u32,
    would_archive: u32,
    model_calls: u32,
    model_answers: u32,
    ready: u32,
    pending: u32,
    deferred: u32,
    unavailable: u32,
    health_checks: u32,
    selected: u32,
    attempted: u32,
    received: u32,
    missed: u32,
    postponed: u32,
    panel: u32,
    peer: u32,
    changed: u32,
    mismatch: u32,
    workers: u32,
    trials: u32,
    analysis_ms: u32,
    connect_ms: u32,
    sample_ms: u32,
    prep_ms: u32,
    queue_ms: u32,
    p50_ms: u32,
    p95_ms: u32,
    max_ms: u32,
    busy_ms: u32,
    success_ms: u32,
    failure_ms: u32,
}

#[tauri::command]
fn debug_finish(
    app: AppHandle,
    state: State<'_, Worker>,
    outcome: Outcome,
    totals: Counts,
    sample: Counts,
) {
    let report = json!({
        "version":env!("CARGO_PKG_VERSION"),"outcome":format!("{outcome:?}"),
        "export":state.export.lock().ok().map(|v|v.clone()),
        "totals":totals, "sample":sample, "timings":crate::timings::snapshot(),"elapsedMs":elapsed(state.started)
    });
    output(report);
    app.exit(if matches!(outcome, Outcome::Ok) { 0 } else { 2 });
}

// The Debug owner can opt this Windows profile in. Public downloads and
// other machines do not inherit that choice. Never change the user's vault.
const AUTO_FLAG: &str = "debug-updates-v1";
fn opt_path() -> Option<PathBuf> {
    Some(dirs::data_local_dir()?.join(crate::APP_ID).join(AUTO_FLAG))
}
pub fn opted_in() -> bool {
    opt_path().is_some_and(|p| {
        std::fs::symlink_metadata(&p).is_ok_and(|m| m.is_file() && m.len() == 1)
            && std::fs::read(p).is_ok_and(|v| v == b"1")
    })
}
fn opt(enabled: bool) -> Reply<()> {
    let p = opt_path().ok_or("dir")?;
    crate::write_atomic(&p, if enabled { b"1" } else { b"0" }, true)
}
pub fn in_tray(app: &AppHandle) -> bool {
    let views = app.webview_windows();
    opted_in()
        && views.contains_key("main")
        && views.values().all(|w| matches!(w.is_visible(), Ok(false)))
}

// Narrow, short-lived ceiling for an already active reader pool. This is
// never a command to start a job, open Telegram or accept a consent prompt.
const READERS_FLAG: &str = "debug-readers-v1";
const TUNING_WINDOW: Duration = Duration::from_secs(15 * 60);
fn parse_limit(raw: &[u8]) -> Option<usize> {
    match raw {
        b"auto" => Some(0),
        b"1" | b"2" | b"4" | b"6" | b"8" | b"10" | b"12" | b"16" => {
            std::str::from_utf8(raw).ok()?.parse().ok()
        }
        _ => None,
    }
}

pub fn reader_limit(dir: &std::path::Path) -> usize {
    let read = || -> Option<usize> {
        let path = dir.join(READERS_FLAG);
        let meta = std::fs::symlink_metadata(&path).ok()?;
        if !meta.is_file()
            || meta.len() > 4
            || meta.modified().ok()?.elapsed().ok()? >= TUNING_WINDOW
        {
            return None;
        }
        parse_limit(&std::fs::read(path).ok()?)
    };
    read().unwrap_or_default()
}

// Inspect the saved checkpoint without creating a WebView, launching
// Telegram or a CLI assistant. Only counters cross this boundary.
fn queue_counts(doc: &Value) -> Value {
    if doc.get("pass").is_some() {
        return json!({"outcome":"Locked"});
    }
    let data = &doc["data"];
    let Some(contacts) = data["contacts"].as_array() else {
        return json!({"outcome":"NoData"});
    };
    let profiles = &data["profileRun"];
    let analysis = &data["analysis"];
    let people = profiles["items"].as_array().map_or(&[][..], Vec::as_slice);
    let results = analysis["items"].as_array().map_or(&[][..], Vec::as_slice);
    let count = |items: &[Value], state: &str| items.iter().filter(|v| v["state"] == state).count();
    let prepared = profiles["prepared"].as_u64().unwrap_or_default();
    let rest = &people[prepared.min(people.len() as u64) as usize..];
    let (next, later) = rest.split_at(rest.len().min(500));
    let run = &analysis["profiles"];
    let tail = &data["catchUp"];
    let in_tail = tail.is_object() && tail["runId"] == analysis["id"];
    let metric = |key: &str| {
        if in_tail {
            tail[key].as_u64().unwrap_or_default()
        } else {
            0
        }
    };
    let mut titles = HashSet::new();
    let mut votes = 0;
    let mut logos = 0;
    let mut links = 0;
    let mut pictured = 0;
    for c in contacts {
        let v = &c["statusFinding"];
        if v["v"] == 1
            && v["doc"] == c["statusDocId"]
            && v["title"] == c["statusPackTitle"].as_str().unwrap_or("")
            && c["statusGift"] != true
            && c["statusIcon"].is_string()
        {
            votes += 1;
            if v["company"].is_string() {
                logos += 1;
            }
            if let Some(t) = v["title"].as_str().filter(|s| !s.is_empty()) {
                titles.insert(t);
            }
        }
        for r in c["chatRefs"].as_array().into_iter().flatten() {
            links += 1;
            if let Some(id) = r["id"].as_str() {
                if data["chatPhotos"][id].is_string() {
                    pictured += 1;
                }
            }
        }
    }
    let final_count = |name: &str| run[name].as_u64().unwrap_or_default();
    let repairs = ["next", "retries"]
        .iter()
        .filter(|&&key| profiles["sourceRepairs"][key] == true)
        .count();
    let posts: usize = contacts
        .iter()
        .filter_map(|c| c["channelPosts"].as_array())
        .map(Vec::len)
        .sum();
    let mut stats = json!({
        "outcome":"Ok", "version":env!("CARGO_PKG_VERSION"), "contacts":contacts.len(),
        "profileQueue":people.len(), "pending":count(people, "queued"),
        "previewsOnly":profiles["previewOf"].is_string(), "analysisSize":results.len(),
        "packsOnly":profiles["packsOnly"]==true,
        "statusDocs":contacts.iter().filter(|c|c["statusDocId"].is_string()).count(),
        "statusGifts":contacts.iter().filter(|c|c["statusGift"] == true).count(),
        "statusMissingIcons":contacts.iter().filter(|c|c["statusDocId"].is_string() && !c["statusIcon"].is_string()).count(),
        "statusPacks":contacts.iter().filter(|c|c["statusPackTitle"].is_string()).count(),
        "statusIcons":contacts.iter().filter(|c|c["statusIcon"].is_string()).count(),
        "statusBrands":contacts.iter().filter(|c|c["statusBrand"].is_string()).count(),
        "channelAvatars":contacts.iter().filter(|c|c["channelAvatar"].is_string()).count(),
        "postThumbnails":contacts.iter().filter(|c| {
            let post=if c["channelPreview"].is_object(){&c["channelPreview"]}else{&c["channelPosts"][0]};
            post["thumbnail"].is_string()
        }).count(),
        "retry":people.iter().filter(|r| r["state"]=="queued" && r["retry"]==true).count(),
        "received":count(people, "ready")+count(people, "empty"),
        "unavailable":count(people, "unavailable"), "posts":posts,
        "prepared":prepared, "nextGroup":next.len(), "nextWaiting":count(next,"queued"),
        "sourceRepairs":repairs,
        "readyLater":later.len()-count(later,"queued"),
        "processedProfiles":final_count("loaded"),"processedPosts":final_count("posts"),
        "processedChannels":final_count("channels"),
        "processedUnavailable":run["unavailable"].as_array().map_or(0, Vec::len),
        "modelLocal":count(results,"local"),"modelReused":results.iter()
            .filter(|r| r["state"]=="codex" && r["reused"]==true).count(),
        "modelCalls":analysis["calls"].as_u64().unwrap_or_default(),
        "modelAnswers":results.iter().filter(|r| r["state"]=="codex" && r["reused"]!=true).count(),
        "modelPending":count(results,"waiting"), "modelReview":count(results,"review"),
        "modelChanged":count(results,"changed"), "modelNoData":count(results,"empty")
    });
    stats["directory"] = json!({"addressBook":contacts.iter().filter(|c|c["telegramContact"]==true).count(),
        "chatPhotos":data["chatPhotos"].as_object().map_or(0,|p|p.len()),"links":links,"pictured":pictured});
    stats["extra"] = json!({
        "phase":if in_tail {match tail["stage"].as_str(){
            Some("directory")=>1,Some("icons")=>2,Some("cards")=>3,Some("done")=>4,_=>0
        }}else{0},
        "step":metric("bookStep"), "total":metric("total"),"checked":metric("checked"),"requests":metric("calls"),
        "folder":metric("folderCount"),"groups":metric("matchedGroups"),"avatars":metric("groupAvatars"),
        "directory":if in_tail {match tail["directory"].as_str(){
            Some("ok")=>1,Some("partial")=>2,Some("skipped")=>3,_=>0
        }}else{0},
        "hits":metric("hits"),"profiles":metric("pendingCards"),
        "packTitles":titles.len(),"covered":votes,"identified":logos
    });
    stats
}

pub fn run(mut context: tauri::Context<tauri::Wry>, dir: PathBuf, args: Vec<String>) {
    if args.first().is_some_and(|s| {
        matches!(
            s.as_str(),
            "resume" | "previews" | "packs" | "complete" | "directory"
        )
    }) {
        resume::request(dir, &args);
        return;
    }
    if args == ["queue"] {
        if cfg!(debug_assertions) || !dir.join("contacts.vault").is_file() {
            output(json!({"outcome":"NoData"}));
            return;
        }
        let report = vault::init(dir)
            .and_then(|_| vault::load())
            .map(|doc| queue_counts(&doc))
            .unwrap_or_else(|_| json!({"outcome":"Unavailable"}));
        output(report);
        return;
    }
    if args.first().is_some_and(|s| s == "readers") {
        let limit = reader_limit(&dir);
        let desired = match args.as_slice() {
            [_] => Some(limit),
            [_, arg] => parse_limit(arg.as_bytes()).filter(|_| {
                dir.join("contacts.vault").is_file()
                    && crate::write_atomic(&dir.join(READERS_FLAG), arg.as_bytes(), true).is_ok()
            }),
            _ => None,
        };
        let current = reader_limit(&dir);
        output(
            json!({"outcome":if desired == Some(current) {"Ok"} else {"InvalidSetting"},
            "limit": current, "windowSeconds": TUNING_WINDOW.as_secs()}),
        );
        return;
    }
    if args == ["check"] {
        output(crate::updates::debug_check());
        return;
    }
    if args == ["auto-on"] || args == ["auto-off"] {
        let enabled = args == ["auto-on"];
        let done = opt(enabled).is_ok() && opted_in() == enabled;
        output(json!({"outcome":if done{"Ok"}else{"WriteFailed"},"unattended":opted_in()}));
        return;
    }
    if args == ["timings"] || args == ["trace"] {
        let trace = args == ["trace"];
        output(
            json!({"version":env!("CARGO_PKG_VERSION"),(args[0].as_str()):crate::timings::previous(&dir,trace)}),
        );
        return;
    }
    if args == ["link"] {
        let start = Instant::now();
        let launch = crate::links::launch("@telegram");
        output(
            json!({"version":env!("CARGO_PKG_VERSION"),"desktop":matches!(launch,Ok(crate::links::Opened::Desktop)),
                      "browser":matches!(launch,Ok(crate::links::Opened::Browser)),"ms":elapsed(start)}),
        );
        return;
    }
    let Some(task) = parse(&args) else {
        output(json!({"outcome":"InvalidCommand"}));
        return;
    };
    // Reject diagnostic network access from dev servers or externally
    // supplied URLs. Only the compiled-in diagnostic entry point is used.
    if cfg!(debug_assertions) || !dir.join("contacts.vault").is_file() {
        output(json!({"outcome":"NoData"}));
        return;
    }
    let start = Instant::now();
    let window = &mut context.config_mut().app.windows[0];
    window.visible = false;
    window.focus = false;
    window.devtools = Some(false);
    window.url = tauri::WebviewUrl::App("index.html#diagnostic".into());
    let handler: fn(tauri::ipc::Invoke<tauri::Wry>) -> bool = tauri::generate_handler![
        debug_snapshot,
        debug_connect,
        debug_profile,
        debug_source,
        debug_finish,
        web_members::telegram_web_capacity,
        web_members::telegram_web_pool,
        web_members::telegram_web_status,
        web_members::telegram_web_cancel
    ];
    let app = tauri::Builder::default()
        .manage(Worker {
            task,
            started: start,
            loaded: AtomicBool::new(false),
            allowed: Mutex::new(HashSet::new()),
            export: Mutex::new(Value::Null),
        })
        .manage(web_members::WebAccess::default())
        .setup(move |app| {
            vault::init(dir.clone()).map_err(std::io::Error::other)?;
            app.manage(Session {
                dir,
                open: Mutex::new(false),
                telegram_settings: tauri::async_runtime::Mutex::new(()),
            });
            let handle = app.handle().clone();
            let timeout = if task == Task::Audit { 60 } else { 1300 };
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_secs(timeout));
                output(json!({"outcome":"Timeout"}));
                handle.exit(2);
            });
            Ok(())
        })
        .invoke_handler(move |invoke| {
            let webview = invoke.message.webview_ref();
            if webview.label() != "main"
                || !webview.url().is_ok_and(|url| {
                    url.scheme() == "http" && url.host_str() == Some("tauri.localhost")
                        || url.scheme() == "tauri" && url.host_str() == Some("localhost")
                })
            {
                return false;
            }
            handler(invoke)
        })
        .build(context);
    match app {
        Ok(app) => app.run(|_, _| {}),
        Err(_) => output(json!({"outcome":"WindowError"})),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn summary_shows_scattered_completion_and_keeps_totals_when_the_queue_finishes() {
        let mut items = vec![json!({"state":"ready"}); 1004];
        items[999] = json!({"state":"queued"});
        items[1003] = json!({"state":"queued","retry":true});
        let mut data = json!({"data":{"contacts":[],"profileRun":{"items":items,"prepared":500},
            "analysis":{"profiles":{"loaded":500,"channels":18,"posts":37,"unavailable":["private"]},
                "items":[{"state":"local"},{"state":"codex","reused":true}]}}});
        let counters = queue_counts(&data);
        assert_eq!(counters["nextGroup"], 500);
        assert_eq!(counters["nextWaiting"], 1);
        assert_eq!(counters["readyLater"], 3);
        data["data"]["profileRun"] = Value::Null;
        let result = queue_counts(&data);
        assert_eq!(result["nextGroup"], 0);
        assert_eq!(result["processedProfiles"], 500);
        assert_eq!(result["processedChannels"], 18);
        assert_eq!(result["processedPosts"], 37);
        assert_eq!(result["processedUnavailable"], 1);
        assert_eq!(result["modelLocal"], 1);
        assert_eq!(result["modelReused"], 1);
        assert!(!result.to_string().contains("private"));
    }

    #[test]
    fn queue_counters_do_not_expose_any_row_or_prompt() {
        let mut doc = json!({"data":{
            "contacts":[{"name":"Private","channelPosts":[{"text":"Private"}]}],
            "profileRun":{"items":[{"state":"ready","retry":true},{"state":"queued","retry":true}],"prepared":1},
            "analysis":{"calls":3,"model":"Private","instruction":"Private",
                "items":[{"id":"Private","state":"codex"},{"state":"codex","reused":true},
                    {"state":"waiting"},{"state":"review"}]}
        }});
        let counts = queue_counts(&doc);
        assert_eq!(counts["modelCalls"], 3);
        for key in [
            "contacts",
            "posts",
            "pending",
            "received",
            "retry",
            "prepared",
            "modelAnswers",
            "modelPending",
            "modelReview",
        ] {
            assert_eq!(counts[key], 1);
        }
        assert!(!counts.to_string().contains("Private"));
        doc["pass"] = json!("Private");
        assert_eq!(queue_counts(&doc), json!({"outcome":"Locked"}));
    }
    #[test]
    fn reader_ceiling_is_bounded_and_expires() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(READERS_FLAG);
        assert_eq!(reader_limit(dir.path()), 0);
        for bad in ["-1", "3", "02", "1\n", "99", "16x", "start", "", "AUTO"] {
            assert_eq!(parse_limit(bad.as_bytes()), None);
        }
        for good in ["1", "2", "4", "6", "8", "10", "12", "16", "auto"] {
            std::fs::write(&path, good).unwrap();
            assert_eq!(reader_limit(dir.path()), good.parse().unwrap_or(0));
        }
        std::fs::write(&path, "2").unwrap();
        std::fs::File::options()
            .write(true)
            .open(&path)
            .unwrap()
            .set_modified(std::time::SystemTime::now() - TUNING_WINDOW)
            .unwrap();
        assert_eq!(reader_limit(dir.path()), 0);
    }
    #[test]
    fn bounded_aggregates_and_selection() {
        let args = |line: &str| {
            parse(
                &line
                    .split_whitespace()
                    .map(str::to_owned)
                    .collect::<Vec<_>>(),
            )
        };
        for cmd in [
            "next",
            "audit --path",
            "probe 0",
            "probe 101",
            "probe 12345",
            "probe https://bad.test",
            "retry +1",
            "retry 01",
        ] {
            assert_eq!(args(cmd), None)
        }
        assert_eq!(args("audit"), Some(Task::Audit));
        assert_eq!(args("probe 50"), Some(Task::Next(50)));
        let data = json!({"profileRun":{"items":[{"state":"ready","tgId":"1"},{"state":"queued","retry":true,"tgId":"2"},{"state":"queued","tgId":"3"}]}});
        assert_eq!(select(&data, Task::Retry(1)), ["2"]);
        assert_eq!(select(&data, Task::Next(2)), ["3"]);
        assert!(select(&data, Task::Audit).is_empty());
        let sample = json!({"profileRun":{"items":(1..=10).map(|id|json!({"state":"queued","tgId":id.to_string()})).collect::<Vec<_>>()}});
        assert_eq!(select(&sample, Task::Sample(3)), ["3", "6", "10"]);
        assert_eq!(select(&sample, Task::Sample(100)).len(), 10);
        assert!(select(&json!({}), Task::Sample(100)).is_empty());
        assert_eq!(args("sample 48"), Some(Task::Sample(48)));
        for invalid in [
            json!({"bio":"hello"}),
            json!({"company":"secret"}),
            json!({"p50Ms":-5}),
        ] {
            assert!(serde_json::from_value::<Counts>(invalid).is_err());
        }
    }
}
