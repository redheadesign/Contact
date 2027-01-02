#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod assistant;
#[cfg(contact_debug)]
mod debug;
mod links;
mod mcp;
mod telegram;
mod tg_app;
#[cfg(contact_debug)]
mod timings;
mod tray;
#[cfg(any(target_os = "macos", test))]
mod update_macos;
#[cfg(windows)]
mod update_windows;
mod updates;
mod vault;
mod web_login;
mod web_members;
use vault::tg_key;

use argon2::{
    password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Argon2,
};
use rand::rngs::OsRng;
use serde_json::{json, Value};
use std::{
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::{Manager, State};
use tempfile::NamedTempFile;
use zeroize::Zeroizing;

const APP_ID: &str = "app.contact.local";
const LOCKED: &str = "Картотека заблокирована";
type Reply<T> = Result<T, String>;
struct Session {
    dir: PathBuf,
    open: Mutex<bool>,
    telegram_settings: tauri::async_runtime::Mutex<()>,
}
impl Session {
    fn guard(&self) -> Reply<std::sync::MutexGuard<'_, bool>> {
        let guard = self.open.lock().map_err(|_| LOCKED.to_owned())?;
        if *guard {
            Ok(guard)
        } else {
            Err(LOCKED.into())
        }
    }
}

fn verify(doc: &Value, password: &str) -> Reply<()> {
    if let Some(hash) = doc.get("pass") {
        let saved = PasswordHash::new(hash.as_str().ok_or(LOCKED)?).map_err(|_| LOCKED)?;
        Argon2::default()
            .verify_password(password.as_bytes(), &saved)
            .map_err(|_| "Неверный пароль".to_string())?;
    }
    Ok(())
}

// Older clients marked a local pass as a completed Codex review. Keep this
// marker outside the replaceable data subtree and the portable file format.
const ANALYSIS_EPOCH: u64 = 1;

fn migrate_analysis(doc: &mut Value) -> bool {
    if doc["analysisEpoch"].as_u64().unwrap_or(0) >= ANALYSIS_EPOCH {
        return false;
    }
    let Some(data) = doc.get_mut("data").and_then(Value::as_object_mut) else {
        // A fresh install has no vault. Don't create a key until the first save.
        return false;
    };
    if let Some(run) = data.remove("analysis") {
        // Keep only the written preference, never a queue or permission to send it.
        let text = run["instruction"].as_str().unwrap_or("").trim();
        if !text.is_empty() {
            let instruction = text.chars().take(400).collect::<String>();
            let effort = match run["effort"].as_str() {
                Some(level @ ("low" | "medium" | "high" | "xhigh")) => level,
                _ => "auto",
            };
            data.insert(
                "analysisDraft".into(),
                json!({"instruction": instruction, "effort": effort}),
            );
        }
    }
    if let Some(reviews) = data.get_mut("reviews").and_then(Value::as_object_mut) {
        for review in reviews.values_mut().filter_map(Value::as_object_mut) {
            review.remove("analyzedAt");
            review.remove("codexRevision");
        }
    }
    doc["analysisEpoch"] = json!(ANALYSIS_EPOCH);
    true
}

fn unlock_vault(
    mut doc: Value,
    password: &str,
    save: impl FnOnce(&Value) -> Reply<()>,
) -> Reply<Option<Value>> {
    if doc.get("pass").is_some() && password.is_empty() {
        return Ok(None);
    }
    verify(&doc, password)?;
    if !doc.as_object().is_some_and(|o| o.is_empty()) && !doc["data"]["contacts"].is_array() {
        return Err("Неизвестный формат картотеки.".into());
    }
    let telegram_changed = tg_app::migrate(&mut doc);
    let analysis_changed = migrate_analysis(&mut doc);
    if telegram_changed || analysis_changed {
        save(&doc)?;
    }
    Ok(Some(doc))
}

