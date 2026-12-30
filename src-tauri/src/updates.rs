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
    json!({"version": VERSION, "automatic": doc["autoUpdate"].as_bool().unwrap_or(true)})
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

fn stable(s: &str) -> Reply<Version> {
    let v = Version::parse(s).map_err(|_| INVALID)?;
    if !v.pre.is_empty() || !v.build.is_empty() || v.to_string() != s {
        return Err(INVALID.into());
    }
    Ok(v)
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
    stable(version)?;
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
fn release_tag(location: &str) -> Reply<Option<String>> {
    if location == RELEASES || location == format!("{RELEASES}/") {
        return Ok(None);
    }
    let raw = location
        .strip_prefix(&format!("{RELEASES}/tag/v"))
        .ok_or(INVALID)?;
    Ok((stable(raw)? > stable(VERSION)?).then(|| raw.to_owned()))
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

fn check(state: &Updater) -> Reply<Option<String>> {
    let mut pending = state.pending.try_lock().map_err(|_| BUSY)?;
    let http = client()?;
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
    let Some(version) = release_tag(tag)? else {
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
fn install(app: &tauri::AppHandle, version: &str) -> Reply<()> {
    let state = app.state::<Updater>();
    let pending = state.pending.try_lock().map_err(|_| BUSY)?;
    let m = pending
        .as_ref()
        .filter(|m| m.version == version)
        .ok_or("Проверьте обновления ещё раз.")?;
    if stable(&m.version)? <= stable(VERSION)? {
        return Err(INVALID.into());
    }
    let bytes = fetch(&client()?, &m.version, &m.asset, m.size)?;
    verify_zip(m, &bytes)?;
    let session = app.state::<Session>();
    let _guard = session.guard()?;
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
) -> Reply<()> {
    drop(session.guard()?);
    let state = app.state::<Updater>();
    if state.installing.swap(true, Ordering::AcqRel) {
        return Err(BUSY.into());
    }
    let handle = app.clone();
    let result = tauri::async_runtime::spawn_blocking(move || install(&handle, &version))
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
        let response = http
            .get(format!("{RELEASES}/latest"))
            .header("Cache-Control", "no-cache")
            .send()
            .unwrap();
        assert_eq!(
            response.headers().get(LOCATION).unwrap().to_str().unwrap(),
            format!("{RELEASES}/tag/v{VERSION}")
        );
        assert!(check(&Updater::default()).unwrap().is_none());
        for target in [
            "Contact-windows-x86_64",
            "Contact-macos-aarch64",
            "Contact-macos-x86_64",
        ] {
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
