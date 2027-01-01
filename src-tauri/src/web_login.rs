//! WebK handles its own sign-in. Only web_members reads requested data.
//! The remote window has no Contact IPC permissions.
use crate::{Reply, Session, LOCKED};
use tauri::{
    webview::NewWindowResponse, AppHandle, Manager, State, Url, WebviewUrl, WebviewWindowBuilder,
};

pub(super) const ADDRESS: &str = "https://web.telegram.org/k/";
pub(super) const LABEL: &str = "telegram-web";
// Opening a person or a group is independent of the picker and the worker
// pool. Reusing the picker's document would invalidate a live profile run.
const VIEWER: &str = "telegram-peer";
const UNAVAILABLE: &str = "Не удалось открыть Telegram Web в окне Contact.";

pub(super) fn allowed(url: &Url) -> bool {
    url.scheme() == "https"
        && url.host_str() == Some("web.telegram.org")
        && url.username().is_empty()
        && url.password().is_none()
        && url.port().is_none()
        && matches!(url.path(), "/k/" | "/k" | "/a/" | "/a" | "/")
}

pub(super) fn dismiss(app: &AppHandle) -> bool {
    crate::web_members::reset(app);
    let mut closed = crate::web_members::close_readers(app);
    for label in [LABEL, VIEWER] {
        if let Some(window) = app.get_webview_window(label) {
            closed &= window.destroy().or_else(|_| window.hide()).is_ok();
        }
    }
    closed
}

// Use the original Web K browsing profile. No session data is read, copied
// or supplied by Contact. Background readers never display a login prompt.
pub(super) fn build_webk(app: &AppHandle, label: &str, url: Url) -> Reply<tauri::WebviewWindow> {
    WebviewWindowBuilder::new(app, label, WebviewUrl::External(url))
        .title("Telegram Web · web.telegram.org")
        .inner_size(940., 730.)
        .min_inner_size(400., 510.)
        .center()
        .visible(false)
        .focused(false)
        .profile_identifier(*b"contact-webk-v01")
        .devtools(false)
        .on_navigation(allowed)
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .on_download(|_, _| false)
        .build()
        .map_err(|_| UNAVAILABLE.into())
}

#[tauri::command]
pub async fn telegram_web(app: AppHandle, session: State<'_, Session>) -> Reply<()> {
    open(app, session, None, true)
}

// Keep the ordinary Web K window and its origin restrictions. A returning
// user stays in Contact. Only explicit login, folder or peer actions show it.
#[tauri::command]
pub async fn telegram_web_background(app: AppHandle, session: State<'_, Session>) -> Reply<()> {
    open(app, session, None, false)
}

#[tauri::command]
pub async fn telegram_web_hide(app: AppHandle, session: State<'_, Session>) -> Reply<()> {
    drop(session.guard()?);
    if let Some(window) = app.get_webview_window(LABEL) {
        window.hide().map_err(|_| UNAVAILABLE)?;
    }
    Ok(())
}

#[tauri::command]
pub async fn telegram_web_person(
    app: AppHandle,
    session: State<'_, Session>,
    id: String,
) -> Reply<()> {
    if !crate::web_members::numeric_id(&id) {
        return Err("Не удалось открыть профиль.".into());
    }
    open(app, session, Some(id), true)
}

fn group_peer(id: &str) -> bool {
    id.strip_prefix('-')
        .is_some_and(crate::web_members::numeric_id)
}

// Use the original Web K peer ID even for a private group. No invite links,
// public usernames, or guesses based on a conference name.
#[tauri::command]
pub async fn telegram_web_group(
    app: AppHandle,
    session: State<'_, Session>,
    id: String,
    broadcast: Option<bool>,
) -> Reply<()> {
    if !group_peer(&id) {
        return Err("Не удалось открыть общий чат.".into());
    }
    drop(session.guard()?);
    #[cfg(windows)]
    if broadcast == Some(true) && crate::links::open_channel(&id).await? {
        return Ok(());
    }
    #[cfg(not(windows))]
    let _ = broadcast;
    open(app, session, Some(id), true)
}

fn open(
    app: AppHandle,
    session: State<'_, Session>,
    peer: Option<String>,
    show: bool,
) -> Reply<()> {
    drop(session.guard()?);
    let mut url = Url::parse(ADDRESS).map_err(|_| UNAVAILABLE)?;
    url.set_fragment(peer.as_deref());
    // Window creation can wait for the UI thread on Windows. Never hold the
    // session mutex during a window operation.
    let label = if peer.is_some() { VIEWER } else { LABEL };
    let window = if let Some(existing) = app.get_webview_window(label) {
        if peer.is_some() {
            existing.navigate(url).map_err(|_| UNAVAILABLE)?;
        }
        existing
    } else if label == VIEWER {
        build_webk(&app, VIEWER, url)?
    } else {
        crate::web_members::reset(&app);
        let new_window = build_webk(&app, LABEL, url)?;
        let handle = app.clone();
        new_window.on_window_event(move |event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                crate::web_members::reset(&handle);
            }
        });
        new_window
    };
    if session.guard().is_err()
        || !app
            .get_webview_window("main")
            .is_some_and(|w| w.is_visible().unwrap_or(false))
    {
        dismiss(&app);
        return Err(LOCKED.into());
    }
    if !show {
        return window.hide().map_err(|_| UNAVAILABLE.into());
    }
    window.show().map_err(|_| UNAVAILABLE)?;
    let _ = window.unminimize();
    let _ = window.set_focus();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn groups_accept_only_a_negative_peer_id() {
        assert!(group_peer("-12345678"));
        for id in [
            "1234",
            "-0",
            "-01",
            "--1",
            "-2?x",
            "-4/4",
            "-4503599627370496",
            "https://t.me/abc",
        ] {
            assert!(!group_peer(id));
        }
    }
    #[test]
    fn only_the_official_telegram_web_client_can_navigate() {
        for s in [
            ADDRESS,
            "https://web.telegram.org/k/#-123",
            "https://web.telegram.org/a/",
        ] {
            assert!(allowed(&Url::parse(s).unwrap()));
        }
        for s in [
            "http://web.telegram.org/k/",
            "https://web.telegram.org.invalid/k/",
            "https://user@web.telegram.org/k/",
            "https://web.telegram.org:8443/k/",
            "https://web.telegram.org/file/",
            "https://t.me/username",
            "tauri://localhost/",
            "https://tauri.localhost/",
            "file:///test",
        ] {
            assert!(!allowed(&Url::parse(s).unwrap()), "{s}");
        }
    }
}
