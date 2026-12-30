//! Replace the signed application in place. The caller has already checked the
//! release manifest's signature, version, architecture, digest and byte count.
//! Nothing in this module touches Application Support or the user's Downloads.

use std::path::Path;

const BUNDLE: &str = "Contact.app";
const EXECUTABLE: &str = "Contents/MacOS/contact";
const STAGE: &str = ".app.contact.local.update-";
const SUFFIX_LEN: usize = 16;
#[cfg(target_os = "macos")]
const LOCATION_ERROR: &str =
    "Перенесите Contact.app в папку «Программы» на Mac и запустите оттуда.";

fn bundle_from_exe(exe: &Path) -> Option<&Path> {
    let app = exe.ancestors().nth(3)?;
    if !exe.is_absolute()
        || !exe.ends_with("Contact.app/Contents/MacOS/contact")
        || app.starts_with("/Volumes")
        || app
            .components()
            .any(|c| c.as_os_str() == "AppTranslocation")
    {
        return None;
    }
    Some(app)
}

fn is_stage_name(name: &str) -> bool {
    name.strip_prefix(STAGE).is_some_and(|suffix| {
        suffix.len() == SUFFIX_LEN && suffix.bytes().all(|c| c.is_ascii_alphanumeric())
    })
}

#[derive(Debug, PartialEq)]
enum Failure {
    Unchanged,
    RolledBack,
    PreserveBackup,
}

fn activate(mut swap: impl FnMut() -> bool, verify: impl FnOnce() -> bool) -> Result<(), Failure> {
    if !swap() {
        return Err(Failure::Unchanged);
    }
    if !verify() {
        return Err(if swap() {
            Failure::RolledBack
        } else {
            Failure::PreserveBackup
        });
    }
    Ok(())
}

#[cfg(target_os = "macos")]
pub use platform::{apply, cleanup};

#[cfg(target_os = "macos")]
mod platform {
    use super::*;
    use std::{
        ffi::{c_char, CString},
        fs,
        io::{Seek, Write},
        os::unix::{
            ffi::OsStrExt,
            fs::{MetadataExt, PermissionsExt},
        },
        path::PathBuf,
        process::{Command, Stdio},
    };

    const MARKER: &str = ".contact-staging-v1";
    const INVALID: &str =
        "Не удалось проверить приложение из обновления. Текущая версия сохранена.";
    const WRITE_ERROR: &str =
        "Не удалось подготовить обновление. Проверьте свободное место и права на папку приложения.";
    const TD_LIB: &str = "Contents/Resources/tdlib/libtdjson.dylib";

    // Darwin <sys/stdio.h>, available since macOS 10.12. An unsupported
    // filesystem fails the swap rather than exposing a partially moved bundle.
    unsafe extern "C" {
        fn renamex_np(from: *const c_char, to: *const c_char, flags: u32) -> i32;
        fn geteuid() -> u32;
    }

    fn swap_paths(app: &Path, candidate: &Path) -> bool {
        const RENAME_SWAP: u32 = 0x0000_0002;
        let (Ok(a), Ok(b)) = (
            CString::new(app.as_os_str().as_bytes()),
            CString::new(candidate.as_os_str().as_bytes()),
        ) else {
            return false;
        };
        // SAFETY: both paths are live, NUL-terminated C strings. No ownership
        // is transferred. A second swap restores the previous application.
        unsafe { renamex_np(a.as_ptr(), b.as_ptr(), RENAME_SWAP) == 0 }
    }

    fn installed() -> Option<PathBuf> {
        let exe = std::env::current_exe().ok()?.canonicalize().ok()?;
        bundle_from_exe(&exe).map(Path::to_owned)
    }

    fn plain_file(path: &Path) -> bool {
        path.is_file() && path.canonicalize().is_ok_and(|p| p == path)
    }

    fn verify(app: &Path) -> bool {
        let plist = app.join("Contents/Info.plist");
        let exe = app.join(EXECUTABLE);
        if !plain_file(&plist)
            || !plain_file(&exe)
            || !plain_file(&app.join(TD_LIB))
            || !exe.metadata().is_ok_and(|m| m.mode() & 0o111 != 0)
        {
            return false;
        }
        let Ok(output) = Command::new("/usr/bin/plutil")
            .args(["-convert", "json", "-o", "-", "--"])
            .arg(plist)
            .output()
        else {
            return false;
        };
        let Ok(info) = serde_json::from_slice::<serde_json::Value>(&output.stdout) else {
            return false;
        };
        output.status.success()
            && info["CFBundleIdentifier"] == crate::APP_ID
            && info["CFBundleExecutable"] == "contact"
            && Command::new("/usr/bin/codesign")
                .args(["--verify", "--deep", "--strict"])
                .arg(app)
                .output()
                .is_ok_and(|o| o.status.success())
    }

    fn extract(bytes: &[u8], stage: &Path) -> Result<PathBuf, String> {
        // ditto reads the signed ZIP from an anonymous, seekable file. It
        // disappears on descriptor close, even if extraction is interrupted.
        let mut archive = tempfile::tempfile_in(stage).map_err(|_| WRITE_ERROR)?;
        archive.write_all(bytes).map_err(|_| WRITE_ERROR)?;
        archive.rewind().map_err(|_| WRITE_ERROR)?;
        let extracted = Command::new("/usr/bin/ditto")
            .args(["-x", "-k", "-"])
            .arg(stage)
            .stdin(Stdio::from(archive))
            .output()
            .map_err(|_| WRITE_ERROR)?;
        if !extracted.status.success() {
            return Err(INVALID.into());
        }
        Ok(stage.join(BUNDLE))
    }