#[tauri::command]
async fn store_open(session: State<'_, Session>, password: String) -> Reply<Value> {
    #[cfg(contact_debug)]
    let _timer = crate::timings::watch(crate::timings::Stage::OpenVault);
    let password = Zeroizing::new(password);
    let mut unlocked = session.open.lock().map_err(|_| LOCKED)?;
    let Some(mut doc) = unlock_vault(vault::load()?, &password, vault::save)? else {
        return Ok(json!({"locked":true}));
    };
    let protected = doc.get("pass").is_some();
    let telegram_configured = tg_app::configured(&doc);
    *unlocked = true;
    Ok(json!({
        "locked":false, "protected":protected, "updates":updates::info(&doc),
        "telegramConfigured":telegram_configured, "telegramManaged":false,
        "data":doc["data"].take(),
        "executable":std::env::current_exe().ok().and_then(|p|p.to_str().map(str::to_owned))
    }))
}

fn replace_data(doc: &mut Value, data: Value) {
    // The first save on a new install may already contain new Codex results.
    if doc["analysisEpoch"].is_null() {
        doc["analysisEpoch"] = json!(ANALYSIS_EPOCH);
    }
    doc["data"] = data;
}

#[tauri::command]
async fn store_save(
    app: tauri::AppHandle,
    session: State<'_, Session>,
    data: Value,
    backup: bool,
) -> Reply<()> {
    #[cfg(contact_debug)]
    let _timer = crate::timings::watch(crate::timings::Stage::SaveVault);
    let _guard = session.guard()?;
    let mut data = data;
    tg_app::strip_legacy(&mut data);
    if !data["contacts"].is_array() || !data["deleted"].is_object() {
        return Err("Ошибка формата данных".into());
    }
    let mut doc = vault::load()?;
    if backup {
        vault::backup()?;
    }
    replace_data(&mut doc, data);
    vault::save(&doc).inspect_err(|_| {
        #[cfg(contact_debug)]
        crate::timings::sample(crate::timings::Stage::VaultFailure, 1);
    })?;
    web_members::profiles_saved(&app, &doc["data"]);
    Ok(())
}

#[tauri::command]
async fn store_password(session: State<'_, Session>, old: String, new: String) -> Reply<()> {
    let old = Zeroizing::new(old);
    let new = Zeroizing::new(new);
    let _guard = session.guard()?;
    let mut doc = vault::load()?;
    verify(&doc, &old)?;
    if doc["data"].is_null() {
        doc["data"] = json!({"contacts":[],"deleted":{}});
    }
    if new.is_empty() {
        if let Some(obj) = doc.as_object_mut() {
            obj.remove("pass");
        }
    } else {
        if new.trim().chars().count() < 8 {
            return Err("Минимум 8 символов.".into());
        }
        let salt = SaltString::generate(&mut OsRng);
        doc["pass"] = json!(Argon2::default()
            .hash_password(new.as_bytes(), &salt)
            .map_err(|_| "Не удалось сохранить пароль")?
            .to_string());
    }
    vault::save(&doc)
}
#[tauri::command]
async fn store_lock(app: tauri::AppHandle, session: State<'_, Session>) -> Reply<()> {
    let mut guard = session.guard()?;
    if !vault::load()?["pass"].is_string() {
        return Err("Сначала задайте пароль.".into());
    }
    *guard = false;
    app.state::<assistant::Assistant>().cancel();
    drop(guard);
    if !web_login::dismiss(&app) {
        app.exit(0);
    }
    Ok(())
}

