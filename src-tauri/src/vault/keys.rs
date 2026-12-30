//! Device-bound, independent keys. Opening contacts never fetches the TDLib key.
use super::{io_error, random_bytes, Key, BACKUP, LOCAL};
use std::{fs, path::Path};

#[derive(Clone, Copy)]
pub(super) enum Purpose {
    Contacts,
    Telegram,
}

impl Purpose {
    fn account(self) -> &'static str {
        match self {
            Self::Contacts => "contacts.v1",
            Self::Telegram => "telegram.v1",
        }
    }

    fn has_data(self, dir: &Path) -> Result<bool, String> {
        match self {
            Self::Contacts => Ok(dir.join(LOCAL).try_exists().map_err(io_error)?
                || dir.join(BACKUP).try_exists().map_err(io_error)?),
            Self::Telegram => {
                let path = dir.join("telegram");
                if !path.try_exists().map_err(io_error)? {
                    return Ok(false);
                }
                Ok(fs::read_dir(path).map_err(io_error)?.next().is_some())
            }
        }
    }
}

pub(super) fn get(dir: &Path, purpose: Purpose) -> Result<Key, String> {
    if let Some(key) = platform::read(dir, purpose)? {
        return Ok(key);
    }
    if purpose.has_data(dir)? {
        return Err(match purpose {
            Purpose::Contacts => {
                "Нет ключа к существующей картотеке. Файлы оставлены без изменений."
            }
            Purpose::Telegram => "Нет ключа к существующей сессии Telegram.",
        }
        .into());
    }
    let key = random_bytes::<32>()?;
    // Both the app and MCP can start simultaneously. Only the first create wins.
    platform::create(dir, purpose, &key)?;
    platform::read(dir, purpose)?.ok_or_else(|| "Система не сохранила ключ Contact.".into())
}

fn checked_key(bytes: &[u8]) -> Result<Key, String> {
    let mut key = zeroize::Zeroizing::new([0; 32]);
    if bytes.len() != key.len() {
        return Err("Повреждён системный ключ Contact.".into());
    }
    key.copy_from_slice(bytes);
    Ok(key)
}

#[cfg(windows)]
mod platform {
    use super::super::staged_file;
    use super::*;
    use std::{
        io::{self, Read},
        ptr, slice,
    };
    use windows_sys::Win32::{
        Foundation::LocalFree,
        Security::Cryptography::{
            CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
        },
    };
    use zeroize::{Zeroize, Zeroizing};

    fn path(dir: &Path, purpose: Purpose) -> std::path::PathBuf {
        dir.join(format!("{}.dpapi", purpose.account()))
    }

    pub(super) fn read(dir: &Path, purpose: Purpose) -> Result<Option<Key>, String> {
        let file = match fs::File::open(path(dir, purpose)) {
            Ok(file) => file,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(io_error(e)),
        };
        let mut bytes = Vec::new();
        file.take(65537).read_to_end(&mut bytes).map_err(io_error)?;
        if bytes.is_empty() || bytes.len() > 65536 {
            return Err("Повреждён файл ключа Contact.".into());
        }
        checked_key(&dpapi(&bytes, purpose, false)?).map(Some)
    }

    pub(super) fn create(dir: &Path, purpose: Purpose, key: &Key) -> Result<(), String> {
        let protected = dpapi(&key[..], purpose, true)?;
        match staged_file(dir, &protected)?.persist_noclobber(path(dir, purpose)) {
            Ok(_) => Ok(()),
            Err(e) if e.error.kind() == io::ErrorKind::AlreadyExists => Ok(()),
            Err(e) => Err(io_error(e.error)),
        }
    }

    /// DPAPI uses this Windows account. Bind each blob to its intended purpose
    /// so swapping the two encrypted files cannot substitute one key for the other.
    fn dpapi(input: &[u8], purpose: Purpose, protect: bool) -> Result<Zeroizing<Vec<u8>>, String> {
        fn blob(data: &[u8]) -> CRYPT_INTEGER_BLOB {
            // These are input-only blobs, bounded above by 64 KiB.
            CRYPT_INTEGER_BLOB {
                cbData: data.len() as u32,
                pbData: data.as_ptr().cast_mut(),
            }
        }
        let input = blob(input);
        let entropy = blob(purpose.account().as_bytes());
        let mut out = CRYPT_INTEGER_BLOB {
            cbData: 0,
            pbData: ptr::null_mut(),
        };
        // SAFETY: input and entropy live throughout the call. All optional
        // pointers are null. No CRYPTPROTECT_LOCAL_MACHINE flag is used.
        let ok = unsafe {
            if protect {
                CryptProtectData(
                    &input,
                    ptr::null(),
                    &entropy,
                    ptr::null(),
                    ptr::null(),
                    CRYPTPROTECT_UI_FORBIDDEN,
                    &mut out,
                )
            } else {
                CryptUnprotectData(
                    &input,
                    ptr::null_mut(),
                    &entropy,
                    ptr::null(),
                    ptr::null(),
                    CRYPTPROTECT_UI_FORBIDDEN,
                    &mut out,
                )
            }
        };
        if ok == 0 || out.pbData.is_null() {
            return Err(format!(
                "Windows не открыл ключ Contact: {}",
                io::Error::last_os_error()
            ));
        }
        // SAFETY: a successful DPAPI call owns an output buffer of cbData bytes.
        // Copy it once, wipe that buffer and release it using the required allocator.
        unsafe {
            let buffer = slice::from_raw_parts_mut(out.pbData, out.cbData as usize);
            let result = Zeroizing::new(buffer.to_vec());
            buffer.zeroize();
            LocalFree(out.pbData.cast());
            Ok(result)
        }
    }
}

#[cfg(target_os = "macos")]
mod platform {
    use super::*;
    use security_framework::os::macos::keychain::SecKeychain;

    const SERVICE: &str = "Contact Desktop";
    const ITEM_NOT_FOUND: i32 = -25300;
    const DUPLICATE_ITEM: i32 = -25299;

    fn keychain() -> Result<SecKeychain, String> {
        SecKeychain::default().map_err(|e| format!("Связка ключей macOS недоступна: {e}"))
    }

    pub(super) fn read(_: &Path, purpose: Purpose) -> Result<Option<Key>, String> {
        match keychain()?.find_generic_password(SERVICE, purpose.account()) {
            Ok((password, _)) => checked_key(password.as_ref()).map(Some),
            Err(e) if e.code() == ITEM_NOT_FOUND => Ok(None),
            Err(e) => Err(format!(
                "Не удалось прочитать ключ Contact из Связки ключей: {e}"
            )),
        }
    }

    pub(super) fn create(_: &Path, purpose: Purpose, key: &Key) -> Result<(), String> {
        match keychain()?.add_generic_password(SERVICE, purpose.account(), &key[..]) {
            Ok(()) => Ok(()),
            Err(e) if e.code() == DUPLICATE_ITEM => Ok(()),
            Err(e) => Err(format!(
                "Не удалось сохранить ключ Contact в Связке ключей: {e}"
            )),
        }
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
mod platform {
    use super::*;

    pub(super) fn read(_: &Path, _: Purpose) -> Result<Option<Key>, String> {
        Err("Для защищённого хранилища нужны Windows или macOS.".into())
    }

    pub(super) fn create(_: &Path, _: Purpose, _: &Key) -> Result<(), String> {
        Err("Недоступно системное хранилище ключей.".into())
    }
}
