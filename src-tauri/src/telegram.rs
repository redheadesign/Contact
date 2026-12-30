//! Single owner for TDLib's global JSON receive queue. The webview can only
//! call the operations in dispatch(), never pass arbitrary Telegram requests.
use libloading::Library;
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    ffi::{c_char, CStr},
    path::{Path, PathBuf},
    sync::{mpsc, OnceLock},
    time::{Duration, Instant},
};
use tauri::Manager;
use zeroize::{Zeroize, Zeroizing};

type Reply = Result<Value, String>;
type Create = unsafe extern "C" fn() -> i32;
type SendJson = unsafe extern "C" fn(i32, *const c_char);
type Receive = unsafe extern "C" fn(f64) -> *const c_char;
type Execute = unsafe extern "C" fn(*const c_char) -> *const c_char;
const TIMEOUT: &str = "Нет ответа от Telegram. Проверьте подключение и повторите попытку.";
const INVALID: &str = "Проверьте параметры запроса Telegram.";
const NO_ACCESS: &str = "Профиль недоступен. Найдите участника в доступной группе.";
const SIGN_IN: &str = "Подключите Telegram.";
const NO_LIBRARY: &str = "Библиотека TDLib недоступна. Переустановите Contact.";
const LIMIT: usize = 40;
const PREPARE_FORGET: &str = "prepareForget";

struct Api {
    create: Create,
    send: SendJson,
    receive: Receive,
    // Keep the module loaded for the entire process (TDLib has native threads).
    _lib: Library,
}

impl Api {
    fn load(dir: &Path) -> Result<Self, String> {
        let path = dir.join(if cfg!(windows) {
            "tdjson.dll"
        } else {
            "libtdjson.dylib"
        });
        if !path.is_absolute() || !path.is_file() {
            return Err(NO_LIBRARY.into());
        }
        // Safety: the packaged TDLib is loaded only by absolute path, the ABI
        // matches td_json_client.h and all pointers are bound to _lib.
        unsafe {
            #[cfg(windows)]
            let lib: Library = libloading::os::windows::Library::load_with_flags(
                &path,
                0x100 | 0x800, // Search DLL directory + System32 only.
            )
            .map_err(|_| NO_LIBRARY)?
            .into();
            #[cfg(not(windows))]
            let lib = Library::new(&path).map_err(|_| NO_LIBRARY)?;
            let create = *lib
                .get::<Create>(b"td_create_client_id\0")
                .map_err(|_| NO_LIBRARY)?;
            let send = *lib.get::<SendJson>(b"td_send\0").map_err(|_| NO_LIBRARY)?;
            let receive = *lib
                .get::<Receive>(b"td_receive\0")
                .map_err(|_| NO_LIBRARY)?;
            let execute = *lib
                .get::<Execute>(b"td_execute\0")
                .map_err(|_| NO_LIBRARY)?;
            execute(c"{\"@type\":\"setLogVerbosityLevel\",\"new_verbosity_level\":0}".as_ptr());
            execute(
                c"{\"@type\":\"setLogStream\",\"log_stream\":{\"@type\":\"logStreamEmpty\"}}"
                    .as_ptr(),
            );
            Ok(Self {
                create,
                send,
                receive,
                _lib: lib,
            })
        }
    }

    fn next(&self, timeout: f64) -> Option<Value> {
        // Only this worker calls td_receive. Copy before the next TDLib call.
        unsafe {
            let ptr = (self.receive)(timeout);
            if ptr.is_null() {
                return None;
            }
            serde_json::from_slice(CStr::from_ptr(ptr).to_bytes()).ok()
        }
    }
}

fn string<'a>(v: &'a Value, key: &str) -> &'a str {
    v[key].as_str().unwrap_or_default()
}

fn id(v: &Value) -> Option<i64> {
    v.as_i64()
        .or_else(|| v.as_str()?.parse().ok())
        .filter(|n| *n != 0)
}

