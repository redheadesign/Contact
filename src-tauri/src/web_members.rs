//! User-initiated list reader for the bundled WebK window. Only the local
//! main window can start a job. The remote page never gets a command bridge.
use crate::{web_login::LABEL, Reply, Session};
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
const REOPEN: &str = "Откройте Telegram Web в Contact и снова загрузите чаты.";
const RETRY: &str = "Не удалось прочитать список Telegram Web. Обновите список или откройте нужную папку в веб-окне.";
const CANCELLED: &str = "Загрузка отменена.";
const BUSY: &str = "Дождитесь загрузки или нажмите «Отменить».";

#[derive(Default)]
pub struct WebAccess(Mutex<Access>);
#[derive(Default)]
struct Access {
    page: u128,
    groups: HashSet<String>,
    active: Option<u128>,
}
impl Access {
    // IDs must come from the group picker for the same open WebK document.
    fn begin(&mut self, group: Option<&str>) -> Reply<(u128, u128)> {
        if self.active.is_some() {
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
        *access = Access::default();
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
}
#[derive(Deserialize)]
struct Member {
    id: String,
    name: String,
    #[serde(default)]
    username: String,
}
#[derive(Deserialize)]
struct ResultPage {
    status: String,
    #[serde(default)]
    groups: Vec<Group>,
    #[serde(default)]
    members: Vec<Member>,
}

// Never forward free-form values returned by a website to the main window.
fn checked(data: ResultPage, roster: bool) -> Reply<(Value, Option<HashSet<String>>)> {
    let mut limited = match data.status.as_str() {
        "ok" => false,
        "partial" => true,
        "hidden" | "unavailable" if roster => true,
        "login" if !roster => return Ok((json!({"state":"login","groups":[]}), None)),
        "cancelled" => return Err(CANCELLED.into()),
        "stale" | "login" | "unavailable" => return Err(REOPEN.into()),
        _ => return Err(RETRY.into()),
    };
    let mut ids = HashSet::new();
    let mut rows = vec![];
    if roster {
        if data.members.len() > 10000 || !data.groups.is_empty() {
            return Err(RETRY.into());
        }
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
            rows.push(json!({"id":item.id,"name":name,"username":user}));
        }
        let mut reply = json!({"items":rows,"limited":limited});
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
        for group in data.groups {
            let title = clean(&group.title);
            if !group.id.strip_prefix('-').is_some_and(numeric_id) || title.is_empty() {
                limited = true;
                continue;
            }
            if ids.insert(group.id.clone()) {
                rows.push(json!({"id":group.id,"title":title,"uncertain":group.uncertain}));
            }
        }
        Ok((
            json!({"state":"ready","groups":rows,"limited":limited}),
            Some(ids),
        ))
    }
}

fn evaluate(window: &WebviewWindow, script: String) -> Reply<ResultPage> {
    let (tx, rx) = mpsc::sync_channel(1);
    window
        .eval_with_callback(script, move |result| {
            let _ = tx.try_send(result);
        })
        .map_err(|_| REOPEN)?;
    let raw = rx
        .recv_timeout(Duration::from_secs(6))
        .map_err(|_| REOPEN)?;
    if raw.len() > 12 * 1024 * 1024 {
        return Err(RETRY.into());
    }
    serde_json::from_str(&raw).map_err(|_| RETRY.into())
}

fn script(action: &str, key: u128, page: u128, group: Option<&str>) -> String {
    // No interpolation of titles, member names or data from the clipboard.
    let params = json!([action, key.to_string(), page.to_string(), group]);
    let readers = if action == "start" { GROUPS } else { "" };
    let members = if action == "start" && group.is_some() {
        ROSTER
    } else {
        ""
    };
    format!("(()=>{{\n{readers}\n{members}\n{JOB}\nreturn webkJob(...{params});\n}})()")
}

fn run(app: &AppHandle, group: Option<&str>) -> Reply<Value> {
    let window = app.get_webview_window(LABEL).ok_or(REOPEN)?;
    let main = app.get_webview_window("main").ok_or(REOPEN)?;
    let access = app.state::<WebAccess>();
    let (key, page) = access.0.lock().map_err(|_| RETRY)?.begin(group)?;
    let result = (|| {
        let start = Instant::now();
        let limit = Duration::from_secs(if group.is_some() { 105 } else { 45 });
        let poll = script("poll", key, page, group);
        let mut first = true;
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
                    return Ok((json!({"state":"login","groups":[]}), None));
                }
                if !super::web_login::allowed(&url) || !matches!(url.path(), "/k/" | "/k") {
                    return Err(REOPEN.into());
                }
            }
            let code = if first {
                script("start", key, page, group)
            } else {
                poll.clone()
            };
            first = false;
            let response = evaluate(&window, code)?;
            if response.status != "waiting" {
                return checked(response, group.is_some());
            }
            std::thread::sleep(Duration::from_millis(180));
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

async fn read(app: AppHandle, group: Option<String>) -> Reply<Value> {
    drop(app.state::<Session>().guard()?);
    tauri::async_runtime::spawn_blocking(move || run(&app, group.as_deref()))
        .await
        .map_err(|_| RETRY)?
}

#[tauri::command]
pub async fn telegram_web_groups(app: AppHandle) -> Reply<Value> {
    read(app, None).await
}

#[tauri::command]
pub async fn telegram_web_members(app: AppHandle, group_id: String) -> Reply<Value> {
    read(app, Some(group_id)).await
}

#[tauri::command]
pub fn telegram_web_cancel(access: State<'_, WebAccess>) -> Reply<()> {
    access.0.lock().map_err(|_| RETRY)?.active = None;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn page(value: Value) -> ResultPage {
        serde_json::from_value(value).unwrap()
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
                {"id":"10","name":"A","username":"@first_person","phone":"ignored","snippet":"no"},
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
           {"id":"10","name":"A","username":"first_person"},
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
