//! An old membership import may outlive Web K's in-memory peer cache.
//! Re-open only member lists from this saved run. Never infer identity,
//! store members or read chat messages from a matching folder title.
use super::{numeric_id, profiles::Scope, run, Reply, Session, WebAccess, CANCELLED, RETRY};
use serde::Serialize;
use serde_json::Value;
use std::{
    collections::{BTreeMap, HashSet},
    time::Instant,
};
use tauri::{AppHandle, Manager};

#[derive(Default, Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    folder_ms: u32,
    limited_folder: u32,
    source_candidates: u32,
    members_ms: u32,
    limited_members: u32,
    source_matches: u32,
    source_lists: u32,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    restored: Vec<usize>,
}

fn elapsed(t: Instant) -> u32 {
    t.elapsed().as_millis().min(u32::MAX as u128) as u32
}
type Sources = BTreeMap<String, HashSet<String>>;

fn candidates(selected: &HashSet<String>, data: &Value, list: &Value) -> Sources {
    let mut groups = Sources::new();
    if list["state"] != "ready" {
        return groups;
    }
    let mut folder = BTreeMap::<&str, HashSet<&str>>::new();
    for g in list["groups"].as_array().into_iter().flatten() {
        if let (Some(title), Some(id)) = (g["title"].as_str(), g["id"].as_str()) {
            if id.strip_prefix('-').is_some_and(numeric_id) {
                folder.entry(title).or_default().insert(id);
            }
        }
    }
    for card in data["contacts"].as_array().into_iter().flatten() {
        let Some(id) = card["tgId"].as_str().filter(|id| selected.contains(*id)) else {
            continue;
        };
        let key = format!("tg:{id}");
        if !data["reviews"][&key]["archived"].is_null() || data["deleted"].get(&key).is_some() {
            continue;
        }
        for title in card["conferences"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
        {
            if title.trim().is_empty() {
                continue;
            }
            let Some(found) = folder.get(title) else {
                continue;
            };
            let known: Vec<_> = card["chatRefs"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|r| r["title"] == title)
                .collect();
            // The one-off title fallback is confined to the same complete
            // folder as lookupChat. A saved ID never falls back to a name.
            if known.is_empty() && found.len() == 1 && list["limited"] == false {
                groups
                    .entry(found.iter().next().unwrap().to_string())
                    .or_default()
                    .insert(id.to_owned());
            }
            for candidate in known {
                if let Some(chat) = candidate["id"].as_str().filter(|s| found.contains(*s)) {
                    groups.entry(chat.into()).or_default().insert(id.to_owned());
                }
            }
        }
    }
    groups
}

pub async fn prepare(
    app: AppHandle,
    run_id: String,
    subset: Option<HashSet<String>>,
    progress: Option<tauri::ipc::Channel<[usize; 2]>>,
) -> Reply<Summary> {
    let generation = app
        .state::<WebAccess>()
        .0
        .lock()
        .map_err(|_| RETRY)?
        .generation;
    tauri::async_runtime::spawn_blocking(move || {
        let live = || -> Reply<()> {
            drop(app.state::<Session>().guard()?);
            app.state::<WebAccess>()
                .0
                .lock()
                .map_err(|_| RETRY)?
                .current(generation)
        };
        live()?;
        let doc = crate::vault::load()?;
        let data = &doc["data"];
        if subset.is_some() && doc.get("pass").is_some() {
            return Err(crate::LOCKED.into());
        }
        let scope = Scope::committed(data)
            .filter(|s| s.run_id == run_id)
            .ok_or(CANCELLED)?;
        let selected: HashSet<_> = scope
            .queued
            .into_keys()
            .filter(|id| subset.as_ref().is_none_or(|ids| ids.contains(id)))
            .collect();
        let mut summary = Summary::default();
        if selected.is_empty() {
            return Ok(summary);
        }
        let started = Instant::now();
        live()?;
        // A missing folder must not turn a successful QR login into a
        // failure. Cancellation, explicit Telegram limits and lock still win.
        #[cfg(contact_debug)]
        let timer = crate::timings::watch(crate::timings::Stage::Groups);
        let fresh = run(&app, None, true);
        #[cfg(contact_debug)]
        drop(timer);
        live()?;
        let folder = match fresh {
            Ok(v) => v,
            Err(e) if e == RETRY => return Ok(summary),
            Err(e) => return Err(e),
        };
        if folder["state"] == "login" {
            return Err(super::REOPEN.into());
        }
        summary.folder_ms = elapsed(started);
        summary.limited_folder = u32::from(folder["limited"] == true);
        let mut requests = candidates(&selected, data, &folder);
        if requests.is_empty() {
            return Ok(summary);
        }
        // Only queue positions go back to the trusted desktop. Diagnostic
        // samples never receive positions or Telegram identifiers.
        let retry: Vec<(usize, String)> = if subset.is_none() {
            data["profileRun"]["items"]
                .as_array()
                .into_iter()
                .flatten()
                .enumerate()
                .filter(|(_, r)| r["retry"] == true && r["state"] == "queued")
                .filter_map(|(i, r)| Some((i, r["tgId"].as_str()?.to_owned())))
                .filter(|(_, id)| selected.contains(id))
                .collect()
        } else {
            Vec::new()
        };
        drop(doc);
        let started = Instant::now();
        let mut missing = selected;
        let mut expected = HashSet::new();
        let max = requests.len().min(12);
        while !missing.is_empty() && (summary.source_lists as usize) < max {
            live()?;
            let Some((id, n)) = requests
                .iter()
                .map(|(key, ids)| (key.clone(), ids.intersection(&missing).count()))
                .max_by_key(|(_, n)| *n)
            else {
                break;
            };
            if n == 0 {
                break;
            }
            let targets = requests.remove(&id).ok_or(CANCELLED)?;
            expected.extend(targets.iter().cloned());
            summary.source_lists += 1;
            if let Some(ref progress) = progress {
                let _ = progress.send([summary.source_lists as usize, max]);
            }
            #[cfg(contact_debug)]
            let _timer = crate::timings::watch(crate::timings::Stage::Members);
            let result = run(&app, Some(&id), true);
            live()?;
            let roster = match result {
                Ok(v) => v,
                Err(e) if e == RETRY => {
                    summary.limited_members += 1;
                    continue;
                }
                Err(e) => return Err(e),
            };
            summary.limited_members += u32::from(roster["limited"] == true);
            let before = summary.source_matches;
            for peer in roster["ids"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
            {
                if targets.contains(peer) && missing.remove(peer) {
                    summary.source_matches += 1
                }
            }
            if before == 0 && summary.source_matches > 0 {
                let state = app.state::<WebAccess>();
                let mut access = state.0.lock().map_err(|_| RETRY)?;
                access.current(generation)?;
                access.readers.remember_group(&run_id, &id);
            }
        }
        summary.restored = retry
            .into_iter()
            .filter_map(|(pos, id)| (!missing.contains(&id)).then_some(pos))
            .collect();
        summary.members_ms = elapsed(started);
        summary.source_candidates = expected.len() as u32;
        Ok(summary)
    })
    .await
    .map_err(|_| RETRY)?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn only_unique_saved_chats_and_eligible_people() {
        let mut data = json!({"contacts":[
            {"tgId":"1","conferences":["D","Same"]},{"tgId":"2","conferences":["D"]},
            {"tgId":"3","conferences":["D"]},{"tgId":"4","conferences":["D"]},
            {"tgId":"5","conferences":["Same"],"chatRefs":[{"id":"-20","title":"Same"}]}],
            "reviews":{"tg:2":{"archived":"manual"}},"deleted":{"tg:3":"deleted"}});
        let selected = HashSet::from(["1".into(), "2".into(), "3".into(), "5".into()]);
        let mut list = json!({"state":"ready","limited":false,"groups":[
            {"id":"-10","title":"D"},{"id":"-20","title":"Same"},{"id":"-30","title":"Same"}]});
        let result = candidates(&selected, &data, &list);
        assert_eq!(result.len(), 2);
        assert_eq!(result["-10"], HashSet::from(["1".into()]));
        assert_eq!(result["-20"], HashSet::from(["5".into()]));
        list["limited"] = json!(true);
        assert_eq!(candidates(&selected, &data, &list).len(), 1);
        list["limited"] = json!(false);
        data["contacts"][0]["chatRefs"] = json!([{"id":"-44","title":"D"}]);
        assert!(!candidates(&selected, &data, &list).contains_key("-10"));
        list["state"] = json!("login");
        assert!(candidates(&selected, &data, &list).is_empty());
    }
}
