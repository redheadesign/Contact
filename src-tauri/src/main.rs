#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod assistant;
mod mcp;
mod telegram;
mod tg_app;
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

#[tauri::command]
async fn store_open(session: State<'_, Session>, password: String) -> Reply<Value> {
    let password = Zeroizing::new(password);
    let mut unlocked = session.open.lock().map_err(|_| LOCKED)?;
    let mut doc = vault::load()?;
    if doc.get("pass").is_some() && password.is_empty() {
        return Ok(json!({"locked":true}));
    }
    verify(&doc, &password)?;
    let protected = doc.get("pass").is_some();
    if !doc.as_object().is_some_and(|o| o.is_empty()) && !doc["data"]["contacts"].is_array() {
        return Err("Неизвестный формат картотеки.".into());
    }
    if tg_app::migrate(&mut doc) {
        vault::save(&doc)?;
    }
    let telegram_configured = tg_app::configured(&doc);
    *unlocked = true;
    Ok(json!({
        "locked":false, "protected":protected, "updates":updates::info(&doc),
        "telegramConfigured":telegram_configured, "telegramManaged":false,
        "data":doc["data"].take(),
        "executable":std::env::current_exe().ok().and_then(|p|p.to_str().map(str::to_owned))
    }))
}

#[tauri::command]
async fn store_save(session: State<'_, Session>, data: Value, backup: bool) -> Reply<()> {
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
    doc["data"] = data;
    vault::save(&doc)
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
// The webview never supplies a URL or command to the OS. The only variable
// components of a message link are the two bounded MTProto identifiers.
fn message_url(value: &str) -> Option<String> {
    let (channel, post) = value.split_once(':')?;
    let valid = |s: &str, max: u64| {
        s.len() <= 16
            && !s.starts_with('0')
            && s.bytes().all(|c| c.is_ascii_digit())
            && s.parse::<u64>().is_ok_and(|n| n > 0 && n <= max)
    };
    if !valid(channel, (1 << 52) - 1) || !valid(post, i32::MAX as u64) {
        return None;
    }
    Some(format!("tg://privatepost?channel={channel}&post={post}"))
}

#[test]
fn desktop_links_accept_only_positive_numeric_identifiers() {
    assert_eq!(
        message_url("1234567890:42").as_deref(),
        Some("tg://privatepost?channel=1234567890&post=42")
    );
    for bad in [
        "0:2",
        "-1001:2",
        "1:0",
        "1:+4",
        "1:1:2",
        "1:2&x=3",
        "1:2147483648",
        "file:///x",
    ] {
        assert_eq!(message_url(bad), None);
    }
}

#[tauri::command]
async fn link(target: String) -> Reply<()> {
    let url = if let Some(value) = target.strip_prefix("post:") {
        message_url(value).ok_or("Недопустимая ссылка на сообщение.")?
    } else if target == "api" {
        "https://my.telegram.org/apps".to_owned()
    } else if target == "telegram-web" {
        web_login::ADDRESS.to_owned()
    } else if target == "terms" {
        "https://telegram.org/tos/content-licensing".to_owned()
    } else if target.starts_with('@')
        && (4..=33).contains(&target.len())
        && target[1..]
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'_')
    {
        format!("https://t.me/{}", &target[1..])
    } else {
        return Err("Нет публичной ссылки".into());
    };
    tauri_plugin_opener::open_url(url, None::<String>)
        .map_err(|_| "Не удалось открыть ссылку.".into())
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
    let c = json!({"id":"1","name":"Demo","proof":true,"channelPosts":[1],"chatRefs":[1],"intro":"secret"});
    let row = portable_card(&c);
    assert_eq!(row["name"], "Demo");
    assert_eq!(row.as_object().unwrap().len(), 14);
    assert!(["proof", "channelPosts", "chatRefs", "intro"]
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
        data["reviews"][&key]["archived"].is_null()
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
#[tauri::command]
async fn export_json(
    session: State<'_, Session>,
    ids: Vec<String>,
    request: Option<String>,
) -> Reply<String> {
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
        let bytes =
            serde_json::to_vec_pretty(&rows).map_err(|_| "Не удалось сформировать JSON.")?;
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
    let commands: fn(tauri::ipc::Invoke<tauri::Wry>) -> bool = tauri::generate_handler![
        updates::update_automatic,
        updates::update_check,
        updates::update_install,
        store_open,
        store_save,
        store_password,
        store_lock,
        transfer,
        choose_folder,
        link,
        queue_poll,
        queue_cancel,
        approve_analysis,
        assistant::codex_ask,
        assistant::codex_analyze,
        assistant::codex_cancel,
        assistant::codex_status,
        export_json,
        tg_app::telegram_configure,
        tg_app::telegram_forget,
        web_login::telegram_web,
        web_login::telegram_web_person,
        web_login::telegram_web_group,
        web_members::telegram_web_groups,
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
            app.manage(updates::Updater::default());
            app.manage(assistant::Assistant::default());
            app.manage(web_members::WebAccess::default());
            vault::init(dir.clone()).map_err(std::io::Error::other)?;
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
            commands(invoke)
        })
        .build(tauri::generate_context!())
        .expect("Contact could not start")
        .run(tray::handle);
}

#[cfg(test)]
mod tests {
    use super::*;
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
            {"id":"c","exportable":true},{"id":"d","exportable":true}
        ],"reviews":{"tg:1":{"archived":"personal"},"b":{"archived":"empty"},"c":{"keep":true}}});
        assert_eq!(active_contacts(&data).unwrap().count(), 2);
        for id in ["a", "b"] {
            assert!(project(&data, &[id.into()]).is_err());
        }
        let result = project(&data, &["d".into(), "c".into()]).unwrap();
        assert_eq!(result["contacts"][0]["id"], "d");
        assert!(project(&data, &["c".into(), "c".into()]).is_err());
    }
}
