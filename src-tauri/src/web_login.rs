//! Standalone official WebK. This window owns its sign-in. No DOM bridge,
//! token handoff or Telegram account information crosses into Contact.
use crate::{Reply, Session, LOCKED};
use tauri::{
    webview::NewWindowResponse, AppHandle, Manager, State, Url, WebviewUrl, WebviewWindowBuilder,
};

pub(super) const ADDRESS: &str = "https://web.telegram.org/k/";
pub(super) const LABEL: &str = "telegram-web";
const UNAVAILABLE: &str = "Не удалось открыть Telegram Web в окне Contact.";

fn allowed(url: &Url) -> bool {
    url.scheme() == "https"
        && url.host_str() == Some("web.telegram.org")
        && url.username().is_empty()
        && url.password().is_none()
        && url.port().is_none()
        && matches!(url.path(), "/k/" | "/k" | "/a/" | "/a" | "/")
}

pub(super) fn dismiss(app: &AppHandle) -> bool {
    if let Some(window) = app.get_webview_window(LABEL) {
        return window.destroy().or_else(|_| window.hide()).is_ok();
    }
    true
}

#[tauri::command]
pub async fn telegram_web(app: AppHandle, session: State<'_, Session>) -> Reply<()> {
    drop(session.guard()?);
    // Window creation can wait for the UI thread on Windows. Never hold the
    // session mutex during a window operation.
    let window = if let Some(existing) = app.get_webview_window(LABEL) {
        existing
    } else {
        let url = Url::parse(ADDRESS).map_err(|_| UNAVAILABLE)?;
        WebviewWindowBuilder::new(&app, LABEL, WebviewUrl::External(url))
            .title("Telegram Web · web.telegram.org")
            .inner_size(940., 730.)
            .min_inner_size(400., 510.)
            .center()
            .visible(false)
            .profile_identifier(*b"contact-webk-v01")
            .devtools(false)
            .on_navigation(allowed)
            .on_new_window(|_, _| NewWindowResponse::Deny)
            .on_download(|_, _| false)
            .build()
            .map_err(|_| UNAVAILABLE)?
    };
    if session.guard().is_err()
        || !app
            .get_webview_window("main")
            .is_some_and(|w| w.is_visible().unwrap_or(false))
    {
        dismiss(&app);
        return Err(LOCKED.into());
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
