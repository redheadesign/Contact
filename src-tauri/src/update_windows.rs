//! Windows x64 updates. The caller authenticates the manifest and ZIP in memory.
//! Keep the executable path used by Tauri's restart intact. No helper or installer.
use std::{
    fs::{self, File, OpenOptions},
    io::{self, Cursor, Read, Seek, SeekFrom},
    os::windows::{ffi::OsStrExt, fs::MetadataExt},
    path::{Path, PathBuf},
    thread,
    time::Duration,
};
use windows_sys::Win32::Storage::FileSystem::{ReplaceFileW, FILE_ATTRIBUTE_REPARSE_POINT};

// Commit the executable last. No archive-supplied path is ever passed to the OS.
const FILES: [&str; 3] = ["WebView2Loader.dll", "tdlib/tdjson.dll", "contact.exe"];
const MAX_FILE: u64 = 160 * 1024 * 1024;
const PREFIX: &str = ".contact-update-";
const RANDOM_LEN: usize = 20;
const MARKER: &str = ".contact-cleanup-v1";

fn app_dir() -> io::Result<PathBuf> {
    // Same cached, canonical path as tauri::process::restart, even after ReplaceFileW.
    let exe = tauri::utils::platform::current_exe()?;
    if !exe
        .file_name()
        .and_then(|s| s.to_str())
        .is_some_and(|s| s.eq_ignore_ascii_case("contact.exe"))
    {
        return Err(io::Error::other("Неизвестный исполняемый файл Contact"));
    }
    Ok(exe.parent().unwrap().to_owned())
}

fn ordinary(path: &Path, directory: bool) -> bool {
    fs::symlink_metadata(path).is_ok_and(|meta| {
        meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT == 0
            && if directory {
                meta.is_dir()
            } else {
                meta.is_file()
            }
    })
}

fn destinations(root: &Path) -> [PathBuf; 3] {
    [
        root.join(FILES[0]),
        root.join("tdlib").join("tdjson.dll"),
        root.join(FILES[2]),
    ]
}

fn validate_image(file: &mut File, dll: bool) -> io::Result<()> {
    let mut dos = [0; 64];
    file.rewind()?;
    file.read_exact(&mut dos)?;
    let offset = u32::from_le_bytes(dos[60..].try_into().unwrap());
    file.seek(SeekFrom::Start(offset.into()))?;
    let mut pe = [0; 26];
    file.read_exact(&mut pe)?;
    let is_dll = u16::from_le_bytes([pe[22], pe[23]]) & 0x2000 != 0;
    if &dos[..2] != b"MZ"
        || offset < 64
        || &pe[..6] != b"PE\0\0\x64\x86"
        || pe[24..26] != [0x0b, 0x02]
        || is_dll != dll
    {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "Ожидается бинарный файл Windows x64",
        ));
    }
    Ok(())
}

fn unpack(bytes: &[u8], stage: &Path) -> io::Result<()> {
    let mut zip = zip::ZipArchive::new(Cursor::new(bytes))?;
    let invalid = || io::Error::new(io::ErrorKind::InvalidData, "Неверный состав обновления");
    if zip.len() != FILES.len() || zip.has_overlapping_files()? {
        return Err(invalid());
    }
    for (i, name) in FILES.iter().enumerate() {
        let entry = zip.by_name(name)?;
        let size = entry.size();
        if entry.name_raw() != name.as_bytes() || !entry.is_file() || size > MAX_FILE {
            return Err(invalid());
        }
        let mut output = OpenOptions::new()
            .create_new(true)
            .read(true)
            .write(true)
            .open(stage.join(format!("new-{i}")))?;
        if io::copy(&mut entry.take(size + 1), &mut output)? != size {
            return Err(invalid());
        }
        validate_image(&mut output, name.ends_with(".dll"))?;
        output.sync_all()?;
    }
    Ok(())
}

fn replace(current: &Path, next: &Path, backup: &Path) -> io::Result<()> {
    let wide = |path: &Path| {
        path.as_os_str()
            .encode_wide()
            .chain([0])
            .collect::<Vec<_>>()
    };
    let (current, next, backup) = (wide(current), wide(next), wide(backup));
    // SAFETY: Three NUL-terminated UTF-16 paths live for the duration of this call.
    // Unlike deleting or overwriting a running image, a replace with a backup
    // allows the old process (including an open MCP session) to keep its image.
    let ok = unsafe {
        ReplaceFileW(
            current.as_ptr(),
            next.as_ptr(),
            backup.as_ptr(),
            0,
            std::ptr::null(),
            std::ptr::null(),
        )
    };
    if ok == 0 {
        Err(io::Error::last_os_error())
    } else {
        Ok(())
    }
}

