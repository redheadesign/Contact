//! Only validated Telegram identifiers cross the WebView boundary. Do not
//! accept a URL, a program name, optional actions, or a command line.
use crate::Reply;

#[derive(Debug, PartialEq, Eq)]
enum Route {
    Telegram(String, String),
    Web(&'static str),
}

fn numeric(s: &str, max: u64) -> bool {
    s.len() <= 16
        && !s.starts_with('0')
        && s.bytes().all(|c| c.is_ascii_digit())
        && s.parse::<u64>().is_ok_and(|n| n > 0 && n <= max)
}

fn route(target: &str) -> Option<Route> {
    let web = match target {
        "api" => Some("https://my.telegram.org/apps"),
        "telegram-web" => Some(crate::web_login::ADDRESS),
        "terms" => Some("https://telegram.org/tos/content-licensing"),
        _ => None,
    };
    if let Some(url) = web {
        return Some(Route::Web(url));
    }
    if let Some(value) = target.strip_prefix("post:") {
        let (channel, post) = value.split_once(':')?;
        return (numeric(channel, (1 << 52) - 1) && numeric(post, i32::MAX as u64)).then(|| {
            Route::Telegram(
                format!("tg://privatepost?channel={channel}&post={post}"),
                format!("https://t.me/c/{channel}/{post}"),
            )
        });
    }
    let name = target.strip_prefix('@')?;
    if !(3..=32).contains(&name.len())
        || !name.as_bytes()[0].is_ascii_alphabetic()
        || !name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
    {
        return None;
    }
    Some(Route::Telegram(
        format!("tg://resolve?domain={name}"),
        format!("https://t.me/{name}"),
    ))
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Opened {
    Desktop,
    Browser,
}

#[derive(Debug)]
enum ShellError {
    Missing,
    Failed,
}

// Ask the OS directly. explorer.exe and shell scripts can report success when
// the actual protocol has no handler. Do not start a second app after cancel.
#[cfg(windows)]
fn desktop(url: &str) -> Result<(), ShellError> {
    use windows_sys::Win32::{
        Foundation::{
            GetLastError, ERROR_FILE_NOT_FOUND, ERROR_NO_ASSOCIATION, ERROR_PATH_NOT_FOUND,
        },
        System::Com::{
            CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE,
        },
        UI::Shell::{ShellExecuteExW, SEE_MASK_FLAG_NO_UI, SEE_MASK_NOASYNC, SHELLEXECUTEINFOW},
    };
    let uri: Vec<u16> = url.encode_utf16().chain([0]).collect();
    let mut execute = SHELLEXECUTEINFOW {
        cbSize: std::mem::size_of::<SHELLEXECUTEINFOW>() as u32,
        fMask: SEE_MASK_FLAG_NO_UI | SEE_MASK_NOASYNC,
        lpFile: uri.as_ptr(),
        nShow: 1, // SW_SHOWNORMAL
        ..Default::default()
    };
    // SAFETY: this is a dedicated thread. uri remains valid and NUL-terminated
    // until the call returns. No parameters or handles are passed to the target.
    unsafe {
        if CoInitializeEx(
            std::ptr::null(),
            (COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) as u32,
        ) < 0
        {
            return Err(ShellError::Failed);
        }
        let ok = ShellExecuteExW(&mut execute) != 0;
        let error = GetLastError();
        CoUninitialize();
        if ok {
            Ok(())
        } else {
            Err(match error {
                ERROR_NO_ASSOCIATION | ERROR_FILE_NOT_FOUND | ERROR_PATH_NOT_FOUND => {
                    ShellError::Missing
                }
                _ => ShellError::Failed,
            })
        }
    }
}

#[cfg(not(windows))]
fn desktop(url: &str) -> Result<(), ShellError> {
    tauri_plugin_opener::open_url(url, None::<String>).map_err(|_| ShellError::Missing)
}

fn dispatch(
    target: &str,
    app: impl FnOnce(&str) -> Result<(), ShellError>,
    browser: impl FnOnce(&str) -> Result<(), ()>,
) -> Reply<Opened> {
    let failed = "Не удалось открыть ссылку.";
    let plan = route(target).ok_or("Недопустимая ссылка Telegram.")?;
    let fallback = match &plan {
        Route::Web(url) => *url,
        Route::Telegram(uri, url) => match app(uri) {
            Ok(()) => return Ok(Opened::Desktop),
            Err(ShellError::Missing) => url.as_str(),
            Err(ShellError::Failed) => return Err(failed.into()),
        },
    };
    browser(fallback)
        .map(|_| Opened::Browser)
        .map_err(|_| failed.into())
}

pub(crate) fn launch(target: &str) -> Reply<Opened> {
    #[cfg(contact_debug)]
    let _timer = crate::timings::watch(crate::timings::Stage::OpenLink);
    dispatch(target, desktop, |url| {
        tauri_plugin_opener::open_url(url, None::<String>).map_err(|_| ())
    })
}

// The Windows shell wants an STA, even if an async runtime worker
// was previously initialized for a different apartment.
async fn on_shell<T: Send + 'static>(work: impl FnOnce() -> Reply<T> + Send + 'static) -> Reply<T> {
    let (sender, receiver) = tokio::sync::oneshot::channel();
    std::thread::Builder::new()
        .name("contact-link".into())
        .spawn(move || {
            let _ = sender.send(work());
        })
        .map_err(|_| "Не удалось открыть ссылку.")?;
    receiver.await.map_err(|_| "Не удалось открыть ссылку.")?
}

#[tauri::command]
pub async fn link(target: String) -> Reply<()> {
    on_shell(move || launch(&target).map(|_| ())).await
}

// Desktop's ResolvePrivatePost accepts a channel without a message.
// Use this only for known channels. A Web K group ID alone cannot
// distinguish ordinary groups from supergroups.
#[cfg(windows)]
pub(crate) async fn open_channel(peer: &str) -> Reply<bool> {
    let channel = peer
        .strip_prefix('-')
        .filter(|id| numeric(id, (1 << 52) - 1))
        .ok_or("Недопустимый канал.")?;
    let uri = format!("tg://privatepost?channel={channel}");
    on_shell(move || {
        #[cfg(contact_debug)]
        let _timer = crate::timings::watch(crate::timings::Stage::OpenLink);
        match desktop(&uri) {
            Ok(()) => Ok(true),
            Err(ShellError::Missing) => Ok(false),
            Err(ShellError::Failed) => Err("Не удалось открыть канал.".into()),
        }
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn desktop_first_without_double_open() {
        for (target, uri, web) in [
            (
                "@Design_01",
                "tg://resolve?domain=Design_01",
                "https://t.me/Design_01",
            ),
            (
                "post:1234567890:42",
                "tg://privatepost?channel=1234567890&post=42",
                "https://t.me/c/1234567890/42",
            ),
        ] {
            assert_eq!(
                dispatch(
                    target,
                    |url| {
                        assert_eq!(url, uri);
                        Ok(())
                    },
                    |_| panic!()
                )
                .unwrap(),
                Opened::Desktop
            );
            assert_eq!(
                dispatch(
                    target,
                    |_| Err(ShellError::Missing),
                    |url| {
                        assert_eq!(url, web);
                        Ok(())
                    }
                )
                .unwrap(),
                Opened::Browser
            );
            assert!(dispatch(target, |_| Err(ShellError::Failed), |_| panic!()).is_err());
        }
        for target in ["terms", "telegram-web", "api"] {
            assert_eq!(
                dispatch(
                    target,
                    |_| panic!(),
                    |url| {
                        assert!(url.starts_with("https://"));
                        Ok(())
                    }
                )
                .unwrap(),
                Opened::Browser
            );
        }
    }
    #[test]
    fn no_other_actions_or_identifiers() {
        for bad in [
            "post:0:2",
            "post:-1001:2",
            "post:1:0",
            "post:1:+4",
            "post:1:1:2",
            "post:1:2&x=3",
            "post:1:2147483648",
            "post:4503599627370496:1",
            "post:99:001",
            "file:///x",
            "https://t.me/example",
            "tg://login?token=abc",
            "@",
            "@10k",
            "@abc?start=x",
            "@foo&profile",
            "@hi",
            "@a_b\u{0}foo",
            "@Юзер",
            "@foo/3",
        ] {
            assert!(dispatch(bad, |_| panic!(), |_| panic!()).is_err());
        }
    }
}
