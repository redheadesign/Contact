//! The Telegram application identity belongs to this machine. Only the
//! `data` subtree of the vault may be returned to the webview or replaced by it.
use crate::{telegram, vault, Reply, Session};
use serde_json::{json, Value};
use tauri::State;
use zeroize::{Zeroize, Zeroizing};

const ROOT: &str = "telegramApp";
const NOT_CONFIGURED: &str = "Сначала настройте подключение к Telegram.";

fn validate(api_id: i32, hash: &str) -> Reply<(i32, &str)> {
    if api_id <= 0 {
        return Err("API ID должен быть положительным числом.".into());
    }
    let hash = hash.trim();
    if hash.len() != 32 || !hash.bytes().all(|c| c.is_ascii_hexdigit()) {
        return Err("Проверьте API Hash. В нём должно быть 32 шестнадцатеричных символа.".into());
    }
    Ok((api_id, hash))
}

pub fn credentials(value: &Value) -> Reply<(i32, &str)> {
    let id = value["apiId"]
        .as_i64()
        .and_then(|v| i32::try_from(v).ok())
        .ok_or(NOT_CONFIGURED)?;
    validate(id, value["apiHash"].as_str().ok_or(NOT_CONFIGURED)?)
}

pub fn configured(doc: &Value) -> bool {
    credentials(&doc[ROOT]).is_ok()
}

// Only called with the session unlocked. Never accept start credentials over IPC.
pub fn start_args(mut doc: Value) -> Reply<Value> {
    if !configured(&doc) {
        return Err(NOT_CONFIGURED.into());
    }
    Ok(doc[ROOT].take())
}

fn wipe(mut value: Value) {
    if let Some(Value::String(hash)) = value.get_mut("apiHash") {
        hash.zeroize();
    }
}

pub fn strip_legacy(data: &mut Value) {
    if let Some(value) = data.as_object_mut().and_then(|d| d.remove("api")) {
        wipe(value);
    }
}

// Call only after verifying the vault password. An old UI snapshot cannot
// overwrite a valid native setting. Discard invalid legacy input without
// locking the user out of their address book.
pub fn migrate(doc: &mut Value) -> bool {
    let Some(legacy) = doc
        .get_mut("data")
        .and_then(Value::as_object_mut)
        .and_then(|data| data.remove("api"))
    else {
        return false;
    };
    if !configured(doc) {
        if let Ok((id, hash)) = credentials(&legacy) {
            doc[ROOT] = json!({"apiId": id, "apiHash": hash});
        }
    }
    wipe(legacy);
    true
}

fn configure(doc: &mut Value, api_id: i32, api_hash: &str) -> Reply<()> {
    if configured(doc) {
        return Err("Сначала сбросьте текущие параметры Telegram.".into());
    }
    let (id, hash) = validate(api_id, api_hash)?;
    if doc["data"].is_null() {
        doc["data"] = json!({"contacts": [], "deleted": {}});
    }
    strip_legacy(&mut doc["data"]);
    doc[ROOT] = json!({"apiId": id, "apiHash": hash});
    Ok(())
}

fn forget(doc: &mut Value) {
    if let Some(value) = doc.as_object_mut().and_then(|o| o.remove(ROOT)) {
        wipe(value);
    }
    if let Some(data) = doc.get_mut("data") {
        strip_legacy(data);
    }
}

#[tauri::command]
pub async fn telegram_configure(
    api_id: i32,
    api_hash: String,
    session: State<'_, Session>,
) -> Reply<()> {
    let hash = Zeroizing::new(api_hash);
    let _settings = session.telegram_settings.lock().await;
    let _guard = session.guard()?;
    let mut doc = vault::load()?;
    configure(&mut doc, api_id, &hash)?;
    let result = vault::save(&doc);
    forget(&mut doc);
    result
}

#[tauri::command]
pub async fn telegram_forget(session: State<'_, Session>) -> Reply<()> {
    // Keep a concurrent start from loading stale credentials during the reset.
    // Do not hold the global vault mutex while waiting for the TDLib worker.
    let _settings = session.telegram_settings.lock().await;
    drop(session.guard()?);
    telegram::prepare_forget().await?;
    let _guard = session.guard()?;
    let mut doc = vault::load()?;
    // This resets local app parameters only. Use logOut for a live session,
    // or Telegram > Devices to revoke a session that can't be opened here.
    forget(&mut doc);
    vault::save(&doc)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample(id: i32) -> Value {
        json!({"apiId":id, "apiHash":"a".repeat(32)})
    }

    #[test]
    fn migration_is_idempotent_and_private() {
        let mut doc = json!({"pass":"unchanged", "data":{"contacts":[1],"api":sample(11)}});
        assert!(migrate(&mut doc));
        assert!(!migrate(&mut doc));
        assert_eq!(doc["data"], json!({"contacts":[1]}));
        assert_eq!(doc["pass"], "unchanged");
        assert_eq!(start_args(doc.clone()).unwrap(), sample(11));
        doc["data"]["api"] = sample(22);
        assert!(migrate(&mut doc));
        assert_eq!(start_args(doc).unwrap(), sample(11));
    }

    #[test]
    fn invalid_legacy_values_do_not_prevent_configuration() {
        for bad in [
            Value::Null,
            json!({"apiId":1,"apiHash":"invalid"}),
            sample(-1),
            json!({"apiId":2147483648_i64,"apiHash":"f".repeat(32)}),
        ] {
            let mut doc = json!({"data":{"contacts":[],"api":bad}});
            assert!(migrate(&mut doc));
            assert_eq!(doc["data"], json!({"contacts":[]}));
            assert!(start_args(doc.clone()).is_err());
            configure(&mut doc, 15, &"f".repeat(32)).unwrap();
            assert!(configured(&doc));
        }
    }

    #[test]
    fn configure_before_first_qr_requires_explicit_reset_to_change() {
        let mut doc = json!({});
        let hash = "a".repeat(32);
        assert!(configure(&mut doc, 0, &hash).is_err());
        assert!(configure(&mut doc, 1, &"z".repeat(32)).is_err());
        assert_eq!(doc, json!({}));
        configure(&mut doc, 1, &format!(" {hash} ")).unwrap();
        assert_eq!(doc["data"], json!({"contacts":[], "deleted":{}}));
        assert!(configure(&mut doc, 2, &hash).is_err());
        assert_eq!(start_args(doc.clone()).unwrap(), sample(1));
        forget(&mut doc);
        let mut stale_data = json!({"api":sample(3), "contacts":[42],"deleted":{}});
        strip_legacy(&mut stale_data);
        doc["data"] = stale_data;
        assert!(!migrate(&mut doc));
        assert!(!configured(&doc));
        assert!(start_args(doc.clone()).is_err());
        configure(&mut doc, 2, &hash).unwrap();
        assert_eq!(doc["data"]["contacts"], json!([42]));
        assert_eq!(start_args(doc).unwrap(), sample(2));
    }
}
