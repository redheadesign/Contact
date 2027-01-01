//! Public releases only. No account, telemetry, user data or executable URLs from the webview.
use crate::{Reply, Session};
use base64::{engine::general_purpose::STANDARD, Engine};
use minisign_verify::{PublicKey, Signature};
use reqwest::{blocking::Client, header::LOCATION, redirect::Policy, Url};
use semver::Version;
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    io::Read,
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    time::Duration,
};
use tauri::{Manager, State};

#[cfg(target_os = "macos")]
use crate::update_macos as platform;
#[cfg(windows)]
use crate::update_windows as platform;
#[cfg(all(windows, target_arch = "x86_64"))]
const TARGET: &str = "Contact-windows-x86_64";
#[cfg(all(target_os = "macos", target_arch = "aarch64"))]
const TARGET: &str = "Contact-macos-aarch64";
#[cfg(all(target_os = "macos", target_arch = "x86_64"))]
const TARGET: &str = "Contact-macos-x86_64";
#[cfg(not(any(
    all(windows, target_arch = "x86_64"),
    all(
        target_os = "macos",
        any(target_arch = "aarch64", target_arch = "x86_64")
    )
)))]
const TARGET: &str = "";
const RELEASES: &str = "https://github.com/redheadesign/Contact/releases";
const VERSION: &str = env!("CARGO_PKG_VERSION");
const INVALID: &str = "Обновление не прошло проверку. Файлы Contact не изменены.";
const OFFLINE: &str = "GitHub недоступен. Проверьте соединение и повторите попытку.";
const BUSY: &str = "Обновление уже выполняется.";
const LIMIT: u64 = 160 * 1024 * 1024;

#[derive(Default)]
pub struct Updater {
    pending: Mutex<Option<Manifest>>,
    installing: AtomicBool,
}
impl Updater {
    pub fn installing(&self) -> bool {
        self.installing.load(Ordering::Acquire)
    }
}

pub fn cleanup() {
    #[cfg(any(windows, target_os = "macos"))]
    platform::cleanup();
}

pub fn info(doc: &Value) -> Value {
    #[cfg(contact_debug)]
    let unattended = crate::debug::opted_in();
    #[cfg(not(contact_debug))]
    let unattended = false;
    json!({"version": VERSION, "automatic": doc["autoUpdate"].as_bool().unwrap_or(true),
        "debug":cfg!(contact_debug),"unattended":unattended})
}

