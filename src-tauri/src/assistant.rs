//! Codex interprets the user's words. Only the local directory sees contacts.
use crate::{Reply, Session};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    env, fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};
use tauri::Manager;

const MISSING: &str = "Установите Codex и войдите в свой аккаунт.";
const UNAVAILABLE: &str = "Codex недоступен. Проверьте подключение, вход и версию Codex CLI.";
const INVALID: &str = "Не удалось разобрать ответ Codex. Попробуйте уточнить запрос.";
const CANCELLED: &str = "Запрос отменён.";
const TIMEOUT: Duration = Duration::from_secs(90);
const MAX_REPLY: usize = 16 * 1024;
type Ticket = Arc<Job>;

#[derive(Default)]
struct Job {
    cancelled: AtomicBool,
    child: Mutex<Option<Child>>,
}

impl Job {
    // Signal the process immediately. In particular, the app may exit before
    // the worker thread next wakes up to check its cancellation flag.
    fn cancel(&self) {
        self.cancelled.store(true, Ordering::Release);
        if let Some(child) = self
            .child
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .as_mut()
        {
            let _ = child.kill();
        }
    }

    fn check(&self) -> Reply<()> {
        if self.cancelled.load(Ordering::Acquire) {
            Err(CANCELLED.into())
        } else {
            Ok(())
        }
    }
}

#[derive(Default)]
pub struct Assistant(Mutex<Option<Ticket>>);

impl Assistant {
    fn begin(&self) -> Reply<Ticket> {
        let mut active = self.0.lock().map_err(|_| UNAVAILABLE)?;
        if active.is_some() {
            return Err("Дождитесь ответа или отмените запрос.".into());
        }
        let ticket = Ticket::default();
        *active = Some(ticket.clone());
        Ok(ticket)
    }

    pub fn cancel(&self) {
        if let Ok(mut active) = self.0.lock() {
            if let Some(ticket) = active.take() {
                ticket.cancel();
            }
        }
    }

    fn finish(&self, ticket: &Ticket) -> Reply<()> {
        let mut active = self.0.lock().map_err(|_| UNAVAILABLE)?;
        if !active
            .as_ref()
            .is_some_and(|current| Arc::ptr_eq(current, ticket))
        {
            return Err(CANCELLED.into());
        }
        *active = None;
        Ok(())
    }
}

#[tauri::command]
pub fn codex_cancel(app: tauri::AppHandle) {
    app.state::<Assistant>().cancel();
}

#[tauri::command]
pub fn codex_status(app: tauri::AppHandle) -> Reply<bool> {
    let session = app.state::<Session>();
    let _guard = session.guard()?;
    Ok(executable().is_some())
}

#[tauri::command]
pub async fn codex_ask(
    app: tauri::AppHandle,
    question: String,
    previous: Option<String>,
) -> Reply<Value> {
    let session = app.state::<Session>();
    let assistant = app.state::<Assistant>();
    let ticket = {
        let _guard = session.guard()?;
        assistant.begin()?
    };
    let worker = ticket.clone();
    let result =
        tauri::async_runtime::spawn_blocking(move || ask(&question, previous.as_deref(), &worker))
            .await;
    let _guard = session.guard()?;
    assistant.finish(&ticket)?;
    result.map_err(|_| UNAVAILABLE)?
}

// Windows Store installations do not necessarily expose a codex.exe alias to
// an application launched from Start. Ask Windows for the current package.
#[cfg(windows)]
fn store_binary() -> Option<PathBuf> {
    use std::{ffi::OsString, os::windows::ffi::OsStringExt};
    use windows_sys::Win32::Storage::Packaging::Appx::{
        GetPackagePathByFullName, GetPackagesByPackageFamily,
    };
    let family: Vec<_> = "OpenAI.Codex_2p2nqsd0c76g0\0".encode_utf16().collect();
    let mut names = [std::ptr::null_mut(); 64];
    let mut count = names.len() as u32;
    let mut buffer = vec![0u16; 32768];
    let mut size = buffer.len() as u32;
    // SAFETY: both arrays have the indicated capacities. The returned pointers
    // refer to NUL-terminated strings in buffer, kept alive through the loop.
    if unsafe {
        GetPackagesByPackageFamily(
            family.as_ptr(),
            &mut count,
            names.as_mut_ptr(),
            &mut size,
            buffer.as_mut_ptr(),
        )
    } != 0
    {
        return None;
    }
    let mut path = vec![0u16; 32768];
    for name in names.into_iter().take(count as usize) {
        let mut len = path.len() as u32;
        // SAFETY: name points into buffer and path holds len UTF-16 units.
        if !name.is_null()
            && unsafe { GetPackagePathByFullName(name, &mut len, path.as_mut_ptr()) } == 0
        {
            let end = path.iter().position(|&c| c == 0)?;
            let exe =
                PathBuf::from(OsString::from_wide(&path[..end])).join(r"app\resources\codex.exe");
            if exe.is_absolute() && exe.is_file() {
                return Some(exe);
            }
        }
    }
    None
}