    pub fn apply(bytes: &[u8]) -> Result<(), String> {
        let app = installed().ok_or(LOCATION_ERROR)?;
        let parent = app.parent().ok_or(LOCATION_ERROR)?;
        let stage = tempfile::Builder::new()
            .prefix(STAGE)
            .rand_bytes(SUFFIX_LEN)
            .permissions(fs::Permissions::from_mode(0o700))
            .tempdir_in(parent)
            .map_err(|_| WRITE_ERROR)?;
        let marker = stage.path().join(MARKER);
        let name = stage.path().file_name().ok_or(WRITE_ERROR)?.as_bytes();
        fs::write(&marker, name).map_err(|_| WRITE_ERROR)?;
        let candidate = extract(bytes, stage.path())?;
        if !verify(&candidate) {
            return Err(INVALID.into());
        }

        match activate(|| swap_paths(&app, &candidate), || verify(&app)) {
            Ok(()) => Ok(()),
            Err(Failure::Unchanged) => Err(WRITE_ERROR.into()),
            Err(Failure::RolledBack) => Err(INVALID.into()),
            Err(Failure::PreserveBackup) => {
                // Never let TempDir or the startup sweep discard the sole
                // good copy. A retained directory has no cleanup marker.
                let keep = stage.keep();
                let _ = fs::remove_file(marker);
                Err(format!(
                    "Не удалось вернуть предыдущую версию. Её копия сохранена в {}.",
                    keep.display()
                ))
            }
        }
        // TempDir removes the extracted app on failure or the old bundle on
        // success. cleanup() retries interrupted deletions on the next launch.
    }

    pub fn cleanup() {
        let Some(app) = installed() else { return };
        let Some(parent) = app.parent() else { return };
        let Ok(entries) = fs::read_dir(parent) else {
            return;
        };
        // SAFETY: geteuid has no arguments or preconditions.
        let uid = unsafe { geteuid() };
        for item in entries.flatten() {
            let name = item.file_name();
            if !name.to_str().is_some_and(is_stage_name) {
                continue;
            }
            let dir = item.path();
            let marker = dir.join(MARKER);
            let owned = dir
                .symlink_metadata()
                .is_ok_and(|m| m.is_dir() && m.uid() == uid && m.mode() & 0o077 == 0);
            if owned
                && marker.symlink_metadata().is_ok_and(|m| {
                    m.is_file() && m.uid() == uid && m.len() == name.as_bytes().len() as u64
                })
                && fs::read(&marker).is_ok_and(|b| b.as_slice() == name.as_bytes())
            {
                // A power loss between swapping and verifying can leave the
                // only intact copy in staging. Keep it if this bundle is bad.
                if !verify(&app) {
                    return;
                }
                let _ = fs::remove_dir_all(dir);
            }
        }
    }

    #[test]
    fn ditto_and_atomic_swap_round_trip() {
        let root = tempfile::tempdir().unwrap();
        let app = root.path().join(BUNDLE);
        let archive = root.path().join("release.zip");
        let stage = tempfile::tempdir_in(root.path()).unwrap();
        fs::create_dir_all(app.join("Contents/MacOS")).unwrap();
        fs::write(app.join(EXECUTABLE), b"new").unwrap();
        assert!(Command::new("/usr/bin/ditto")
            .args(["-c", "-k", "--keepParent"])
            .arg(&app)
            .arg(&archive)
            .status()
            .unwrap()
            .success());
        fs::write(app.join(EXECUTABLE), b"old").unwrap();
        let package = extract(&fs::read(archive).unwrap(), stage.path()).unwrap();
        assert!(swap_paths(&app, &package));
        assert_eq!(fs::read(app.join(EXECUTABLE)).unwrap(), b"new");
        assert!(swap_paths(&app, &package));
        assert_eq!(fs::read(app.join(EXECUTABLE)).unwrap(), b"old");
        assert!(!verify(&package));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_real_bundle_layout_is_eligible() {
        let root = std::env::current_dir().unwrap();
        let app = root.join(BUNDLE);
        assert_eq!(bundle_from_exe(&app.join(EXECUTABLE)), Some(app.as_path()));
        assert!(bundle_from_exe(&root.join("target/release/contact")).is_none());
        assert!(bundle_from_exe(&root.join("Other.app").join(EXECUTABLE)).is_none());
        assert!(bundle_from_exe(
            &root
                .join("AppTranslocation/A")
                .join(BUNDLE)
                .join(EXECUTABLE)
        )
        .is_none());
        assert!(bundle_from_exe(Path::new(
            "/Volumes/Contact/Contact.app/Contents/MacOS/contact"
        ))
        .is_none());
    }

    #[test]
    fn cleanup_requires_an_exact_randomized_name() {
        assert!(is_stage_name(&format!("{STAGE}0123456789aBcDeF")));
        for bad in [
            "Contact.app",
            STAGE,
            ".app.contact.local.update-0123456789aBcDeF.old",
            "Downloads",
        ] {
            assert!(!is_stage_name(bad));
        }
    }

    #[test]
    fn swap_or_rollback_has_a_distinct_recovery_path() {
        assert_eq!(activate(|| false, || panic!()), Err(Failure::Unchanged));
        assert_eq!(activate(|| true, || true), Ok(()));
        let mut calls = 0;
        assert_eq!(
            activate(
                || {
                    calls += 1;
                    true
                },
                || false
            ),
            Err(Failure::RolledBack)
        );
        assert_eq!(calls, 2);
        let mut attempts = [true, false].into_iter();
        assert_eq!(
            activate(|| attempts.next().unwrap(), || false),
            Err(Failure::PreserveBackup)
        );
    }
}