fn file_error(_: std::io::Error) -> String {
    "Не удалось прочитать или записать файл. Проверьте права доступа и свободное место.".into()
}
fn write_atomic(path: &Path, bytes: &[u8], replace: bool) -> Reply<()> {
    let mut temp =
        NamedTempFile::new_in(path.parent().ok_or("Недоступная папка")?).map_err(file_error)?;
    temp.write_all(bytes).map_err(file_error)?;
    temp.as_file().sync_all().map_err(file_error)?;
    if replace {
        temp.persist(path)
    } else {
        temp.persist_noclobber(path)
    }
    .map_err(|e| file_error(e.error))?;
    Ok(())
}
#[tauri::command]
async fn transfer(session: State<'_, Session>, password: String, import: bool) -> Reply<Value> {
    let password = Zeroizing::new(password);
    drop(session.guard()?);
    let chooser = rfd::AsyncFileDialog::new().add_filter("Contact", &["contact"]);
    if import {
        let Some(file) = chooser.pick_file().await else {
            return Ok(Value::Null);
        };
        let path = file.path().to_owned();
        drop(session.guard()?);
        tauri::async_runtime::spawn_blocking(move || {
            let max = 128 * 1024 * 1024 + 52;
            let f = std::fs::File::open(path).map_err(file_error)?;
            let mut buffer = Vec::new();
            f.take(max + 1)
                .read_to_end(&mut buffer)
                .map_err(file_error)?;
            if buffer.len() as u64 > max {
                return Err("Файл слишком большой.".into());
            }
            vault::unpack(&buffer, &password)
        })
        .await
        .map_err(|_| "Ошибка чтения файла.")?
    } else {
        let Some(file) = chooser.set_file_name("Contact.contact").save_file().await else {
            return Ok(Value::Null);
        };
        let path = file.path().to_owned();
        if path
            .extension()
            .and_then(|v| v.to_str())
            .is_none_or(|s| !s.eq_ignore_ascii_case("contact"))
        {
            return Err("Сохраните файл с расширением .contact".into());
        }
        let doc = {
            let _guard = session.guard()?;
            vault::load()?
        };
        let list = active_contacts(&doc["data"])?
            .map(portable_card)
            .collect::<Vec<_>>();
        drop(doc);
        tauri::async_runtime::spawn_blocking(move || {
            let data = vault::pack(&json!({"version":1,"contacts":list}), &password)?;
            write_atomic(&path, &data, true)?;
            Ok(json!(true))
        })
        .await
        .map_err(|_| "Ошибка создания копии.")?
    }
}

#[tauri::command]
async fn choose_folder(session: State<'_, Session>) -> Reply<Option<PathBuf>> {
    drop(session.guard()?);
    Ok(rfd::AsyncFileDialog::new()
        .set_title("Папка для JSON на этом компьютере")
        .pick_folder()
        .await
        .map(|p| p.path().to_owned()))
}
#[tauri::command]
async fn queue_poll(session: State<'_, Session>) -> Reply<Option<Value>> {
    let _guard = session.guard()?;
    let request = mcp::poll(&session.dir)?;
    if let Some(id) = request.as_ref().and_then(|r| r["id"].as_str()) {
        if vault::load()?["data"]["mcp"] != true {
            mcp::finish(&session.dir, id, "cancelled")?;
            return Ok(None);
        }
    }
    Ok(request)
}
#[tauri::command]
async fn queue_cancel(session: State<'_, Session>, id: String) -> Reply<()> {
    mcp::finish(&session.dir, &id, "cancelled")
}

#[tauri::command]
async fn approve_analysis(app: tauri::AppHandle, id: String, report: Value) -> Reply<()> {
    // Keep approval serialized with locking and changes to MCP permissions.
    // The local handoff is bounded and runs off the event loop.
    tauri::async_runtime::spawn_blocking(move || {
        let session = app.state::<Session>();
        let _guard = session.guard()?;
        let doc = vault::load()?;
        tauri::async_runtime::block_on(mcp::approve(&session.dir, &id, &doc["data"], &report))
    })
    .await
    .map_err(|_| "Не удалось передать сводку.")?
}

// The v1 transfer format is shared with older clients. Keep the queue, proof,
// source previews, private chat identifiers and local photos on this device.
fn portable_card(c: &Value) -> Value {
    let mut row = json!({});
    for key in [
        "id",
        "tgId",
        "name",
        "telegram",
        "role",
        "company",
        "bio",
        "channel",
        "channelSource",
        "conferences",
        "updatedAt",
        "manual",
        "source",
        "exportable",
    ] {
        row[key] = c[key].clone();
    }
    row
}