fn deploy(root: &Path, bytes: &[u8]) -> Result<(), String> {
    let targets = destinations(root);
    if !ordinary(root, true)
        || !ordinary(&root.join("tdlib"), true)
        || targets.iter().any(|file| !ordinary(file, false))
    {
        return Err("Не найдены штатные файлы Contact для Windows.".into());
    }
    let temp = tempfile::Builder::new()
        .prefix(PREFIX)
        .rand_bytes(RANDOM_LEN)
        .tempdir_in(root)
        .map_err(|_| "Нет доступа на запись в папку Contact.")?;
    // Reserve the cleanup marker up front, even if extraction fills the drive.
    // A crash during extraction leaves no backups and can be cleaned on launch.
    File::create_new(temp.path().join(MARKER))
        .map_err(|_| "Не удалось подготовить папку обновления.")?;
    unpack(bytes, temp.path()).map_err(|e| format!("Не удалось распаковать обновление. {e}"))?;

    // Never let TempDir drop the only backup after a partial failure.
    let stage = temp.keep();
    let mut result = Ok(());
    for (i, target) in targets.iter().enumerate() {
        if let Err(e) = replace(
            target,
            &stage.join(format!("new-{i}")),
            &stage.join(format!("old-{i}")),
        ) {
            // ERROR_UNABLE_TO_MOVE_REPLACEMENT_2 can leave a backup even for
            // the failed call. Restore it too, before undoing previous swaps.
            let mut restored = true;
            for n in (0..=i).rev() {
                let old = stage.join(format!("old-{n}"));
                if n != i || old.try_exists().unwrap_or(true) {
                    restored &= fs::rename(old, &targets[n]).is_ok();
                }
            }
            if !restored {
                // Leave these files for manual recovery.
                let _ = fs::remove_file(stage.join(MARKER));
                return Err(format!(
                    "Не удалось восстановить все файлы. Резервные копии в {}",
                    stage.display()
                ));
            }
            result = Err(format!(
                "Не удалось заменить {}. Закройте другие процессы Contact и MCP и повторите. {e}",
                FILES[i]
            ));
            break;
        }
    }
    discard(&stage);
    result
}

pub fn apply(bytes: &[u8]) -> Result<(), String> {
    deploy(&app_dir().map_err(|e| e.to_string())?, bytes)
}

#[cfg(test)]
pub fn verify_package(bytes: &[u8]) {
    // Test the production archive in isolation without running it.
    let root = tempfile::tempdir().unwrap();
    fs::create_dir(root.path().join("tdlib")).unwrap();
    for path in destinations(root.path()) {
        fs::write(path, b"old version").unwrap();
    }
    let other = root.path().join("user.json");
    fs::write(&other, b"keep").unwrap();
    deploy(root.path(), bytes).unwrap();
    assert!(leftovers(root.path()).is_empty());
    assert_eq!(fs::read(other).unwrap(), b"keep");
    for path in destinations(root.path()) {
        assert!(path.metadata().unwrap().len() > 1024);
    }
}

// Return true only if Windows still holds one of our files. Never recursively
// remove directories, follow a junction, or trust a path from another file.
fn discard(stage: &Path) -> bool {
    let marker = stage.join(MARKER);
    if !ordinary(stage, true) || !ordinary(&marker, false) {
        return false;
    }
    // A backup alongside the still-staged EXE indicates an interrupted
    // transaction. Never delete recovery files or run binaries found on disk.
    if stage.join("new-2").try_exists().unwrap_or(true)
        && (0..FILES.len()).any(|i| stage.join(format!("old-{i}")).try_exists().unwrap_or(true))
    {
        return false;
    }
    let mut retry = false;
    for i in 0..FILES.len() {
        for prefix in ["old", "new"] {
            let path = stage.join(format!("{prefix}-{i}"));
            if ordinary(&path, false) && fs::remove_file(path).is_err() {
                retry = true;
            }
        }
    }
    if !retry && fs::remove_file(marker).is_ok() {
        let _ = fs::remove_dir(stage);
    }
    retry
}

