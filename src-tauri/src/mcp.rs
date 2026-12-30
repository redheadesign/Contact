//! Local export requests only. The stdio process never opens the contact store.
use rand::{rngs::OsRng, Rng};
use serde_json::{json, Value};
use std::{
    fs::{self, File},
    io::{self, BufRead, Read, Write},
    path::{Path, PathBuf},
    sync::mpsc::{self, RecvTimeoutError},
    time::{Duration, Instant},
};

const CLAIM_WINDOW: Duration = Duration::from_secs(15);
const DEADLINE: Duration = Duration::from_secs(120);
const MAX_LINE: u64 = 128 * 1024;
const MAX_PAYLOAD: u64 = 4096;
const STATUSES: [&str; 3] = ["done", "cancelled", "error"];
const VERSIONS: [&str; 5] = [
    "2026-07-28",
    "2025-11-25",
    "2025-06-18",
    "2025-03-26",
    "2024-11-05",
];
const QUEUE_ERROR: &str = "Не удалось обработать запрос экспорта.";

fn tool() -> Value {
    let text = json!({"type":"string", "minLength":1, "maxLength":160});
    json!({
        "name": "export_contacts",
        "description": "Запрашивает сохранение JSON на компьютере пользователя. Откройте и разблокируйте Contact, включите MCP. Пользователь подтверждает каждый экспорт в Contact. Пустые фильтры означают все разрешённые записи. Возвращает только статус done, cancelled или error.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": text, "role": text, "company": text, "conference": text,
                "hasChannel": {"type":"boolean"},
                "minCompleteness": {"type":"integer", "minimum":0, "maximum":5}
            },
            "additionalProperties": false
        },
        "annotations": {"readOnlyHint":false, "destructiveHint":false, "openWorldHint":false}
    })
}

// Validate at both ends of the queue. Only the six typed filters reach the UI.
fn filters(value: &Value) -> Option<Value> {
    let mut fields = value.as_object()?.clone();
    for (name, field) in &mut fields {
        match name.as_str() {
            "query" | "role" | "company" | "conference" => {
                let raw = field.as_str()?;
                if raw.trim().is_empty()
                    || raw.chars().count() > 160
                    || raw.chars().any(|c| {
                        c.is_control()
                            || matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
                    })
                {
                    return None;
                }
                *field = Value::String(raw.trim().into());
            }
            "hasChannel" if field.is_boolean() => {}
            "minCompleteness" if field.as_u64()? <= 5 => {}
            _ => return None,
        }
    }
    Some(Value::Object(fields))
}

fn queue(dir: &Path) -> Result<PathBuf, String> {
    let path = dir.join("mcp-queue");
    let mut builder = fs::DirBuilder::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder
        .recursive(true)
        .create(&path)
        .map_err(|_| QUEUE_ERROR)?;
    let meta = path.symlink_metadata().map_err(|_| QUEUE_ERROR)?;
    if !meta.is_dir() {
        return Err(QUEUE_ERROR.into());
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            // FILE_ATTRIBUTE_REPARSE_POINT
            return Err(QUEUE_ERROR.into());
        }
    }
    Ok(path)
}