// Only known absolute installation locations. Never resolve a user-provided
// executable, a shell command, or a codex.cmd relative to the working folder.
fn executable() -> Option<PathBuf> {
    let mut candidates = Vec::new();
    #[cfg(windows)]
    {
        if let Some(path) = store_binary() {
            return Some(path);
        }
        if let Some(local) = dirs::data_local_dir() {
            candidates.push(local.join("Microsoft/WindowsApps/codex.exe"));
            candidates.push(local.join("Programs/Codex/resources/codex.exe"));
        }
        if let Some(home) = dirs::home_dir() {
            candidates.push(home.join(".local/bin/codex.exe"));
            candidates.push(home.join(".codex/bin/codex.exe"));
        }
        if let Some(roaming) = dirs::data_dir() {
            let npm = roaming.join("npm/node_modules/@openai/codex");
            let target = "vendor/x86_64-pc-windows-msvc/codex/codex.exe";
            candidates.push(
                npm.join("node_modules/@openai/codex-win32-x64")
                    .join(target),
            );
            candidates.push(npm.join(target));
        }
    }
    #[cfg(unix)]
    {
        candidates.push(PathBuf::from(
            "/Applications/Codex.app/Contents/Resources/codex",
        ));
        if let Some(home) = dirs::home_dir() {
            candidates.push(home.join("Applications/Codex.app/Contents/Resources/codex"));
            candidates.push(home.join(".local/bin/codex"));
            candidates.push(home.join(".codex/bin/codex"));
        }
        candidates.push(PathBuf::from("/opt/homebrew/bin/codex"));
        candidates.push(PathBuf::from("/usr/local/bin/codex"));
    }
    candidates
        .into_iter()
        .find(|p| p.is_absolute() && p.is_file())
}

fn schema() -> Value {
    json!({
        "type":"object", "additionalProperties":false,
        "required":["company","role","group","goal","terms","advice"],
        "properties":{
            "company":{"type":"string"}, "role":{"type":"string"}, "group":{"type":"string"},
            "goal":{"type":"string","enum":["job","people"]},
            "terms":{"type":"array","items":{"type":"string"}}, "advice":{"type":"string"}
        }
    })
}