#[tauri::command]
pub async fn update_automatic(session: State<'_, Session>, enabled: bool) -> Reply<()> {
    let _guard = session.guard()?;
    let mut doc = crate::vault::load()?;
    if doc["data"].is_null() {
        doc["data"] = json!({"contacts":[], "deleted":{}});
    }
    doc["autoUpdate"] = json!(enabled);
    crate::vault::save(&doc)
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Manifest {
    version: String,
    asset: String,
    size: u64,
    sha256: String,
}

// The stable updater still consumes only /latest. Diagnostic builds look
// exclusively for public, signed Windows Debug pre-releases. Tags and assets
// are matched locally; GitHub metadata can never supply an executable URL.
pub(crate) fn version_for(s: &str, debug: bool) -> Reply<Version> {
    let v = Version::parse(s).map_err(|_| INVALID)?;
    let allowed = if debug {
        v.pre.as_str().strip_prefix("debug.").is_some_and(|n| {
            n.len() <= 9
                && !n.starts_with('0')
                && n.parse::<u32>().is_ok_and(|p| p.to_string() == n)
        })
    } else {
        v.pre.is_empty()
    };
    if !allowed || !v.build.is_empty() || v.to_string() != s {
        return Err(INVALID.into());
    }
    Ok(v)
}

fn current_channel(s: &str) -> Reply<Version> {
    version_for(s, cfg!(contact_debug))
}

#[cfg(any(contact_debug, test))]
fn newest_debug(releases: &[Value]) -> Option<Version> {
    releases
        .iter()
        .filter_map(|release| {
            if release["draft"] != false || release["prerelease"] != true {
                return None;
            }
            let version =
                version_for(release["tag_name"].as_str()?.strip_prefix('v')?, true).ok()?;
            let files = release["assets"].as_array()?;
            for ext in ["json", "json.sig", "zip"] {
                let wants = format!("Contact-windows-x86_64.{ext}");
                if files
                    .iter()
                    .filter(|a| a["name"] == wants && a["state"] == "uploaded")
                    .count()
                    != 1
                {
                    return None;
                }
            }
            Some(version)
        })
        .max()
}

#[cfg(contact_debug)]
fn published_debug(http: &Client) -> Reply<Option<Version>> {
    const INDEX: &str = "https://api.github.com/repos/redheadesign/Contact/releases?per_page=20";
    let response = http
        .get(INDEX)
        .header("Accept", "application/vnd.github+json")
        .header("Cache-Control", "no-cache")
        .send()
        .map_err(|_| OFFLINE)?
        .error_for_status()
        .map_err(|_| OFFLINE)?;
    let mut buffer = Vec::new();
    const MAX: u64 = 2 * 1024 * 1024;
    response
        .take(MAX + 1)
        .read_to_end(&mut buffer)
        .map_err(|_| OFFLINE)?;
    if buffer.len() as u64 > MAX {
        return Err(INVALID.into());
    }
    let releases: Vec<Value> = serde_json::from_slice(&buffer).map_err(|_| INVALID)?;
    Ok(newest_debug(&releases))
}

#[cfg(contact_debug)]
fn resolve_update(http: &Client) -> Reply<Option<String>> {
    let installed = current_channel(VERSION)?;
    Ok(published_debug(http)?
        .filter(|v| v > &installed)
        .map(|v| v.to_string()))
}

#[cfg(contact_debug)]
pub fn debug_check() -> Value {
    let result = check(&Updater::default());
    match result {
        Ok(next) => json!({"version":VERSION,"outcome":"Ok","update":next}),
        Err(_) => json!({"version":VERSION,"outcome":"Unavailable"}),
    }
}

fn decoded(input: &[u8]) -> Reply<String> {
    let encoded = std::str::from_utf8(input).map_err(|_| INVALID)?.trim();
    String::from_utf8(STANDARD.decode(encoded).map_err(|_| INVALID)?).map_err(|_| INVALID.into())
}

fn signed(bytes: &[u8], signature: &[u8], target: &str, version: &str) -> Reply<Manifest> {
    let key = PublicKey::decode(&decoded(include_bytes!("../update.pub"))?).map_err(|_| INVALID)?;
    let sig = Signature::decode(&decoded(signature)?).map_err(|_| INVALID)?;
    key.verify(bytes, &sig, false).map_err(|_| INVALID)?;
    let manifest: Manifest = serde_json::from_slice(bytes).map_err(|_| INVALID)?;
    current_channel(version)?;
    if manifest.version != version
        || target.is_empty()
        || manifest.asset != format!("{target}.zip")
        || !(1..=LIMIT).contains(&manifest.size)
        || manifest.sha256.len() != 64
        || !manifest.sha256.bytes().all(|c| c.is_ascii_hexdigit())
    {
        return Err(INVALID.into());
    }
    Ok(manifest)
}
fn verify_zip(m: &Manifest, bytes: &[u8]) -> Reply<()> {
    if m.size != bytes.len() as u64 || format!("{:x}", Sha256::digest(bytes)) != m.sha256 {
        return Err(INVALID.into());
    }
    Ok(())
}

fn client() -> Reply<Client> {
    Client::builder()
        .user_agent("Contact-Desktop-Updater")
        .https_only(true)
        .redirect(Policy::none())
        .connect_timeout(Duration::from_secs(8))
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|_| OFFLINE.into())
}
#[cfg(not(contact_debug))]
fn release_tag(location: &str) -> Reply<Option<String>> {
    if location == RELEASES || location == format!("{RELEASES}/") {
        return Ok(None);
    }
    let raw = location
        .strip_prefix(&format!("{RELEASES}/tag/v"))
        .ok_or(INVALID)?;
    Ok((current_channel(raw)? > current_channel(VERSION)?).then(|| raw.to_owned()))
}
fn asset_url(raw: &str) -> Reply<Url> {
    let url = Url::parse(raw).map_err(|_| INVALID)?;
    if url.scheme() != "https"
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
        || !matches!(
            url.host_str(),
            Some(
                "release-assets.githubusercontent.com"
                    | "objects.githubusercontent.com"
                    | "github-releases.githubusercontent.com"
            )
        )
    {
        return Err(INVALID.into());
    }
    Ok(url)
}
fn fetch(http: &Client, version: &str, name: &str, max: u64) -> Reply<Vec<u8>> {
    let timeout = Duration::from_secs(if max > 65536 { 180 } else { 20 });
    let mut response = http
        .get(format!("{RELEASES}/download/v{version}/{name}"))
        .timeout(timeout)
        .send()
        .map_err(|_| OFFLINE)?;
    if response.status().is_redirection() {
        let raw = response
            .headers()
            .get(LOCATION)
            .and_then(|v| v.to_str().ok())
            .ok_or(INVALID)?;
        response = http
            .get(asset_url(raw)?)
            .timeout(timeout)
            .send()
            .map_err(|_| OFFLINE)?;
    }
    if !response.status().is_success() {
        return Err("Не удалось загрузить файлы выпуска с GitHub. Повторите позже.".into());
    }
    if response.content_length().is_some_and(|n| n > max) {
        return Err(INVALID.into());
    }
    let mut bytes = Vec::new();
    response
        .take(max + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| OFFLINE)?;
    if bytes.len() as u64 > max {
        return Err(INVALID.into());
    }
    Ok(bytes)
}

