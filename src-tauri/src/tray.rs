use crate::updates::Updater;
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager, RunEvent, WindowEvent,
};

const TRAY: &str = "contact";
const OPEN: &str = "contact.open";
const QUIT: &str = "contact.quit";

pub fn show(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        #[cfg(target_os = "macos")]
        let _ = app.show();
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

pub fn setup(app: &AppHandle) -> tauri::Result<()> {
    let Some(icon) = app.default_window_icon() else {
        return Ok(());
    };
    let open = MenuItem::with_id(app, OPEN, "Открыть Contact", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, QUIT, "Выйти", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &quit])?;
    TrayIconBuilder::with_id(TRAY)
        .icon(icon.clone())
        .tooltip("Contact")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            OPEN => show(app),
            QUIT if app.state::<Updater>().installing() => show(app),
            QUIT => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if matches!(
                event,
                TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                }
            ) {
                show(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

#[derive(Debug, PartialEq, Eq)]
enum Close {
    Window,
    Wait,
    Hide,
    Quit,
}

fn close_action(label: &str, installing: bool, has_tray: bool) -> Close {
    match (label, installing, has_tray) {
        ("main", true, _) => Close::Wait,
        ("main", false, true) => Close::Hide,
        ("main", false, false) => Close::Quit,
        _ => Close::Window,
    }
}

fn hide(app: &AppHandle) -> bool {
    if !crate::web_login::dismiss(app) {
        return false;
    }
    app.get_webview_window("main")
        .is_some_and(|window| window.hide().is_ok())
}

pub fn handle(app: &AppHandle, event: RunEvent) {
    match event {
        RunEvent::WindowEvent {
            label,
            event: WindowEvent::CloseRequested { api, .. },
            ..
        } => {
            let action = close_action(
                &label,
                app.state::<Updater>().installing(),
                app.tray_by_id(TRAY).is_some(),
            );
            if action == Close::Window {
                return;
            }
            api.prevent_close();
            if action == Close::Wait || (action == Close::Hide && hide(app)) {
                return;
            }
            // A missing icon or failed hide must never strand a background process.
            app.exit(0);
        }
        RunEvent::ExitRequested { code, api, .. }
            if code != Some(tauri::RESTART_EXIT_CODE) && app.state::<Updater>().installing() =>
        {
            api.prevent_exit();
        }
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { .. } => show(app),
        RunEvent::Exit => {
            #[cfg(contact_debug)]
            crate::timings::flush(true);
            app.state::<crate::assistant::Assistant>().cancel();
            crate::telegram::shutdown();
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_recoverable_main_window_hides() {
        assert_eq!(close_action("main", false, true), Close::Hide);
        assert_eq!(close_action("main", false, false), Close::Quit);
        for tray in [true, false] {
            assert_eq!(close_action("main", true, tray), Close::Wait);
            for installing in [true, false] {
                assert_eq!(
                    close_action("telegram-web", installing, tray),
                    Close::Window
                );
            }
        }
    }
}