fn message_cursor(v: &Value) -> Result<i64, String> {
    match v.as_str() {
        None if v.is_null() => Ok(0),
        Some("") => Ok(0),
        Some(s) if s.bytes().all(|c| c.is_ascii_digit()) => s
            .parse::<i64>()
            .ok()
            .filter(|n| (1..=9_007_199_254_740_991).contains(n))
            .ok_or_else(|| INVALID.into()),
        _ => Err(INVALID.into()),
    }
}

fn username(v: &Value) -> String {
    v["usernames"]["active_usernames"][0]
        .as_str()
        .filter(|s| !s.is_empty() && s.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_'))
        .unwrap_or_default()
        .to_owned()
}

fn error(v: &Value) -> String {
    // TDLib error text can contain sensitive input. Return a fixed message.
    let msg = string(v, "message");
    match v["code"].as_i64() {
        Some(429) => "Telegram ограничил частоту запросов. Повторите позже.",
        _ if msg.contains("PASSWORD_HASH_INVALID") => "Неверный облачный пароль Telegram.",
        _ if msg.contains("API_ID") || msg.contains("API_HASH") => "Проверьте API ID и API Hash.",
        _ if msg.contains("AUTH_TOKEN_EXPIRED") => {
            "Срок действия QR-кода истёк. Подключитесь снова."
        }
        _ if msg.contains("DATABASE") || msg.contains("Wrong encryption key") => {
            "Не удалось открыть хранилище Telegram. Проверьте ключ и доступ к папке."
        }
        _ if msg.contains("USER_NOT")
            || msg.contains("USER_ID")
            || msg.contains("User not found") =>
        {
            NO_ACCESS
        }
        Some(401) => SIGN_IN,
        Some(403) => "Telegram ограничил доступ к этим данным.",
        _ => "Не удалось выполнить запрос Telegram. Проверьте подключение и доступ.",
    }
    .to_owned()
}

#[derive(Default)]
struct State {
    auth: Value,
    online: bool,
    // Only keep the IDs of groups returned to the picker, never messages.
    groups: HashMap<i64, Option<i64>>,
}

impl State {
    fn observe(&mut self, update: &Value) {
        match string(update, "@type") {
            "updateConnectionState" => {
                self.online = update["state"]["@type"] == "connectionStateReady"
            }
            "updateAuthorizationState" => {
                self.auth = update["authorization_state"].clone();
                if self.kind() == "authorizationStateClosed" {
                    self.groups.clear();
                    self.online = false;
                }
            }
            _ => {}
        }
    }
    fn kind(&self) -> &str {
        string(&self.auth, "@type")
    }

    fn allow_forget(&self) -> Result<(), String> {
        if self.kind() == "authorizationStateReady" {
            return Err("Для сброса параметров сначала выйдите из Telegram в Contact.".into());
        }
        Ok(())
    }

    fn status(&self) -> Reply {
        let mut result = json!({"online": self.online});
        result["state"] =
            Value::from(match self.kind() {
                "" | "authorizationStateClosed" => "idle",
                "authorizationStateReady" => "ready",
                "authorizationStateClosing" | "authorizationStateLoggingOut" => "closing",
                "authorizationStateWaitPhoneNumber" | "authorizationStateWaitTdlibParameters" => {
                    "loading"
                }
                "authorizationStateWaitOtherDeviceConfirmation" => {
                    let link = string(&self.auth, "link");
                    if !link.starts_with("tg://login?token=") || link.len() > 2048 {
                        return Err("Не удалось получить QR-код Telegram.".into());
                    }
                    result["link"] = Value::from(link);
                    "qr"
                }
                "authorizationStateWaitPassword" => {
                    result["hint"] = self.auth["password_hint"].clone();
                    "password"
                }
                _ => return Err(
                    "Telegram просит дополнительное подтверждение. Проверьте официальный клиент."
                        .into(),
                ),
            });
        Ok(result)
    }
}

struct Client {
    api: Api,
    current: i32,
    serial: u64,
    state: State,
    requested_qr: bool,
}

impl Client {
    fn new(api: Api) -> Self {
        Self {
            api,
            current: 0,
            serial: 0,
            state: State::default(),
            requested_qr: false,
        }
    }

    fn receive(&mut self, wait: f64) -> Option<Value> {
        let v = self.api.next(wait)?;
        if v["@client_id"].as_i64() != Some(self.current as i64) {
            return None;
        }
        self.state.observe(&v);
        if self.state.kind() == "authorizationStateClosed" {
            self.current = 0;
        }
        Some(v)
    }

    fn drain(&mut self) {
        for _ in 0..128 {
            if self.current == 0 || self.receive(0.).is_none() {
                break;
            }
        }
    }

    fn call(&mut self, mut req: Value) -> Reply {
        if self.current == 0 {
            return Err(SIGN_IN.into());
        }
        self.serial += 1;
        req["@extra"] = json!(self.serial);
        let mut bytes = Zeroizing::new(serde_json::to_vec(&req).map_err(|_| INVALID)?);
        bytes.push(0);
        // JSON string values escape NUL. The td_send input is copied synchronously.
        unsafe { (self.api.send)(self.current, bytes.as_ptr().cast()) };
        drop(bytes);
        for key in ["password", "api_hash", "database_encryption_key"] {
            if let Some(Value::String(s)) = req.get_mut(key) {
                s.zeroize();
            }
        }
        let deadline = Instant::now() + Duration::from_secs(14);
        while Instant::now() < deadline {
            if let Some(response) = self.receive(0.10) {
                if response["@extra"].as_u64() == Some(self.serial) {
                    if response["@type"] == "error" {
                        return Err(error(&response));
                    }
                    return Ok(response);
                }
            }
            if self.current == 0 {
                return Err(SIGN_IN.into());
            }
        }
        Err(TIMEOUT.into())
    }

    fn status(&mut self) -> Reply {
        self.drain();
        if self.state.kind() == "authorizationStateWaitPhoneNumber" && !self.requested_qr {
            self.call(json!({"@type":"requestQrCodeAuthentication","other_user_ids":[]}))?;
            self.requested_qr = true;
            self.drain();
        }
        self.state.status()
    }

    fn start(&mut self, db: &Path, args: &Value) -> Reply {
        if self.current != 0 {
            if self.state.kind() == "authorizationStateReady" {
                return self.status();
            }
            self.close(false)?;
        }
        let (app_id, hash) = crate::tg_app::credentials(args)?;
        let key = Zeroizing::new(crate::tg_key()?);
        if key.is_empty() {
            return Err("Ключ шифрования недоступен.".into());
        }
        std::fs::create_dir_all(db).map_err(|_| "Не удалось создать папку Telegram.")?;
        self.state = State::default();
        self.requested_qr = false;
        self.current = unsafe { (self.api.create)() };
        let params = json!({
            "@type":"setTdlibParameters","use_test_dc":false,
            "database_directory":db, "files_directory":db.join("files"),
            "database_encryption_key":key.as_str(),
            // TDLib 1.8.72 sends non-empty group text queries to the server.
            // Keep access metadata for saved profiles, never a message history.
            "use_message_database":false,"use_chat_info_database":true,
            "use_file_database":true,"use_secret_chats":false,
            "api_id":app_id, "api_hash":hash,
            "system_language_code":"ru","device_model":"Contact Desktop",
            "system_version":std::env::consts::OS,"application_version":env!("CARGO_PKG_VERSION")
        });
        if let Err(err) = self.call(params) {
            let _ = self.close(false);
            return Err(err);
        }
        self.status()
    }

    fn close(&mut self, logout: bool) -> Reply {
        if self.current != 0 {
            if !matches!(
                self.state.kind(),
                "authorizationStateClosing" | "authorizationStateLoggingOut"
            ) {
                let op = if logout { "logOut" } else { "close" };
                if let Err(e) = self.call(json!({"@type":op})) {
                    if self.current != 0 {
                        return Err(e);
                    }
                }
            }
            let deadline = Instant::now() + Duration::from_secs(6);
            while self.current != 0 && Instant::now() < deadline {
                self.receive(0.1);
            }
            if self.current != 0 {
                return Err(TIMEOUT.into());
            }
        }
        Ok(json!({"state":"idle","online":false}))
    }

    fn groups(&mut self) -> Reply {
        let mut items = Vec::new();
        let mut allowed = HashMap::new();
        for list in ["chatListMain", "chatListArchive"] {
            let chats =
                self.call(json!({"@type":"getChats","chat_list":{"@type":list},"limit":1000}))?;
            for chat_id in chats["chat_ids"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(id)
            {
                if chat_id >= 0 || allowed.contains_key(&chat_id) {
                    continue;
                }
                let chat = self.call(json!({"@type":"getChat","chat_id":chat_id}))?;
                let group = match group_id(&chat) {
                    Some(group) => group,
                    None => continue,
                };
                allowed.insert(chat_id, group);
                items.push(json!({"id":chat_id.to_string(),"title":chat["title"]}));
            }
        }
        self.state.groups = allowed;
        Ok(Value::Array(items))
    }

    fn search(&mut self, args: &Value) -> Reply {
        let chat = id(&args["chatId"]).ok_or(INVALID)?;
        let group = *self
            .state
            .groups
            .get(&chat)
            .ok_or("Сначала выберите доступную группу.")?;
        let query = string(args, "query").trim();
        if query.is_empty() || query.chars().count() > 128 {
            return Err("Введите от 1 до 128 символов.".into());
        }
        let mut limited = false;
        let mut found = Vec::new();
        match string(args, "mode") {
            "members" => {
                let query = query.trim_start_matches('@').trim();
                if query.is_empty() || message_cursor(&args["cursor"])? != 0 {
                    return Err(INVALID.into());
                }
                if let Some(group) = group {
                    let info =
                        self.call(json!({"@type":"getSupergroupFullInfo","supergroup_id":group}))?;
                    if !info["can_get_members"].as_bool().unwrap_or(false) {
                        return Ok(json!({"items":[],"limited":true,"next":""}));
                    }
                    limited = info["has_hidden_members"].as_bool().unwrap_or(false);
                }
                let result = self.call(json!({"@type":"searchChatMembers","chat_id":chat,
                    "query":query,"limit":LIMIT,"filter":{"@type":"chatMembersFilterMembers"}}))?;
                for m in result["members"].as_array().into_iter().flatten() {
                    if let Some(uid) = user_sender(&m["member_id"]) {
                        found.push((uid, None));
                    }
                }
                limited |= result["total_count"].as_u64().unwrap_or(0) > found.len() as u64;
            }
            "messages" => {
                let cursor = message_cursor(&args["cursor"])?;
                let result = self.call(json!({"@type":"searchChatMessages","chat_id":chat,
                    "query":query,"limit":LIMIT,"from_message_id":cursor,"offset":0}))?;
                for m in result["messages"].as_array().into_iter().flatten() {
                    if let Some(uid) = user_sender(&m["sender_id"]) {
                        found.push((uid, Some(m)));
                    }
                }
                let next = id(&result["next_from_message_id"])
                    .filter(|n| *n > 0 && *n != cursor)
                    .map(|n| n.to_string())
                    .unwrap_or_default();
                let mut page = self.items(found, !next.is_empty())?;
                page["next"] = Value::String(next);
                return Ok(page);
            }
            _ => return Err(INVALID.into()),
        }
        self.items(found, limited)
    }

    fn items(&mut self, found: Vec<(i64, Option<&Value>)>, limited: bool) -> Reply {
        let mut items = Vec::new();
        let mut seen = HashSet::new();
        for (uid, message) in found.into_iter().take(LIMIT) {
            if !seen.insert(uid) {
                continue;
            }
            let user = self.call(json!({"@type":"getUser","user_id":uid}))?;
            if !is_person(&user) {
                continue;
            }
            let mut item = basic(&user)?;
            if let Some(msg) = message {
                let body = &msg["content"];
                item["forwarded"] = json!(!msg["forward_info"].is_null());
                item["snippet"] = json!(body["text"]["text"]
                    .as_str()
                    .or_else(|| body["caption"]["text"].as_str())
                    .unwrap_or_default()
                    .chars()
                    .take(240)
                    .collect::<String>());
                item["messageId"] = json!(msg["id"].as_i64().unwrap_or_default().to_string());
            }
            items.push(item);
        }
        Ok(json!({"items":items, "limited":limited,"next":""}))
    }

    fn profile(&mut self, args: &Value) -> Reply {
        let uid = id(&args["userId"]).filter(|n| *n > 0).ok_or(INVALID)?;
        let u = self.call(json!({"@type":"getUser","user_id":uid}))?;
        if !is_person(&u) || u["have_access"] == false {
            return Err(NO_ACCESS.into());
        }
        let mut result = basic(&u)?;
        let extra = self.call(json!({"@type":"getUserFullInfo","user_id":uid}))?;
        result["bio"] = json!(string(&extra["bio"], "text"));
        result["commonChats"] = json!(extra["group_in_common_count"].as_u64().unwrap_or_default());
        result["channel"] = json!("");
        result["channelTitle"] = json!("");
        result["channelState"] = json!("none");
        if let Some(cid) = id(&extra["personal_chat_id"]) {
            result["channelState"] = json!("unknown");
            if let Ok(chat) = self.call(json!({"@type":"getChat","chat_id":cid})) {
                if chat["type"]["is_channel"] == true {
                    result["channelTitle"] = chat["title"].clone();
                    result["channelState"] = json!("available");
                    if let Some(sid) = id(&chat["type"]["supergroup_id"]) {
                        if let Ok(channel) =
                            self.call(json!({"@type":"getSupergroup","supergroup_id":sid}))
                        {
                            let name = username(&channel);
                            if !name.is_empty() {
                                result["channelUrl"] = json!(format!("https://t.me/{name}"));
                                result["channel"] = json!(name);
                            }
                        }
                    }
                }
            }
        }
        Ok(result)
    }

    fn dispatch(&mut self, op: &str, db: &Path, args: &Value) -> Reply {
        self.drain();
        match op {
            "start" => self.start(db, args),
            "status" => self.status(),
            "close" => self.close(false),
            "logout" => self.close(true),
            PREPARE_FORGET => {
                self.state.allow_forget()?;
                self.close(false)
            }
            "password" if self.state.kind() == "authorizationStateWaitPassword" => {
                let pw = string(args, "password");
                if pw.is_empty() || pw.len() > 1024 {
                    return Err(INVALID.into());
                }
                self.call(json!({"@type":"checkAuthenticationPassword","password":pw}))?;
                self.status()
            }
            _ if self.state.kind() != "authorizationStateReady" => Err(SIGN_IN.into()),
            "groups" => self.groups(),
            "search" => self.search(args),
            "profile" => self.profile(args),
            _ => Err(INVALID.into()),
        }
    }
}

fn group_id(chat: &Value) -> Option<Option<i64>> {
    let kind = &chat["type"];
    match string(kind, "@type") {
        "chatTypeBasicGroup" => Some(None),
        "chatTypeSupergroup"
            if kind["is_channel"] == false && kind["is_direct_messages_group"] != true =>
        {
            id(&kind["supergroup_id"]).map(Some)
        }
        _ => None,
    }
}

fn user_sender(v: &Value) -> Option<i64> {
    if v["@type"] == "messageSenderUser" {
        id(&v["user_id"]).filter(|n| *n > 0)
    } else {
        None
    }
}

fn is_person(v: &Value) -> bool {
    v["type"]["@type"] == "userTypeRegular"
}

fn basic(v: &Value) -> Reply {
    let uid = id(&v["id"]).ok_or(NO_ACCESS)?;
    let full = format!("{} {}", string(v, "first_name"), string(v, "last_name"));
    let nick = username(v);
    let name = if full.trim().is_empty() {
        nick.as_str()
    } else {
        full.trim()
    };
    Ok(json!({"id":uid.to_string(),"name":name,"username":nick,
        "warning": if v["verification_status"]["is_scam"] == true { "scam" }
        else if v["verification_status"]["is_fake"] == true { "fake" } else { "" }}))
}

struct Command {
    op: String,
    args: Value,
    lib: PathBuf,
    db: PathBuf,
    reply: mpsc::Sender<Reply>,
}

impl Drop for Command {
    fn drop(&mut self) {
        for key in ["password", "apiHash"] {
            if let Some(Value::String(s)) = self.args.get_mut(key) {
                s.zeroize();
            }
        }
    }
}

static QUEUE: OnceLock<mpsc::SyncSender<Command>> = OnceLock::new();
const BUSY: &str = "Telegram занят. Повторите попытку.";

fn worker(rx: mpsc::Receiver<Command>) {
    let mut client: Option<Client> = None;
    loop {
        let cmd = if let Some(c) = client.as_mut().filter(|c| c.current != 0) {
            c.drain();
            match rx.recv_timeout(Duration::from_millis(100)) {
                Ok(cmd) => cmd,
                Err(mpsc::RecvTimeoutError::Timeout) => continue,
                Err(_) => break,
            }
        } else {
            match rx.recv() {
                Ok(cmd) => cmd,
                Err(_) => break,
            }
        };
        if client.is_none() && cmd.op == "start" {
            match Api::load(&cmd.lib) {
                Ok(api) => client = Some(Client::new(api)),
                Err(err) => {
                    let _ = cmd.reply.send(Err(err));
                    continue;
                }
            }
        }
        let result = match client.as_mut() {
            Some(client) => client.dispatch(&cmd.op, &cmd.db, &cmd.args),
            None if matches!(
                cmd.op.as_str(),
                "status" | "close" | "logout" | PREPARE_FORGET
            ) =>
            {
                State::default().status()
            }
            None => Err(SIGN_IN.into()),
        };
        let _ = cmd.reply.send(result);
    }
}

fn control(op: &str) -> Result<Option<mpsc::Receiver<Reply>>, String> {
    let Some(queue) = QUEUE.get() else {
        return Ok(None);
    };
    let (reply, rx) = mpsc::channel();
    queue
        .try_send(Command {
            op: op.into(),
            args: Value::Null,
            lib: PathBuf::new(),
            db: PathBuf::new(),
            reply,
        })
        .map_err(|_| BUSY)?;
    Ok(Some(rx))
}

pub fn shutdown() {
    if let Ok(Some(rx)) = control("close") {
        let _ = rx.recv_timeout(Duration::from_secs(8));
    }
}

pub async fn prepare_forget() -> Result<(), String> {
    // A missing library or an unsuccessful first start must not block reset.
    // Ask the worker itself so the check runs after any pending QR/2FA actions.
    if let Some(rx) = control(PREPARE_FORGET)? {
        tauri::async_runtime::spawn_blocking(move || rx.recv().map_err(|_| BUSY)?)
            .await
            .map_err(|_| BUSY.to_owned())??;
    }
    Ok(())
}

#[tauri::command]
pub async fn telegram(app: tauri::AppHandle, op: String, args: Value) -> Reply {
    let session = app.state::<crate::Session>();
    let _settings = if op == "start" {
        Some(session.telegram_settings.lock().await)
    } else {
        None
    };
    let args = {
        let _guard = session.guard()?;
        if op == PREPARE_FORGET {
            return Err(INVALID.into());
        }
        if op == "start" {
            if !args.as_object().is_some_and(|o| o.is_empty()) {
                return Err(INVALID.into());
            }
            crate::tg_app::start_args(crate::vault::load()?)?
        } else {
            args
        }
    };
    let db = app
        .path()
        .app_local_data_dir()
        .map_err(|_| "Папка приложения недоступна.")?
        .join("telegram");
    let lib = if cfg!(debug_assertions) {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tdlib")
    } else {
        app.path()
            .resource_dir()
            .map_err(|_| NO_LIBRARY)?
            .join("tdlib")
    };
    let queue = QUEUE.get_or_init(|| {
        let (tx, rx) = mpsc::sync_channel(8);
        std::thread::spawn(move || worker(rx));
        tx
    });
    let (reply, rx) = mpsc::channel();
    queue
        .try_send(Command {
            op,
            args,
            lib,
            db,
            reply,
        })
        .map_err(|_| BUSY)?;
    drop(_settings);
    tauri::async_runtime::spawn_blocking(move || rx.recv().map_err(|_| BUSY)?)
        .await
        .map_err(|_| BUSY.to_owned())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reset_rejects_ready_and_allows_incomplete_login() {
        let mut state = State::default();
        assert!(state.allow_forget().is_ok());
        for kind in [
            "WaitOtherDeviceConfirmation",
            "WaitPassword",
            "Ready",
            "Closed",
        ] {
            state.observe(
                &json!({"@type":"updateAuthorizationState","authorization_state":{
                    "@type":format!("authorizationState{kind}")
                }}),
            );
            assert_eq!(state.allow_forget().is_err(), kind == "Ready");
        }
    }
    #[test]
    fn pagination_requires_explicit_positive_message_id() {
        assert_eq!(message_cursor(&Value::Null).unwrap(), 0);
        assert_eq!(message_cursor(&json!("")).unwrap(), 0);
        assert_eq!(message_cursor(&json!("5423190016")).unwrap(), 5423190016);
        for bad in [
            json!("-1"),
            json!(13),
            json!("untrusted"),
            json!("9007199254740992"),
        ] {
            assert!(message_cursor(&bad).is_err());
        }
    }
    #[test]
    fn tdlib_loads_without_connecting() {
        let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tdlib");
        if !path
            .join(if cfg!(windows) {
                "tdjson.dll"
            } else {
                "libtdjson.dylib"
            })
            .exists()
        {
            return;
        }
        let api = Api::load(&path).unwrap();
        unsafe {
            let execute = api._lib.get::<Execute>(b"td_execute\0").unwrap();
            let ptr =
                execute(c"{\"@type\":\"getTextEntities\",\"text\":\"@contact_test\"}".as_ptr());
            assert!(!ptr.is_null());
            let response: Value = serde_json::from_slice(CStr::from_ptr(ptr).to_bytes()).unwrap();
            assert_eq!(response["@type"], "textEntities");
        }
    }

    #[test]
    fn only_group_chats_are_selectable() {
        for t in [
            "chatTypePrivate",
            "chatTypeSecret",
            "chatTypeSupergroup",
            "chatTypeUnknown",
        ] {
            assert!(group_id(&json!({"type":{"@type":t,"is_channel":true}})).is_none());
        }
        assert_eq!(
            group_id(&json!({"type":{"@type":"chatTypeBasicGroup"}})),
            Some(None)
        );
        assert_eq!(
            group_id(
                &json!({"type":{"@type":"chatTypeSupergroup","is_channel":false,"supergroup_id":345}})
            ),
            Some(Some(345))
        );
    }

    #[test]
    fn auth_does_not_leak_qr_or_password_data() {
        let mut state = State::default();
        for (incoming, expected) in [
            ("WaitOtherDeviceConfirmation", "qr"),
            ("WaitPassword", "password"),
            ("Ready", "ready"),
            ("Closed", "idle"),
        ] {
            state.observe(&json!({"@type":"updateAuthorizationState","authorization_state":{
                "@type":format!("authorizationState{incoming}"), "link":"tg://login?token=test",
                "password_hint":"hello","password":"ignored","recovery_email_address_pattern":"ignored"
            }}));
            let out = state.status().unwrap();
            assert_eq!(out["state"], expected);
            assert!(!out.to_string().contains("ignored"));
            assert_eq!(out.get("link").is_some(), expected == "qr");
            assert_eq!(out.get("hint").is_some(), expected == "password");
        }
        assert!(!error(&json!({"code":400,"message":"sensitive"})).contains("sensitive"));
    }

    #[test]
    fn list_excludes_private_data_and_nonhuman_senders() {
        let u = json!({"id":1888777666555_i64,"type":{"@type":"userTypeRegular"},
            "first_name":"Имя","last_name":"Фамилия","phone_number":"sensitive",
            "usernames":{"active_usernames":["one_two"]},"verification_status":{"is_scam":true}});
        let row = basic(&u).unwrap();
        assert_eq!(row["id"], "1888777666555");
        assert_eq!(row["username"], "one_two");
        assert_eq!(row["warning"], "scam");
        assert!(!row.to_string().contains("sensitive"));
        assert!(!is_person(&json!({"type":{"@type":"userTypeBot"}})));
        assert_eq!(
            user_sender(&json!({"@type":"messageSenderChat","chat_id":1})),
            None
        );
        assert!(username(&json!({"usernames":{"active_usernames":["../../x"]}})).is_empty());
    }
}