#[cfg(not(contact_debug))]
fn resolve_update(http: &Client) -> Reply<Option<String>> {
    let response = http
        .get(format!("{RELEASES}/latest"))
        .header("Cache-Control", "no-cache")
        .send()
        .map_err(|_| OFFLINE)?;
    if !response.status().is_redirection() {
        return Err(OFFLINE.into());
    }
    let tag = response
        .headers()
        .get(LOCATION)
        .and_then(|v| v.to_str().ok())
        .ok_or(INVALID)?;
    release_tag(tag)
}

fn check(state: &Updater) -> Reply<Option<String>> {
    let mut pending = state.pending.try_lock().map_err(|_| BUSY)?;
    let http = client()?;
    let Some(version) = resolve_update(&http)? else {
        *pending = None;
        return Ok(None);
    };
    if pending.as_ref().is_some_and(|m| m.version == version) {
        return Ok(Some(version));
    }
    *pending = None;
    let data = fetch(&http, &version, &format!("{TARGET}.json"), 16384)?;
    let signature = fetch(&http, &version, &format!("{TARGET}.json.sig"), 8192)?;
    *pending = Some(signed(&data, &signature, TARGET, &version)?);
    Ok(Some(version))
}

#[tauri::command]
pub async fn update_check(
    app: tauri::AppHandle,
    session: State<'_, Session>,
) -> Reply<Option<String>> {
    drop(session.guard()?);
    tauri::async_runtime::spawn_blocking(move || check(&app.state::<Updater>()))
        .await
        .map_err(|_| OFFLINE)?
}
#[tauri::command]
pub async fn update_idle(app: tauri::AppHandle, session: State<'_, Session>) -> Reply<bool> {
    drop(session.guard()?);
    Ok(check_background(&app, true).is_ok())
}
fn check_background(app: &tauri::AppHandle, background: bool) -> Reply<()> {
    if !background {
        return Ok(());
    }
    #[cfg(contact_debug)]
    if crate::debug::in_tray(app) {
        return Ok(());
    }
    let _ = app;
    Err("Автообновление отложено.".into())
}
fn install(app: &tauri::AppHandle, version: &str, background: bool) -> Reply<()> {
    check_background(app, background)?;
    let state = app.state::<Updater>();
    let pending = state.pending.try_lock().map_err(|_| BUSY)?;
    let m = pending
        .as_ref()
        .filter(|m| m.version == version)
        .ok_or("Проверьте обновления ещё раз.")?;
    if current_channel(&m.version)? <= current_channel(VERSION)? {
        return Err(INVALID.into());
    }
    let bytes = fetch(&client()?, &m.version, &m.asset, m.size)?;
    verify_zip(m, &bytes)?;
    check_background(app, background)?;
    let session = app.state::<Session>();
    let _guard = session.guard()?;
    if background && crate::vault::load()?["autoUpdate"] == false {
        return Err("Автообновление выключено.".into());
    }
    #[cfg(any(windows, target_os = "macos"))]
    {
        platform::apply(&bytes)
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    Err("Платформа не поддерживается.".into())
}
#[tauri::command]
pub async fn update_install(
    app: tauri::AppHandle,
    session: State<'_, Session>,
    version: String,
    background: Option<bool>,
) -> Reply<()> {
    drop(session.guard()?);
    let state = app.state::<Updater>();
    if state.installing.swap(true, Ordering::AcqRel) {
        return Err(BUSY.into());
    }
    let handle = app.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        install(&handle, &version, background.unwrap_or(false))
    })
    .await
    .unwrap_or_else(|_| Err("Не удалось установить обновление.".into()));
    if result.is_ok() {
        app.request_restart();
    } else {
        state.installing.store(false, Ordering::Release);
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn debug_channel_is_opt_in_and_never_uses_an_old_stable() {
        let row = |tag: &str| {
            json!({"tag_name":tag,"prerelease":true,"draft":false,"assets":[
                {"name":"Contact-windows-x86_64.zip","state":"uploaded"},
                {"name":"Contact-windows-x86_64.json","state":"uploaded"},
                {"name":"Contact-windows-x86_64.json.sig","state":"uploaded"}
            ]})
        };
        let mut incomplete = row("v9.0.0-debug.1");
        incomplete["assets"][2]["state"] = json!("new");
        let mut draft = row("v9.1.0-debug.1");
        draft["draft"] = json!(true);
        let mut release = row("v9.2.0-debug.1");
        release["prerelease"] = json!(false);
        assert!(newest_debug(&[draft, incomplete, release, row("v9.3.0")]).is_none());
        for v in [
            "1.0.0",
            "1.0.0-debug",
            "1.0.0-debug.1+build",
            "1.0.0-debug.01",
            "1.0.0-debug.0",
            "1.0.0-debug.1000000000",
            "1.0.0-debug.3/extra",
            "1.0.0-other.1",
        ] {
            assert!(version_for(v, true).is_err());
        }
        let current = version_for("1.0.0-debug.2", true).unwrap();
        assert!(version_for("1.0.0-debug.2", false).is_err());
        assert_eq!(
            newest_debug(&[
                row("v1.0.0-debug.2"),
                row("v1.0.0-debug.10"),
                row("v1.0.0-debug.3")
            ]),
            Some(version_for("1.0.0-debug.10", true).unwrap())
        );
        assert!(version_for("1.0.0-debug.10", true).unwrap() > current);
    }
    #[cfg(not(contact_debug))]
    #[test]
    fn accept_only_stable_upgrades() {
        let tag = |v: &str| release_tag(&format!("{RELEASES}/tag/{v}"));
        assert_eq!(tag("v9999.0.0").unwrap().as_deref(), Some("9999.0.0"));
        assert_eq!(tag(&format!("v{VERSION}")).unwrap(), None);
        assert!(tag("v0.0.1").unwrap().is_none());
        for v in ["v2.0.0-rc.1", "v2.0.0+build", "v2.0.0/../x", "v2", "main"] {
            assert!(tag(v).is_err());
        }
        assert!(release_tag("https://example.org/tag/v9.0.0").is_err());
    }
    #[test]
    fn check_trust_boundaries() {
        assert!(asset_url("https://release-assets.githubusercontent.com/artifact?id=12").is_ok());
        for url in [
            "http://release-assets.githubusercontent.com/a",
            "https://example.com",
            "https://objects.githubusercontent.com.example.org",
            "https://user@objects.githubusercontent.com/a",
            "https://objects.githubusercontent.com:8080/a",
        ] {
            assert!(asset_url(url).is_err());
        }
        assert!(signed(b"{}", b"ZmFrZQ==", TARGET, VERSION).is_err());
        assert_eq!(info(&json!({}))["automatic"], true);
        assert_eq!(info(&json!({"autoUpdate":false}))["automatic"], false);
    }

    #[test]
    #[ignore = "network check after publication, no installation"]
    fn verify_published_release() {
        let http = client().unwrap();
        #[cfg(contact_debug)]
        assert_eq!(
            published_debug(&http).unwrap().unwrap().to_string(),
            VERSION
        );
        #[cfg(not(contact_debug))]
        let response = http
            .get(format!("{RELEASES}/latest"))
            .header("Cache-Control", "no-cache")
            .send()
            .unwrap();
        #[cfg(not(contact_debug))]
        assert_eq!(
            response.headers().get(LOCATION).unwrap().to_str().unwrap(),
            format!("{RELEASES}/tag/v{VERSION}")
        );
        assert!(check(&Updater::default()).unwrap().is_none());
        #[cfg(contact_debug)]
        let platforms = ["Contact-windows-x86_64"];
        #[cfg(not(contact_debug))]
        let platforms = [
            "Contact-windows-x86_64",
            "Contact-macos-aarch64",
            "Contact-macos-x86_64",
        ];
        for target in platforms {
            let data = fetch(&http, VERSION, &format!("{target}.json"), 16384).unwrap();
            let sig = fetch(&http, VERSION, &format!("{target}.json.sig"), 8192).unwrap();
            let m = signed(&data, &sig, target, VERSION).unwrap();
            let bytes = fetch(&http, VERSION, &m.asset, m.size).unwrap();
            verify_zip(&m, &bytes).unwrap();
            println!("{target} verified");
        }
    }

    #[test]
    #[ignore = "requires a locally signed candidate"]
    fn verify_release_artifact() {
        let path =
            std::path::PathBuf::from(std::env::var_os("CONTACT_MANIFEST_PATH").expect("manifest"));
        let target = path.file_stem().unwrap().to_str().unwrap();
        assert!(matches!(
            target,
            "Contact-windows-x86_64" | "Contact-macos-aarch64" | "Contact-macos-x86_64"
        ));
        let mut bytes = std::fs::read(&path).unwrap();
        let sig = std::fs::read(path.with_extension("json.sig")).unwrap();
        let m = signed(&bytes, &sig, target, VERSION).unwrap();
        assert!(signed(&bytes, &sig, "wrong-platform", VERSION).is_err());
        assert!(signed(&bytes, &sig, target, "0.0.0").is_err());
        bytes.push(b' ');
        assert!(signed(&bytes, &sig, target, VERSION).is_err());
        let mut zip = std::fs::read(path.with_extension("zip")).unwrap();
        verify_zip(&m, &zip).unwrap();
        #[cfg(windows)]
        if target == "Contact-windows-x86_64" {
            crate::update_windows::verify_package(&zip);
        }
        zip[0] ^= 1;
        assert!(verify_zip(&m, &zip).is_err());
    }
}