#[test]
fn transfer_excludes_local_proof_and_previews() {
    let c = json!({"id":"1","name":"Demo","proof":true,"channelPosts":[1],"chatRefs":[1],"intro":"secret",
        "statusIcon":"local","statusDocId":"44","statusPackTitle":"Test","statusFinding":{"v":1},
        "telegramContact":true,"extendedEvidence":true,"chatArt":[1]});
    let row = portable_card(&c);
    assert_eq!(row["name"], "Demo");
    assert_eq!(row.as_object().unwrap().len(), 14);
    assert!([
        "proof",
        "channelPosts",
        "chatRefs",
        "chatArt",
        "intro",
        "statusIcon",
        "statusDocId",
        "statusPackTitle",
        "statusFinding",
        "telegramContact",
        "extendedEvidence"
    ]
    .iter()
    .all(|key| row.get(*key).is_none()));
}

fn nullable(value: &Value) -> Value {
    if let Some(text) = value.as_str().filter(|s| !s.trim().is_empty()) {
        json!(text)
    } else {
        Value::Null
    }
}
// Archive metadata is local. Both MCP and portable exports see the active list.
fn active_contacts(data: &Value) -> Reply<impl Iterator<Item = &Value>> {
    let rows = data["contacts"].as_array().ok_or("Нет картотеки.")?;
    Ok(rows.iter().filter(|row| {
        let key = match row["tgId"].as_str().filter(|s| !s.is_empty()) {
            Some(id) => format!("tg:{id}"),
            None => row["id"].as_str().unwrap_or_default().to_owned(),
        };
        data["reviews"][&key]["archived"].is_null() && data["deleted"].get(&key).is_none()
    }))
}

// Project only the allowed fields from the authenticated local vault. The assistant
// cannot supply record data or choose the destination of an export.
fn project(data: &Value, ids: &[String]) -> Reply<Value> {
    let mut available = active_contacts(data)?
        .filter(|c| c["exportable"] == true)
        .filter_map(|c| Some((c["id"].as_str()?, c)))
        .collect::<std::collections::HashMap<_, _>>();
    let mut records = Vec::new();
    for id in ids {
        let c = available
            .remove(id.as_str())
            .ok_or("Подборка изменилась. Повторите поиск.")?;
        let mut row = json!({});
        for k in [
            "id",
            "name",
            "telegram",
            "role",
            "company",
            "bio",
            "channel",
            "updatedAt",
        ] {
            row[k] = nullable(&c[k]);
        }
        row["conferences"] = c["conferences"].clone();
        row["completeness"] = json!(["name", "role", "company", "bio", "channel"]
            .iter()
            .filter(|k| !row[**k].is_null())
            .count());
        records.push(row)
    }
    Ok(json!({"version":1,"contacts":records}))
}

fn export_bytes(rows: &Value) -> Reply<Vec<u8>> {
    serde_json::to_vec_pretty(rows).map_err(|_| "Не удалось сформировать JSON.".into())
}
#[tauri::command]
async fn export_json(
    session: State<'_, Session>,
    ids: Vec<String>,
    request: Option<String>,
) -> Reply<String> {
    #[cfg(contact_debug)]
    let _timer = crate::timings::watch(crate::timings::Stage::Export);
    let _guard = session.guard()?;
    let result = (|| {
        let doc = vault::load()?;
        let data = &doc["data"];
        if request.is_some() && data["mcp"] != true {
            return Err("MCP выключен.".into());
        }
        let folder = PathBuf::from(
            data["exportDir"]
                .as_str()
                .ok_or("Выберите папку для выгрузок.")?,
        );
        if !folder.is_absolute() || !folder.is_dir() {
            return Err("Папка недоступна.".into());
        }
        let file = format!(
            "Contact-{}-{:08x}.json",
            chrono::Local::now().format("%Y%m%d-%H%M%S"),
            rand::random::<u32>()
        );
        let rows = project(data, &ids)?;
        let bytes = export_bytes(&rows)?;
        if request
            .as_ref()
            .is_some_and(|id| !mcp::active(&session.dir, id))
        {
            return Err("Время запроса истекло.".into());
        }
        write_atomic(&folder.join(&file), &bytes, false)?;
        Ok(file)
    })();
    if let Some(id) = request {
        let _ = mcp::finish(
            &session.dir,
            &id,
            if result.is_ok() { "done" } else { "error" },
        );
    }
    result
}