fn valid_id(id: &str) -> bool {
    id.len() == 32
        && id
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn fresh(path: &Path, ttl: Duration) -> bool {
    path.symlink_metadata().is_ok_and(|meta| {
        meta.is_file()
            && meta
                .modified()
                .ok()
                .and_then(|t| t.elapsed().ok())
                .is_some_and(|age| age < ttl)
    })
}

// Only the stdio process owns this guard. It drops the request on cancellation,
// transport disconnect, timeout, or receipt of a terminal status.
struct Pending {
    base: PathBuf,
    rpc_id: Value,
    started: Instant,
}

impl Drop for Pending {
    fn drop(&mut self) {
        for ext in ["active", "tmp", "request", "reading"]
            .into_iter()
            .chain(STATUSES)
        {
            let _ = fs::remove_file(self.base.with_extension(ext));
        }
    }
}

impl Pending {
    fn create(dir: &Path, rpc_id: Value, args: &Value) -> Result<Self, String> {
        let base = queue(dir)?.join(format!("{:032x}", OsRng.gen::<u128>()));
        File::create_new(base.with_extension("active")).map_err(|_| QUEUE_ERROR)?;
        let entry = Self {
            base,
            rpc_id,
            started: Instant::now(),
        };
        let temp = entry.base.with_extension("tmp");
        let mut file = File::create_new(&temp).map_err(|_| QUEUE_ERROR)?;
        file.write_all(args.to_string().as_bytes())
            .map_err(|_| QUEUE_ERROR)?;
        drop(file);
        fs::rename(temp, entry.base.with_extension("request")).map_err(|_| QUEUE_ERROR)?;
        Ok(entry)
    }

    fn response(&self) -> Option<Value> {
        for status in STATUSES {
            if self.base.with_extension(status).is_file() {
                return Some(outcome(&self.rpc_id, status));
            }
        }
        let age = self.started.elapsed();
        if age >= DEADLINE || (age >= CLAIM_WINDOW && self.base.with_extension("request").exists())
        {
            return Some(outcome(&self.rpc_id, "error"));
        }
        None
    }
}

/// Called only by the unlocked application. An atomic rename claims a request
/// exactly once. Discard its filter text before waiting for a human decision.
pub fn poll(dir: &Path) -> Result<Option<Value>, String> {
    let folder = queue(dir)?;
    for entry in fs::read_dir(&folder).map_err(|_| QUEUE_ERROR)? {
        let path = entry.map_err(|_| QUEUE_ERROR)?.path();
        let Some(id) = path
            .file_stem()
            .and_then(|s| s.to_str())
            .filter(|s| valid_id(s))
        else {
            continue;
        };
        let ext = path
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or_default();
        if !matches!(ext, "tmp" | "request" | "reading" | "active") && !STATUSES.contains(&ext) {
            continue;
        }
        // Sweep only our own expired queue entries after a crash.
        let ttl = if matches!(ext, "tmp" | "request" | "reading") {
            CLAIM_WINDOW
        } else {
            DEADLINE
        };
        if !fresh(&path, ttl) {
            let _ = fs::remove_file(&path);
            if ext == "request" {
                let _ = finish(dir, id, "error");
            }
            continue;
        }
        if ext != "request" || !fresh(&path.with_extension("active"), CLAIM_WINDOW) {
            continue;
        }
        let reading = path.with_extension("reading");
        if fs::rename(&path, &reading).is_err() {
            continue; // Already claimed or withdrawn by the client.
        }
        let mut payload = Vec::new();
        let read =
            File::open(&reading).and_then(|f| f.take(MAX_PAYLOAD + 1).read_to_end(&mut payload));
        let removed = fs::remove_file(&reading);
        if read.is_ok() && removed.is_ok() && payload.len() as u64 <= MAX_PAYLOAD {
            if let Some(args) = serde_json::from_slice(&payload)
                .ok()
                .as_ref()
                .and_then(filters)
            {
                if fresh(&path.with_extension("active"), CLAIM_WINDOW) {
                    return Ok(Some(json!({"id":id, "filters":args})));
                }
            }
        }
        let _ = finish(dir, id, "error");
    }
    Ok(None)
}

/// Re-check this before writing a user-approved file. The client may have
/// disconnected or cancelled while the user was choosing a location.
pub fn active(dir: &Path, id: &str) -> bool {
    if !valid_id(id) {
        return false;
    }
    let Ok(folder) = queue(dir) else {
        return false;
    };
    let base = folder.join(id);
    fresh(&base.with_extension("active"), DEADLINE)
        && !["tmp", "request", "reading"]
            .iter()
            .any(|ext| base.with_extension(ext).exists())
}

/// Rename the empty marker to publish just one of three statuses. No path,
/// row count, error message or contact data crosses back to the MCP process.
pub fn finish(dir: &Path, id: &str, status: &str) -> Result<(), String> {
    if !STATUSES.contains(&status) || !active(dir, id) {
        return Err(QUEUE_ERROR.into());
    }
    let base = queue(dir)?.join(id);
    fs::rename(base.with_extension("active"), base.with_extension(status))
        .map_err(|_| QUEUE_ERROR.into())
}

fn result(id: &Value, value: Value) -> Value {
    json!({"jsonrpc":"2.0", "id":id, "result":value})
}

fn error(id: &Value, code: i32, message: &str) -> Value {
    json!({"jsonrpc":"2.0", "id":id, "error":{"code":code, "message":message}})
}

fn outcome(id: &Value, status: &str) -> Value {
    result(
        id,
        json!({"content":[{"type":"text","text":status}],"isError":status=="error"}),
    )
}

fn dispatch(dir: &Path, pending: &mut Option<Pending>, req: Value) -> Option<Value> {
    if req["jsonrpc"] != "2.0" || !req["method"].is_string() {
        return Some(error(&Value::Null, -32600, "Invalid Request"));
    }
    let method = req["method"].as_str()?;
    let params = &req["params"];
    let Some(id) = req.get("id") else {
        if method == "notifications/cancelled"
            && pending
                .as_ref()
                .is_some_and(|p| p.rpc_id == params["requestId"])
        {
            *pending = None;
        }
        return None;
    };
    if !(id.is_string() || id.is_i64() || id.is_u64()) {
        return Some(error(&Value::Null, -32600, "Invalid Request"));
    }
    let info = json!({"name":"contact", "version":env!("CARGO_PKG_VERSION")});
    let capabilities = json!({"tools":{}});
    if let Some(version) = params["_meta"]["io.modelcontextprotocol/protocolVersion"].as_str() {
        if version != VERSIONS[0] {
            let mut reply = error(id, -32022, "Unsupported protocol version");
            reply["error"]["data"] = json!({"supported":VERSIONS, "requested":version});
            return Some(reply);
        }
    }
    Some(match method {
        "initialize" => {
            let version = params["protocolVersion"]
                .as_str()
                .filter(|v| VERSIONS[1..].contains(v))
                .unwrap_or(VERSIONS[1]);
            result(
                id,
                json!({"protocolVersion":version, "capabilities":capabilities, "serverInfo":info}),
            )
        }
        "server/discover" => result(
            id,
            json!({
                "supportedVersions": VERSIONS, "capabilities":capabilities,
                "_meta":{"io.modelcontextprotocol/serverInfo":info}
            }),
        ),
        "ping" => result(id, json!({})),
        "tools/list" => result(id, json!({"tools":[tool()]})),
        "tools/call" => {
            if params["name"] != "export_contacts"
                || !params
                    .as_object()?
                    .keys()
                    .all(|k| matches!(k.as_str(), "name" | "arguments" | "_meta"))
            {
                return Some(error(id, -32602, "Invalid params"));
            }
            let Some(args) = filters(params.get("arguments").unwrap_or(&json!({}))) else {
                return Some(error(id, -32602, "Invalid params"));
            };
            if pending.is_none() {
                if let Ok(entry) = Pending::create(dir, id.clone(), &args) {
                    *pending = Some(entry);
                    return None; // Respond only when the user has decided.
                }
            }
            outcome(id, "error")
        }
        _ => error(id, -32601, "Method not found"),
    })
}

fn read_requests(mut input: impl BufRead, tx: mpsc::SyncSender<Result<Value, ()>>) {
    loop {
        let mut line = Vec::new();
        let Ok(n) = (&mut input).take(MAX_LINE + 1).read_until(b'\n', &mut line) else {
            break;
        };
        if n == 0 {
            break;
        }
        let request = if n as u64 > MAX_LINE {
            if !line.ends_with(b"\n") && input.skip_until(b'\n').is_err() {
                break;
            }
            Err(())
        } else {
            serde_json::from_slice(&line).map_err(|_| ())
        };
        if tx.send(request).is_err() {
            break;
        }
    }
}

/// Line-delimited JSON-RPC. Keep servicing pings and cancellation while the
/// desktop app is showing the confirmation prompt or the save dialog.
pub fn run(dir: PathBuf) {
    let (tx, rx) = mpsc::sync_channel(8);
    std::thread::spawn(move || read_requests(io::stdin().lock(), tx));
    let mut output = io::stdout().lock();
    let mut pending: Option<Pending> = None;
    loop {
        let response = if let Some(reply) = pending.as_ref().and_then(Pending::response) {
            pending = None;
            Some(reply)
        } else {
            match rx.recv_timeout(Duration::from_millis(200)) {
                Ok(Ok(req)) => dispatch(&dir, &mut pending, req),
                Ok(Err(())) => Some(error(&Value::Null, -32700, "Parse error")),
                Err(RecvTimeoutError::Disconnected) => return,
                Err(RecvTimeoutError::Timeout) => continue,
            }
        };
        if let Some(reply) = response {
            if writeln!(output, "{reply}")
                .and_then(|_| output.flush())
                .is_err()
            {
                break;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::SystemTime;
    use tempfile::tempdir;

    fn call(args: Value) -> Value {
        json!({"jsonrpc":"2.0", "id":42, "method":"tools/call",
            "params":{"name":"export_contacts", "arguments":args}})
    }

    #[test]
    fn negotiation_and_list_do_not_touch_disk() {
        let root = tempdir().unwrap();
        let dir = root.path();
        let mut pending = None;
        let mut send = |method, params| {
            dispatch(
                dir,
                &mut pending,
                json!({
                    "jsonrpc":"2.0", "id":"a", "method":method, "params":params
                }),
            )
            .unwrap()
        };
        let hello = send("initialize", json!({"protocolVersion":"2025-03-26"}));
        assert_eq!(hello["result"]["protocolVersion"], "2025-03-26");
        let discovery = send("server/discover", json!({}));
        assert_eq!(discovery["result"]["supportedVersions"][0], "2026-07-28");
        let list = send("tools/list", json!({}));
        assert_eq!(list["result"]["tools"].as_array().unwrap().len(), 1);
        assert_eq!(list["result"]["tools"][0]["name"], "export_contacts");
        assert_eq!(send("contacts/list", json!({}))["error"]["code"], -32601);
        assert_eq!(fs::read_dir(dir).unwrap().count(), 0);
    }

    #[test]
    fn reject_invalid_filters_before_queueing() {
        let root = tempdir().unwrap();
        for args in [
            json!(null),
            json!(["all"]),
            json!({"path":"../private.json"}),
            json!({"query":"ok", "role":true}),
            json!({"role":"\tCEO"}),
            json!({"query":"\u{202e}"}),
            json!({"conference":""}),
            json!({"query":"x".repeat(161)}),
            json!({"minCompleteness":-1}),
            json!({"minCompleteness":6}),
            json!({"minCompleteness":1.5}),
            json!({"hasChannel":"true"}),
            json!({"company":null}),
        ] {
            let reply = dispatch(root.path(), &mut None, call(args)).unwrap();
            assert_eq!(reply["error"]["code"], -32602);
        }
        assert_eq!(fs::read_dir(root.path()).unwrap().count(), 0);
    }

    #[test]
    fn one_claim_one_status_and_no_contact_data_in_reply() {
        let root = tempdir().unwrap();
        let dir = root.path();
        for status in STATUSES {
            let mut pending = None;
            let args = json!({"query":" Тимур ", "role":"CTO", "conference":"DevConf",
                "company":"Acme", "hasChannel":false, "minCompleteness":5});
            assert!(dispatch(dir, &mut pending, call(args)).is_none());
            let request = poll(dir).unwrap().unwrap();
            let id = request["id"].as_str().unwrap();
            assert_eq!(request["filters"]["query"], "Тимур");
            assert_eq!(request["filters"]["minCompleteness"], 5);
            assert_eq!(request["filters"]["hasChannel"], false);
            assert!(poll(dir).unwrap().is_none());
            assert_eq!(fs::read_dir(queue(dir).unwrap()).unwrap().count(), 1);
            assert_eq!(
                pending
                    .as_ref()
                    .unwrap()
                    .base
                    .with_extension("active")
                    .metadata()
                    .unwrap()
                    .len(),
                0
            );
            assert!(finish(dir, "../file", "done").is_err());
            assert!(finish(dir, id, "../path").is_err());
            finish(dir, id, status).unwrap();
            assert!(finish(dir, id, "done").is_err());
            let reply = pending.as_ref().unwrap().response().unwrap();
            assert_eq!(reply["result"]["content"][0]["text"], status);
            assert!(!reply.to_string().contains("Тимур"));
            assert!(!reply.to_string().contains(id));
            drop(pending);
            assert_eq!(fs::read_dir(queue(dir).unwrap()).unwrap().count(), 0);
        }
    }

    #[test]
    fn ping_then_cancel_withdraws_pending_job() {
        let root = tempdir().unwrap();
        let mut pending = None;
        let dir = root.path();
        assert!(dispatch(dir, &mut pending, call(json!({}))).is_none());
        let ping = json!({"jsonrpc":"2.0","id":43,"method":"ping"});
        assert_eq!(
            dispatch(dir, &mut pending, ping).unwrap()["result"],
            json!({})
        );
        let cancel = json!({"jsonrpc":"2.0","method":"notifications/cancelled",
            "params":{"requestId":42}});
        assert!(dispatch(dir, &mut pending, cancel).is_none());
        assert!(pending.is_none());
        assert!(poll(dir).unwrap().is_none());
    }

    #[test]
    fn disconnect_invalidates_already_claimed_job() {
        let root = tempdir().unwrap();
        let dir = root.path();
        let job = Pending::create(dir, json!("first"), &json!({})).unwrap();
        let id = job.base.file_name().unwrap().to_str().unwrap().to_owned();
        assert!(!active(dir, &id));
        assert_eq!(poll(dir).unwrap().unwrap()["id"], id);
        assert!(active(dir, &id));
        drop(job);
        assert!(!active(dir, &id));
        assert!(finish(dir, &id, "done").is_err());
    }

    #[test]
    fn invalid_or_expired_files_never_trigger_export() {
        let root = tempdir().unwrap();
        let dir = root.path();
        let job = Pending::create(dir, json!(1), &json!({"path":"/tmp/test"})).unwrap();
        assert!(poll(dir).unwrap().is_none());
        assert_eq!(
            job.response().unwrap()["result"]["content"][0]["text"],
            "error"
        );
        let stale = Pending::create(dir, json!(2), &json!({"minCompleteness":0})).unwrap();
        let path = stale.base.with_extension("request");
        File::options()
            .write(true)
            .open(&path)
            .unwrap()
            .set_modified(SystemTime::now() - DEADLINE)
            .unwrap();
        assert!(poll(dir).unwrap().is_none());
        assert!(!path.exists());
    }

    #[test]
    fn malformed_and_oversized_lines_do_not_desynchronize_stream() {
        let input = format!(
            "{{broken\n{}\n{{\"ok\":true}}\r\n",
            "a".repeat(MAX_LINE as usize + 8)
        );
        let (tx, rx) = mpsc::sync_channel(3);
        read_requests(input.as_bytes(), tx);
        assert_eq!(
            rx.into_iter().collect::<Vec<_>>(),
            vec![Err(()), Err(()), Ok(json!({"ok":true}))]
        );
    }
}