fn leftovers(root: &Path) -> Vec<PathBuf> {
    let Ok(items) = fs::read_dir(root) else {
        return Vec::new();
    };
    items
        .flatten()
        .filter(|item| {
            item.file_name()
                .to_str()
                .and_then(|name| name.strip_prefix(PREFIX))
                .is_some_and(|s| {
                    s.len() == RANDOM_LEN && s.bytes().all(|c| c.is_ascii_alphanumeric())
                })
        })
        .map(|item| item.path())
        .collect()
}

#[cfg(any(contact_debug, test))]
// An in-place signed ZIP update does not rerun NSIS. Keep the existing
// current-user uninstall entry accurate without creating keys or touching
// another installation, a portable checkout or a newer version.
fn stale_registration(
    root: &Path,
    icon: &str,
    uninstall: &str,
    previous: &str,
    current: &str,
) -> bool {
    let (Ok(before), Ok(after)) = (
        crate::updates::version_for(previous, true),
        crate::updates::version_for(current, true),
    ) else {
        return false;
    };
    let matches = |value: &str, name: &str| {
        let path = value
            .strip_prefix('"')
            .and_then(|v| v.strip_suffix('"'))
            .unwrap_or(value);
        let target = root.join(name);
        let Some(expected) = target.to_str() else {
            return false;
        };
        expected
            .strip_prefix(r"\\?\")
            .unwrap_or(expected)
            .eq_ignore_ascii_case(path)
    };
    before < after && matches(icon, "contact.exe") && matches(uninstall, "uninstall.exe")
}

#[cfg(contact_debug)]
fn refresh_installed_version(root: &Path) -> io::Result<()> {
    use winreg::{
        enums::{HKEY_CURRENT_USER, KEY_QUERY_VALUE, KEY_SET_VALUE},
        RegKey,
    };
    if !ordinary(root, true) || !ordinary(&root.join("uninstall.exe"), false) {
        return Ok(());
    }
    let entry = RegKey::predef(HKEY_CURRENT_USER).open_subkey_with_flags(
        r"Software\Microsoft\Windows\CurrentVersion\Uninstall\Contact",
        KEY_QUERY_VALUE | KEY_SET_VALUE,
    )?;
    if entry.get_value::<String, _>("DisplayName")? != "Contact"
        || entry.get_value::<String, _>("MainBinaryName")? != "contact.exe"
    {
        return Ok(());
    }
    let version = env!("CARGO_PKG_VERSION");
    if stale_registration(
        root,
        &entry.get_value::<String, _>("DisplayIcon")?,
        &entry.get_value::<String, _>("UninstallString")?,
        &entry.get_value::<String, _>("DisplayVersion")?,
        version,
    ) {
        entry.set_value("DisplayVersion", &version)?;
    }
    Ok(())
}

pub fn cleanup() {
    let Ok(root) = app_dir() else { return };
    #[cfg(contact_debug)]
    let _ = refresh_installed_version(&root);
    let mut pending = leftovers(&root);
    if pending.is_empty() {
        return;
    }
    // The restarted GUI may appear before the old GUI exits. A long-lived
    // MCP process can keep the old executable mapped until its session closes.
    let _ = thread::Builder::new()
        .name("update-cleanup".into())
        .spawn(move || {
            pending.retain(|p| discard(p));
            for secs in [1, 5, 30].into_iter().chain(std::iter::repeat(300)) {
                if pending.is_empty() {
                    break;
                }
                thread::sleep(Duration::from_secs(secs));
                pending.retain(|p| discard(p));
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{io::Write, os::windows::fs::OpenOptionsExt};
    use windows_sys::Win32::Storage::FileSystem::FILE_SHARE_READ;

    #[test]
    fn only_refresh_older_debug_display_version_for_the_exact_installation() {
        let root = Path::new(r"\\?\C:\Apps\Contact");
        let icon = r#""C:\Apps\Contact\contact.exe""#;
        let exe = r"C:\Apps\Contact\uninstall.exe";
        let stale = |path: &str, uninstaller: &str, old: &str| {
            stale_registration(root, path, uninstaller, old, "1.7.0-debug.10")
        };
        assert!(stale(icon, exe, "1.7.0-debug.9"));
        for old in ["1.7.0-debug.10", "1.7.0-debug.11", "1.6.1", "invalid"] {
            assert!(!stale(icon, exe, old));
        }
        assert!(!stale(icon, r"C:\Other\uninstall.exe", "1.7.0-debug.9"));
        assert!(!stale(r"C:\Other\Contact.exe", exe, "1.7.0-debug.9"));
        assert!(!stale(icon, &format!("{exe} /S"), "1.7.0-debug.9"));
    }

    use zip::write::SimpleFileOptions;

    fn image(dll: bool, tag: u8) -> Vec<u8> {
        // Inert PE header fixtures. No fixture is ever executed.
        let mut bytes = vec![0u8; 128];
        bytes[..2].copy_from_slice(b"MZ");
        bytes[60] = 64;
        bytes[64..70].copy_from_slice(b"PE\0\0\x64\x86");
        bytes[87] = if dll { 0x20 } else { 0 };
        bytes[88..90].copy_from_slice(&[0x0b, 0x02]);
        bytes[127] = tag;
        bytes
    }

    fn archive(names: &[&str]) -> Vec<u8> {
        let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
        for name in names {
            zip.start_file(name, SimpleFileOptions::default()).unwrap();
            zip.write_all(&image(name.ends_with(".dll"), 2)).unwrap();
        }
        zip.finish().unwrap().into_inner()
    }

    fn fixture() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("tdlib")).unwrap();
        for path in destinations(dir.path()) {
            fs::write(&path, image(path.extension().unwrap() == "dll", 1)).unwrap();
        }
        fs::write(dir.path().join("user.json"), b"keep").unwrap();
        dir
    }

    fn check(root: &Path, tag: u8) {
        for path in destinations(root) {
            assert_eq!(
                fs::read(&path).unwrap(),
                image(path.extension().unwrap() == "dll", tag)
            );
        }
        assert_eq!(fs::read(root.join("user.json")).unwrap(), b"keep");
        assert!(leftovers(root).is_empty());
    }

    #[test]
    fn replaces_three_files_and_removes_staging() {
        let dir = fixture();
        deploy(dir.path(), &archive(&FILES)).unwrap();
        check(dir.path(), 2);
    }

    #[test]
    fn malformed_packages_leave_old_app_intact() {
        let dir = fixture();
        for bytes in [
            vec![1, 2, 3],
            archive(&FILES[1..]),
            archive(&[FILES[0], FILES[1], FILES[2], "other"]),
            archive(&[FILES[0], FILES[1], "../user.json"]),
        ] {
            assert!(deploy(dir.path(), &bytes).is_err());
            check(dir.path(), 1);
        }
        let mut file = tempfile::tempfile().unwrap();
        file.write_all(&image(false, 2)).unwrap();
        assert!(validate_image(&mut file, true).is_err());
        file.seek(SeekFrom::Start(68)).unwrap();
        file.write_all(&[0x4c, 1]).unwrap();
        assert!(validate_image(&mut file, false).is_err());
    }

    #[test]
    fn locked_executable_rolls_back_both_dlls() {
        let dir = fixture();
        let locked = OpenOptions::new()
            .read(true)
            .share_mode(FILE_SHARE_READ)
            .open(dir.path().join("contact.exe"))
            .unwrap();
        let err = deploy(dir.path(), &archive(&FILES)).unwrap_err();
        assert!(err.contains("contact.exe"), "{err}");
        drop(locked);
        check(dir.path(), 1);
    }

    #[test]
    fn cleanup_retries_busy_backups_and_preserves_unrelated_files() {
        let dir = fixture();
        let stage = dir
            .path()
            .join(format!("{PREFIX}{}", "x".repeat(RANDOM_LEN)));
        fs::create_dir(&stage).unwrap();
        let backup = stage.join("old-2");
        fs::write(&backup, b"old").unwrap();
        assert_eq!(leftovers(dir.path()), [stage.clone()]);
        assert!(!discard(&stage)); // No marker means a potential recovery directory.
        assert!(backup.exists());
        File::create_new(stage.join(MARKER)).unwrap();
        fs::write(stage.join("new-2"), b"pending").unwrap();
        assert!(!discard(&stage)); // A swap was interrupted, preserve both versions.
        assert!(backup.exists());
        fs::remove_file(stage.join("new-2")).unwrap();
        fs::write(stage.join("unrelated"), b"preserve").unwrap();
        let locked = OpenOptions::new()
            .read(true)
            .share_mode(FILE_SHARE_READ)
            .open(&backup)
            .unwrap();
        assert!(discard(&stage));
        drop(locked);
        assert!(!discard(&stage));
        assert!(!backup.exists());
        assert!(!stage.join(MARKER).exists());
        assert_eq!(fs::read(stage.join("unrelated")).unwrap(), b"preserve");
    }
}