fn main() {
    let Some(dir) = dirs::data_local_dir().map(|d| d.join(APP_ID)) else {
        return;
    };
    if std::env::args_os().nth(1).is_some_and(|v| v == "--mcp") {
        mcp::run(dir);
        return;
    }
    let context = tauri::generate_context!();
    if std::env::args_os().nth(1).is_some_and(|v| v == "--debug") {
        #[cfg(contact_debug)]
        debug::run(context, dir, std::env::args().skip(2).collect());
        return;
    }
    let commands: fn(tauri::ipc::Invoke<tauri::Wry>) -> bool = tauri::generate_handler![
        updates::update_automatic,
        updates::update_check,
        updates::update_install,
        updates::update_idle,
        store_open,
        store_save,
        store_password,
        store_lock,
        transfer,
        choose_folder,
        links::link,
        queue_poll,
        queue_cancel,
        approve_analysis,
        assistant::codex_ask,
        assistant::lookup::codex_lookup,
        assistant::lookup::open_professional_source,
        assistant::codex_analyze,
        assistant::statuses::codex_statuses,
        assistant::codex_cancel,
        assistant::codex_status,
        assistant::codex_models,
        export_json,
        tg_app::telegram_configure,
        tg_app::telegram_forget,
        web_login::telegram_web,
        web_login::telegram_web_background,
        web_login::telegram_web_hide,
        web_members::telegram_web_status,
        web_members::telegram_web_prepare,
        web_members::telegram_web_capacity,
        web_members::telegram_web_pool,
        web_members::telegram_web_profile,
        web_login::telegram_web_person,
        web_login::telegram_web_group,
        web_members::telegram_web_groups,
        web_members::directory::telegram_web_directory,
        web_members::telegram_web_members,
        web_members::telegram_web_cancel,
        telegram::telegram
    ];
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            tray::show(app)
        }))
        .setup(move |app| {
            updates::cleanup();
            #[cfg(contact_debug)]
            if let Some(window) = app.get_webview_window("main") {
                window.set_title(concat!(
                    "Contact ",
                    env!("CARGO_PKG_VERSION"),
                    " — Нерабочая сборка"
                ))?;
            }
            app.manage(updates::Updater::default());
            app.manage(assistant::Assistant::default());
            app.manage(web_members::WebAccess::default());
            vault::init(dir.clone()).map_err(std::io::Error::other)?;
            #[cfg(contact_debug)]
            timings::begin_session(&dir);
            app.manage(Session {
                dir,
                open: Mutex::new(false),
                telegram_settings: tauri::async_runtime::Mutex::new(()),
            });
            if tray::setup(app.handle()).is_err() {
                eprintln!("Значок Contact недоступен. Закрытие окна завершит приложение.");
            }
            Ok(())
        })
        .invoke_handler(move |invoke| {
            // Never expose application commands to the remote Telegram window.
            if invoke.message.webview_ref().label() != "main" {
                return false;
            }
            #[cfg(contact_debug)]
            if invoke.message.command() == "debug_resume_tick" {
                let resume: fn(tauri::ipc::Invoke<tauri::Wry>) -> bool =
                    tauri::generate_handler![debug::resume::debug_resume_tick];
                return resume(invoke);
            }
            commands(invoke)
        })
        .build(context)
        .expect("Contact could not start")
        .run(tray::handle);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn no_write(_: &Value) -> Reply<()> {
        panic!("unexpected vault rewrite")
    }

    #[test]
    fn analysis_migration_only_resets_review_markers_and_old_run() {
        let mut old = json!({
            "autoUpdate": false,
            "data": {
                "contacts": [], "reviews": {}, "deleted": {"tg:9999":"then"},
                "avatars": {"1":"photo"}, "goal":{"question":"goal"}, "mcp":true,
                "analysis":{"items":[{"id":"1","state":"waiting"}],"instruction":"previous"}
            }
        });
        for i in 1..=3000 {
            old["data"]["contacts"].as_array_mut().unwrap().push(json!({
                "id":i.to_string(), "tgId":i.to_string(), "manual":["company"],
                "proof":{"role":{"value":"CTO"}}, "company":"Demo"
            }));
            let mut review = match i {
                1 => json!({"archived":"personal","archivedAt":"then"}),
                2 => json!({"archived":"empty","archivedAt":"then"}),
                3 => json!({"keep":true}),
                _ => json!({}),
            };
            review["analyzedAt"] = json!("then");
            review["codexRevision"] = json!("previous");
            old["data"]["reviews"][format!("tg:{i}")] = review;
        }
        let mut saved = None;
        let mut doc = unlock_vault(old.clone(), "", |v| {
            saved = Some(v.clone());
            Ok(())
        })
        .unwrap()
        .unwrap();
        assert_eq!(saved.as_ref(), Some(&doc));
        assert_eq!(doc["analysisEpoch"], ANALYSIS_EPOCH);
        assert!(doc["data"].get("analysis").is_none());
        assert_eq!(doc["data"]["contacts"], old["data"]["contacts"]);
        for key in ["deleted", "avatars", "goal", "mcp"] {
            assert_eq!(doc["data"][key], old["data"][key]);
        }
        assert_eq!(doc["autoUpdate"], false);
        let reviews = doc["data"]["reviews"].as_object().unwrap();
        assert_eq!(reviews.len(), 3000);
        for review in reviews.values() {
            assert!(review.get("analyzedAt").is_none());
            assert!(review.get("codexRevision").is_none());
        }
        assert_eq!(
            reviews["tg:1"],
            json!({"archived":"personal","archivedAt":"then"})
        );
        assert_eq!(
            reviews["tg:2"],
            json!({"archived":"empty","archivedAt":"then"})
        );
        assert_eq!(reviews["tg:3"], json!({"keep":true}));
        doc["data"]["analysis"] = json!({"id":"new"});
        doc["data"]["reviews"]["tg:4"] = json!({"analyzedAt":"now","codexRevision":"new"});
        assert_eq!(unlock_vault(doc.clone(), "", no_write).unwrap(), Some(doc));
    }

    #[test]
    fn analysis_migration_keeps_only_a_bounded_local_draft() {
        let text = "ю".repeat(401);
        let mut doc = json!({"data":{"contacts":[],"analysis":{
            "instruction":text, "effort":"high", "cloud":true, "items":[{"state":"waiting"}]
        }}});
        assert!(migrate_analysis(&mut doc));
        assert_eq!(
            doc["data"],
            json!({"contacts":[],"analysisDraft":{"instruction":"ю".repeat(400),"effort":"high"}})
        );
        let mut blank =
            json!({"data":{"contacts":[],"analysis":{"instruction":"  ","effort":"high"}}});
        assert!(migrate_analysis(&mut blank));
        assert_eq!(blank["data"], json!({"contacts":[]}));
        let mut unknown =
            json!({"data":{"contacts":[],"analysis":{"instruction":" text ","effort":"unknown"}}});
        assert!(migrate_analysis(&mut unknown));
        assert_eq!(
            unknown["data"]["analysisDraft"],
            json!({"instruction":"text","effort":"auto"})
        );
    }

    #[test]
    fn analysis_migration_waits_for_unlock_and_persists_both_migrations_together() {
        let salt = SaltString::generate(&mut OsRng);
        let pass = Argon2::default()
            .hash_password(b"fixture", &salt)
            .unwrap()
            .to_string();
        let doc = json!({"pass":pass, "data":{
            "contacts":[], "deleted":{}, "api":{}, "analysis":{"id":"old"}
        }});
        assert!(unlock_vault(doc.clone(), "", no_write).unwrap().is_none());
        assert!(unlock_vault(doc.clone(), "wrong", no_write).is_err());
        assert!(unlock_vault(json!({"data":{"analysis":{}}}), "", no_write).is_err());
        assert!(unlock_vault(doc.clone(), "fixture", |_| Err("write failed".into())).is_err());
        let saved = unlock_vault(doc, "fixture", |v| {
            assert!(v["data"].get("api").is_none());
            assert!(v["data"].get("analysis").is_none());
            assert_eq!(v["analysisEpoch"], ANALYSIS_EPOCH);
            Ok(())
        })
        .unwrap()
        .unwrap();
        assert_eq!(saved["pass"], pass);
    }

    #[test]
    fn analysis_migration_retains_new_reviews_on_first_save_and_after_import() {
        let mut doc = unlock_vault(json!({}), "", no_write).unwrap().unwrap();
        assert_eq!(doc, json!({}));
        let data = json!({"contacts":[{"id":"x"}],"deleted":{},
            "reviews":{"x":{"analyzedAt":"now","codexRevision":"new"}}, "analysis":{"id":"new"}});
        replace_data(&mut doc, data.clone());
        assert_eq!(
            unlock_vault(doc.clone(), "", no_write).unwrap(),
            Some(doc.clone())
        );
        assert!(doc["data"].get("analysisEpoch").is_none());
        let mut imported = data;
        imported["contacts"]
            .as_array_mut()
            .unwrap()
            .push(json!({"id":"y"}));
        replace_data(&mut doc, imported);
        assert_eq!(
            unlock_vault(doc.clone(), "", no_write).unwrap(),
            Some(doc.clone())
        );
        doc["analysisEpoch"] = json!(ANALYSIS_EPOCH + 1);
        replace_data(&mut doc, json!({"contacts":[], "deleted":{}}));
        assert_eq!(doc["analysisEpoch"], ANALYSIS_EPOCH + 1);
        assert_eq!(unlock_vault(doc.clone(), "", no_write).unwrap(), Some(doc));
    }

    #[test]
    fn projection() {
        let input = json!({"name":"Alex","tgId":"hidden","company":"Forma","role":"CTO","source":"hidden","id":"1","exportable":true,"bio":"test","channel":"","conferences":["A"]});
        let out = project(&json!({"contacts":[input]}), &["1".into()]).unwrap();
        assert_eq!(out["contacts"][0]["completeness"], 4);
        assert!(!out.to_string().contains("hidden"));
        assert_eq!(out["contacts"][0]["channel"], Value::Null);
        assert!(project(
            &json!({"contacts":[{"id":"1","exportable":false}]}),
            &["1".into()]
        )
        .is_err());
    }

    #[test]
    fn archived_contacts_stay_private_and_export_follows_directory_order() {
        let data = json!({"contacts":[
            {"id":"a","tgId":"1","exportable":true},{"id":"b","exportable":true},
            {"id":"c","exportable":true},{"id":"d","exportable":true},
            {"id":"e","tgId":"3","exportable":true},{"id":"f","exportable":true}
        ],"deleted":{"tg:3":"removed","f":"removed"},"reviews":{"tg:1":{"archived":"personal"},"b":{"archived":"empty"},"c":{"keep":true}}});
        assert_eq!(active_contacts(&data).unwrap().count(), 2);
        for id in ["a", "b", "e", "f"] {
            assert!(project(&data, &[id.into()]).is_err());
        }
        let result = project(&data, &["d".into(), "c".into()]).unwrap();
        assert_eq!(result["contacts"][0]["id"], "d");
        assert!(project(&data, &["c".into(), "c".into()]).is_err());
    }
}
