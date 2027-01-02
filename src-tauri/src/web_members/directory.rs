//! Restore old group links only after matching the participant by numeric
//! Telegram ID. Read the Contacts tab once instead of opening every DM.
use super::{
    numeric_id, prepare, run, run_job, AppHandle, Manager, Reply, Session, WebAccess, CANCELLED,
    LABEL, RETRY,
};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

// Only exact, unique titles in the complete folder can share a preview.
// The group ID used to navigate still comes from a verified roster.
fn unambiguous(folder: &Value) -> HashSet<&str> {
    let mut titles = HashMap::new();
    if folder["state"] == "ready" && folder["limited"] == false {
        for g in folder["groups"].as_array().into_iter().flatten() {
            if let Some(title) = g["title"].as_str().filter(|t| !t.trim().is_empty()) {
                *titles.entry(title).or_insert(0usize) += 1;
            }
        }
    }
    titles
        .into_iter()
        .filter_map(|(title, n)| (n == 1).then_some(title))
        .collect()
}

fn selected(data: &Value, run: &str) -> Reply<HashSet<String>> {
    let analysis = &data["analysis"];
    if analysis["id"] != run || !data["profileRun"].is_null() || analysis["stopped"] == true {
        return Err(CANCELLED.into());
    }
    let items = analysis["items"].as_array().ok_or(CANCELLED)?;
    if items.iter().any(|i| i["state"] == "waiting") {
        return Err(CANCELLED.into());
    }
    let ids: HashSet<_> = items.iter().filter_map(|i| i["id"].as_str()).collect();
    let mut peers = HashSet::new();
    for c in data["contacts"].as_array().ok_or(CANCELLED)? {
        let Some(id) = c["tgId"].as_str().filter(|s| numeric_id(s)) else {
            continue;
        };
        let key = format!("tg:{id}");
        if c["id"].as_str().is_some_and(|k| ids.contains(k))
            && data["deleted"].get(&key).is_none()
            && data["reviews"][&key]["archived"].is_null()
            && c["source"] != "Пример"
        {
            peers.insert(id.to_owned());
        }
    }
    Ok(peers)
}

fn intersection(raw: &Value, allowed: &HashSet<String>) -> Vec<String> {
    raw.as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .filter(|s| allowed.contains(*s))
        .map(str::to_owned)
        .collect()
}

fn directory(app: &AppHandle, run_id: &str, generation: u64) -> Reply<Value> {
    let live = || -> Reply<()> {
        drop(app.state::<Session>().guard()?);
        if !app
            .get_webview_window(LABEL)
            .is_some_and(|w| matches!(w.is_visible(), Ok(false)))
        {
            return Err(CANCELLED.into());
        }
        app.state::<WebAccess>()
            .0
            .lock()
            .map_err(|_| RETRY)?
            .current(generation)
    };
    live()?;
    let doc = crate::vault::load()?;
    let data = &doc["data"];
    let peers = selected(data, run_id)?;
    if peers.is_empty() {
        return Ok(json!({"groups":[],"saved":[],"stage":0}));
    }
    let folder = run(app, None, false)?;
    live()?;
    if folder["state"] != "ready" {
        return Err(super::REOPEN.into());
    }
    let mut candidates = prepare::candidates(&peers, data, &folder);
    let known: HashSet<_> = data["contacts"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|c| {
            let uid = c["tgId"].as_str()?;
            peers.contains(uid).then_some((uid, c))
        })
        .flat_map(|(uid, c)| {
            c["chatRefs"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(move |r| Some((uid.to_string(), r["id"].as_str()?.to_owned())))
        })
        .collect();
    drop(doc);
    let mut groups = Vec::new();
    let unique = unambiguous(&folder);
    let mut partial = folder["limited"] == true;
    for group in folder["groups"].as_array().into_iter().flatten() {
        let Some(id) = group["id"].as_str() else {
            continue;
        };
        let Some(members) = candidates.remove(id) else {
            continue;
        };
        if groups.len() >= 24 {
            partial = true;
            break;
        }
        let mut photo = group["avatar"].clone();
        let mut linked = Vec::new();
        // An existing exact reference never has to be proved from scratch.
        if photo.is_null()
            || members
                .iter()
                .any(|uid| !known.contains(&(uid.clone(), id.into())))
        {
            live()?;
            match run(app, Some(id), true) {
                Ok(result) => {
                    linked = intersection(&result["ids"], &members);
                    partial |= result["limited"] == true || result["ids"].is_null();
                    if photo.is_null() {
                        photo = result["avatar"].clone()
                    }
                }
                Err(message) if message == RETRY => partial = true,
                Err(message) => return Err(message),
            }
        }
        let single = group["title"].as_str().is_some_and(|t| unique.contains(t));
        groups.push(
            json!({"id":id,"title":group["title"],"members":linked,"avatar":photo,"single":single}),
        )
    }
    live()?;
    // Only the intersection leaves the native reader. Unknowns stay unknown.
    let book = match run_job(app, None, true, true) {
        Ok(page) => page,
        Err(message) if message == RETRY => Value::Null,
        Err(message) => return Err(message),
    };
    live()?;
    Ok(
        json!({"groups":groups,"saved":intersection(&book["saved"],&peers),
        "stage":book["stage"].as_u64().unwrap_or_default(),"limited":partial,
        "folderCount":folder["groups"].as_array().map_or(0,Vec::len)}),
    )
}

#[tauri::command]
pub async fn telegram_web_directory(app: AppHandle, run_id: String) -> Reply<Value> {
    let generation = app
        .state::<WebAccess>()
        .0
        .lock()
        .map_err(|_| RETRY)?
        .generation;
    tauri::async_runtime::spawn_blocking(move || directory(&app, &run_id, generation))
        .await
        .map_err(|_| RETRY)?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn preview_requires_complete_unique_source() {
        let mut folder = json!({"state":"ready","limited":false,"groups":[
            {"id":"-1","title":"One"},{"id":"-2","title":"Two"},{"id":"-3","title":"Two"}
        ]});
        assert_eq!(unambiguous(&folder), HashSet::from(["One"]));
        folder["limited"] = json!(true);
        assert!(unambiguous(&folder).is_empty());
    }
    #[test]
    fn address_book_is_intersected_with_the_current_run() {
        let mut data = json!({"contacts":[
            {"id":"a","tgId":"11"},{"id":"b","tgId":"12"},{"id":"c","tgId":"13"},{"id":"d","tgId":"14"}
        ],"reviews":{"tg:12":{"archived":"manual"}},"deleted":{"tg:13":"then"},
            "analysis":{"id":"r","items":[{"id":"a"},{"id":"b"},{"id":"c"}]}});
        let ids = selected(&data, "r").unwrap();
        assert_eq!(
            intersection(&json!(["11", "12", "13", "14", "99"]), &ids),
            vec!["11"]
        );
        assert!(selected(&data, "wrong").is_err());
        data["analysis"]["items"][0]["state"] = json!("waiting");
        assert!(selected(&data, "r").is_err());
    }
}