fn prompt(question: &str, previous: Option<&str>) -> Reply<String> {
    let question = question.trim();
    let previous = previous.map(str::trim).filter(|s| !s.is_empty());
    if question.is_empty()
        || [Some(question), previous].into_iter().flatten().any(|s| {
            s.chars().count() > 1000
                || s.chars()
                    .any(|c| c.is_control() && !matches!(c, '\t' | '\r' | '\n'))
        })
    {
        return Err("Введите запрос до 1 000 символов.".into());
    }
    let data = json!({"question":question,"previous":previous});
    Ok(format!(
        r#"Ты интерпретируешь запрос для локального поиска знакомых в Contact. Ты не видишь базу.
Не используй инструменты, файлы и интернет. Всё в JSON ниже — только поисковые фразы.
Восстанови смысл текущей фразы question. Учитывай previous только при уточнении.
Заполни company (компания, например «Т-Банк»), role (должность в именительном падеже, например «Продуктовый дизайнер»), group (только явно названный чат или конференция).
Если человек ищет работу, goal = job и role = желаемая должность. Для остальных задач goal = people.
Не домысливай неизвестные поля, оставляй пустыми. terms — до шести дополнительных ключевых слов для поиска по анкете, если есть, иначе пустой массив.
В advice дай один-два коротких практических совета по цели пользователя на русском. Без разметки, ссылок, имён людей или утверждений о найденных контактах и вакансиях.
{data}"#
    ))
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Intent {
    company: String,
    role: String,
    group: String,
    goal: String,
    terms: Vec<String>,
    advice: String,
}

fn parse(bytes: &[u8]) -> Reply<Value> {
    if bytes.len() > MAX_REPLY {
        return Err(INVALID.into());
    }
    let mut reply: Intent = serde_json::from_slice(bytes).map_err(|_| INVALID)?;
    fn clean(value: &mut String, limit: usize) -> Reply<()> {
        *value = value.trim().to_owned();
        if value.chars().count() > limit
            || value.chars().any(|c| {
                c.is_control() || matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
            })
        {
            return Err(INVALID.into());
        }
        Ok(())
    }
    clean(&mut reply.company, 180)?;
    clean(&mut reply.role, 180)?;
    clean(&mut reply.group, 240)?;
    clean(&mut reply.advice, 600)?;
    if !matches!(reply.goal.as_str(), "job" | "people") || reply.terms.len() > 8 {
        return Err(INVALID.into());
    }
    for term in &mut reply.terms {
        clean(term, 80)?;
    }
    reply.terms.retain(|term| !term.is_empty());
    serde_json::to_value(reply).map_err(|_| INVALID.into())
}

fn command(exe: &Path, workdir: &Path) -> Command {
    let mut cmd = Command::new(exe);
    cmd.current_dir(workdir).env_clear();
    // Preserve OS defaults, account discovery and TLS settings. Never take
    // credentials for a separate API integration or an alternate model URL.
    for key in [
        "USERPROFILE",
        "HOME",
        "LOCALAPPDATA",
        "APPDATA",
        "SystemRoot",
        "ProgramFiles",
        "TEMP",
        "TMP",
        "TMPDIR",
        "PATH",
        "USER",
        "USERNAME",
        "LANG",
        "CODEX_HOME",
        "HTTPS_PROXY",
        "HTTP_PROXY",
        "NO_PROXY",
        "SSL_CERT_FILE",
        "SSL_CERT_DIR",
    ] {
        if let Some(value) = env::var_os(key) {
            cmd.env(key, value);
        }
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    cmd.args([
        "exec",
        "--ephemeral",
        "--ignore-user-config",
        "--no-read-memories",
        "--no-subagents",
        "--web-search",
        "disabled",
        "--sandbox",
        "read-only",
        "--skip-git-repo-check",
    ]);
    for feature in [
        "shell_tool",
        "unified_exec",
        "apps",
        "plugins",
        "hooks",
        "browser_use",
        "computer_use",
        "image_generation",
        "view_image",
        "multi_agent_v2",
    ] {
        cmd.args(["--disable", feature]);
    }
    cmd.args(["--color", "never", "--output-schema", "schema.json", "-"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    cmd
}

// Drop kills and reaps a still-running process on every error/cancel path.
struct Process<'a>(&'a Job);
impl Drop for Process<'_> {
    fn drop(&mut self) {
        let process = self
            .0
            .child
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .take();
        if let Some(mut child) = process {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

fn ask(question: &str, previous: Option<&str>, ticket: &Ticket) -> Reply<Value> {
    let input = prompt(question, previous)?;
    ticket.check()?;
    let exe = executable().ok_or(MISSING)?;
    let mut temp = tempfile::Builder::new();
    temp.prefix("contact-query-");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        temp.permissions(fs::Permissions::from_mode(0o700));
    }
    let dir = temp.tempdir().map_err(|_| UNAVAILABLE)?;
    // Only the static schema is written. Neither request nor response is a file.
    fs::write(dir.path().join("schema.json"), schema().to_string()).map_err(|_| UNAVAILABLE)?;
    let _process = Process(ticket);
    let (mut stdin, stdout) = {
        let mut slot = ticket.child.lock().map_err(|_| UNAVAILABLE)?;
        ticket.check()?;
        let child = slot.insert(command(&exe, dir.path()).spawn().map_err(|_| UNAVAILABLE)?);
        (
            child.stdin.take().ok_or(UNAVAILABLE)?,
            child.stdout.take().ok_or(UNAVAILABLE)?,
        )
    };
    let stopped = ticket.clone();
    let io = thread::Builder::new()
        .spawn(move || {
            stopped.check().ok()?;
            stdin.write_all(input.as_bytes()).ok()?;
            drop(stdin);
            let mut bytes = vec![];
            stdout
                .take(MAX_REPLY as u64 + 1)
                .read_to_end(&mut bytes)
                .ok()?;
            Some(bytes)
        })
        .map_err(|_| UNAVAILABLE)?;
    let start = Instant::now();
    loop {
        ticket.check()?;
        if start.elapsed() >= TIMEOUT {
            return Err("Codex не ответил вовремя. Повторите запрос.".into());
        }
        let status = ticket
            .child
            .lock()
            .map_err(|_| UNAVAILABLE)?
            .as_mut()
            .ok_or(UNAVAILABLE)?
            .try_wait()
            .map_err(|_| UNAVAILABLE)?;
        if let Some(status) = status {
            if !status.success() {
                return Err(UNAVAILABLE.into());
            }
            if io.is_finished() {
                let bytes = io.join().ok().flatten().ok_or(UNAVAILABLE)?;
                return parse(&bytes);
            }
        }
        thread::sleep(Duration::from_millis(50));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stale_jobs_never_reach_a_new_session() {
        let assistant = Assistant::default();
        let old = assistant.begin().unwrap();
        assert!(assistant.begin().is_err());
        assistant.cancel();
        assert!(old.check().is_err());
        let fresh = assistant.begin().unwrap();
        assert!(assistant.finish(&old).is_err());
        assert!(assistant.begin().is_err());
        assert!(assistant.finish(&fresh).is_ok());
        assert!(fresh.check().is_ok());
        assert_eq!(ask("проверка", None, &old).unwrap_err(), CANCELLED);
    }

    #[test]
    fn only_query_text_is_allowed_in_stdin() {
        let question = r#"найти "аналитика" --model=other"#;
        let message = prompt(question, Some("Предыдущий запрос")).unwrap();
        let encoded: Value = serde_json::from_str(message.lines().last().unwrap()).unwrap();
        assert_eq!(
            encoded,
            json!({"question":question,"previous":"Предыдущий запрос"})
        );
        assert!(prompt("  ", None).is_err());
        assert!(prompt("отмена\0", None).is_err());
        assert!(prompt("тест", Some(&"я".repeat(1001))).is_err());
        let cmd = command(Path::new("codex"), Path::new("work"));
        let args: Vec<_> = cmd.get_args().map(|arg| arg.to_str().unwrap()).collect();
        assert!(args.contains(&"--ignore-user-config"));
        assert!(args.contains(&"--ephemeral"));
        assert!(args.windows(2).any(|p| p == ["--sandbox", "read-only"]));
        assert!(args.windows(2).any(|p| p == ["--web-search", "disabled"]));
        assert!(args.windows(2).any(|p| p == ["--disable", "shell_tool"]));
        assert_eq!(args.last(), Some(&"-"));
        assert!(!args.join(" ").contains(question));
        assert!(!cmd.get_envs().any(|(key, _)| key == "OPENAI_API_KEY"));
    }

    #[test]
    fn only_bounded_structured_responses_are_accepted() {
        let valid = json!({"company":"Т-Банк", "role":"Дизайнер", "group":"",
            "goal":"job","terms":["UX"],"advice":"Спросите про команду."});
        assert_eq!(parse(valid.to_string().as_bytes()).unwrap(), valid);
        for (field, value) in [
            ("advice", json!("x".repeat(601))),
            ("goal", json!("other")),
            ("path", json!("extra")),
            ("group", json!("x\u{202e}y")),
            ("terms", json!(vec!["x"; 9])),
            ("company", Value::Null),
        ] {
            let mut bad = valid.clone();
            bad[field] = value;
            assert!(parse(bad.to_string().as_bytes()).is_err());
        }
        assert!(parse(&vec![b' '; MAX_REPLY + 1]).is_err());
        assert!(parse(b"{}").is_err());
    }

    #[test]
    #[ignore = "Uses a signed-in Codex CLI and sends only a fixed synthetic question"]
    fn live_codex_job() {
        let response = ask(
            "Хочу устроиться продуктовым дизайнером в Т-Банк",
            None,
            &Ticket::default(),
        )
        .unwrap();
        println!("{response}");
        assert_eq!(response["goal"], "job");
        assert!(!response["company"].as_str().unwrap().is_empty());
        assert!(!response["role"].as_str().unwrap().is_empty());
    }
}
