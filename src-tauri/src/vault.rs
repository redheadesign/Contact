//! Local storage and password-protected transfers have distinct, authenticated
//! file formats. Neither local key is ever included in a transfer.
mod keys;

use aes_gcm::{
    aead::{Aead, Payload},
    Aes256Gcm, KeyInit, Nonce,
};
use argon2::{Algorithm, Argon2, Params, Version};
use base64::{engine::general_purpose::STANDARD, Engine};
use rand::{rngs::OsRng, RngCore};
use serde_json::Value;
use std::{
    fs::{self, File},
    io::{self, Read, Write},
    path::{Path, PathBuf},
    sync::OnceLock,
};
use tempfile::NamedTempFile;
use zeroize::Zeroizing;

const LOCAL: &str = "contacts.vault";
const BACKUP: &str = "contacts.before-import.vault";
const LOCAL_V1: &[u8; 8] = b"CTLOCAL\x01";
const TRANSFER_V1: &[u8; 8] = b"CONTACT\x01";
const SALT_LEN: usize = 16;
const NONCE_LEN: usize = 12;
const TAG_LEN: usize = 16;
const MAX_JSON: usize = 128 * 1024 * 1024;
const LOCAL_ERROR: &str = "Не удалось открыть картотеку. Проверьте ключ и целостность файла.";
const IMPORT_ERROR: &str = "Неверный пароль или файл повреждён.";
type Key = Zeroizing<[u8; 32]>;

static DIRECTORY: OnceLock<PathBuf> = OnceLock::new();

pub fn init(dir: PathBuf) -> Result<(), String> {
    fs::create_dir_all(&dir).map_err(io_error)?;
    if DIRECTORY.get_or_init(|| dir.clone()) != &dir {
        return Err("Хранилище уже открыто в другой папке.".into());
    }
    Ok(())
}

fn directory() -> Result<&'static Path, String> {
    DIRECTORY
        .get()
        .map(PathBuf::as_path)
        .ok_or_else(|| "Хранилище ещё не открыто.".into())
}

/// TDLib's JSON interface expects the database key as a base64-encoded byte string.
pub fn tg_key() -> Result<String, String> {
    let key = keys::get(directory()?, keys::Purpose::Telegram)?;
    Ok(STANDARD.encode(&key[..]))
}

pub fn load() -> Result<Value, String> {
    read_contacts(directory()?)
}

fn read_contacts(dir: &Path) -> Result<Value, String> {
    let Some(bytes) = read_local(dir)? else {
        return Ok(serde_json::json!({}));
    };
    let key = keys::get(dir, keys::Purpose::Contacts)?;
    let plain = decrypt(&bytes, LOCAL_V1, &key, LOCAL_ERROR)?;
    serde_json::from_slice(&plain).map_err(|_| LOCAL_ERROR.into())
}

pub fn save(data: &Value) -> Result<(), String> {
    store_contacts(directory()?, data)
}

fn store_contacts(dir: &Path, data: &Value) -> Result<(), String> {
    let key = keys::get(dir, keys::Purpose::Contacts)?;
    if let Some(old) = read_local(dir)? {
        // A replaced key or a corrupt file must never turn into a silent reset.
        decrypt(&old, LOCAL_V1, &key, LOCAL_ERROR)?;
    }
    let bytes = encrypt(data, LOCAL_V1, &key)?;
    write_atomic(&dir.join(LOCAL), &bytes)
}

/// Keep the last pre-import snapshot under the same OS-protected key.
pub fn backup() -> Result<(), String> {
    snapshot(directory()?)
}

fn snapshot(dir: &Path) -> Result<(), String> {
    if let Some(bytes) = read_local(dir)? {
        let key = keys::get(dir, keys::Purpose::Contacts)?;
        decrypt(&bytes, LOCAL_V1, &key, LOCAL_ERROR)?;
        write_atomic(&dir.join(BACKUP), &bytes)?;
    }
    Ok(())
}

fn read_local(dir: &Path) -> Result<Option<Vec<u8>>, String> {
    let file = match File::open(dir.join(LOCAL)) {
        Ok(file) => file,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(io_error(e)),
    };
    let limit = LOCAL_V1.len() + NONCE_LEN + MAX_JSON + TAG_LEN;
    let mut bytes = Vec::new();
    file.take(limit as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(io_error)?;
    if bytes.len() > limit {
        return Err("Превышен размер локальной картотеки.".into());
    }
    Ok(Some(bytes))
}

fn io_error(e: io::Error) -> String {
    format!("Ошибка хранения данных Contact: {e}")
}

fn staged_file(dir: &Path, bytes: &[u8]) -> Result<NamedTempFile, String> {
    // Same filesystem as the destination. Only ciphertext reaches the file.
    let mut temp = NamedTempFile::new_in(dir).map_err(io_error)?;
    temp.write_all(bytes).map_err(io_error)?;
    temp.as_file().sync_all().map_err(io_error)?;
    Ok(temp)
}

fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let dir = path.parent().ok_or("Не указана папка хранилища.")?;
    let temp = staged_file(dir, bytes)?;
    #[cfg(windows)]
    publish_staged(temp, path, std::thread::sleep).map_err(io_error)?;
    #[cfg(not(windows))]
    temp.persist(path).map_err(|e| io_error(e.error))?;
    #[cfg(unix)]
    File::open(dir)
        .and_then(|d| d.sync_all())
        .map_err(io_error)?;
    Ok(())
}

// A scanner or another local reader can briefly pin the destination on
// Windows. Retry only the atomic replace of the same sealed file. Never
// delete the old vault, repeat a Telegram read or rerun a model request.
#[cfg(windows)]
const REPLACE_DELAYS_MS: [u64; 4] = [40, 120, 360, 600];

#[cfg(windows)]
fn publish_staged(
    mut temp: NamedTempFile,
    path: &Path,
    mut wait: impl FnMut(std::time::Duration),
) -> io::Result<()> {
    let mut retries = 0;
    loop {
        let failed = match temp.persist(path) {
            Ok(_) => {
                #[cfg(contact_debug)]
                if retries > 0 {
                    crate::timings::sample(crate::timings::Stage::VaultRecovered, retries as u64);
                }
                return Ok(());
            }
            Err(error) => error,
        };
        // MoveFileExW can report ACCESS_DENIED even for a normal open
        // reader. Do not retry a read-only file, directory or reparse point.
        use windows_sys::Win32::Foundation::{
            ERROR_ACCESS_DENIED, ERROR_LOCK_VIOLATION, ERROR_SHARING_VIOLATION,
        };
        let retry = matches!(
            failed.error.raw_os_error().map(|code| code as u32),
            Some(ERROR_ACCESS_DENIED | ERROR_SHARING_VIOLATION | ERROR_LOCK_VIOLATION)
        ) && retries < REPLACE_DELAYS_MS.len()
            && fs::symlink_metadata(path).is_ok_and(|meta| {
                use std::os::windows::fs::MetadataExt;
                use windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT;
                meta.is_file()
                    && !meta.permissions().readonly()
                    && meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT == 0
            });
        if !retry {
            return Err(failed.error);
        }
        let delay = REPLACE_DELAYS_MS[retries];
        #[cfg(contact_debug)]
        crate::timings::sample(crate::timings::Stage::VaultRetry, delay);
        retries += 1;
        temp = failed.file;
        wait(std::time::Duration::from_millis(delay));
    }
}

pub fn pack(data: &Value, password: &str) -> Result<Vec<u8>, String> {
    let mut header = TRANSFER_V1.to_vec();
    let salt = random_bytes::<SALT_LEN>()?;
    header.extend_from_slice(&salt[..]);
    let key = password_key(password, &salt[..])?;
    encrypt(data, &header, &key)
}

pub fn unpack(data: &[u8], password: &str) -> Result<Value, String> {
    let header_len = TRANSFER_V1.len() + SALT_LEN;
    let overhead = header_len + NONCE_LEN + TAG_LEN;
    // Reject malformed envelopes before allocating the Argon2 workspace.
    if !data.starts_with(TRANSFER_V1) || !(overhead + 1..=overhead + MAX_JSON).contains(&data.len())
    {
        return Err("Неподдерживаемый формат или размер файла Contact.".into());
    }
    let (header, _) = data.split_at(header_len);
    let key = password_key(password, &header[TRANSFER_V1.len()..])?;
    let plain = decrypt(data, header, &key, IMPORT_ERROR)?;
    serde_json::from_slice(&plain).map_err(|_| IMPORT_ERROR.into())
}

fn password_key(password: &str, salt: &[u8]) -> Result<Key, String> {
    if password.trim().chars().count() < 12 {
        return Err("Пароль должен содержать не менее 12 символов.".into());
    }
    // V1 fixes the cost, so an input file cannot request arbitrary memory or time.
    let params =
        Params::new(64 * 1024, 3, 1, Some(32)).map_err(|_| "Неверные параметры Argon2id.")?;
    let mut key = Zeroizing::new([0u8; 32]);
    Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
        .hash_password_into(password.as_bytes(), salt, &mut key[..])
        .map_err(|_| "Не удалось получить ключ из пароля.")?;
    Ok(key)
}

fn random_bytes<const N: usize>() -> Result<Zeroizing<[u8; N]>, String> {
    let mut bytes = Zeroizing::new([0; N]);
    OsRng
        .try_fill_bytes(&mut bytes[..])
        .map_err(|_| "Недоступен системный генератор случайных чисел.")?;
    Ok(bytes)
}

// Envelope: header (magic + version + optional salt) | nonce | ciphertext | GCM tag.
fn encrypt(data: &Value, header: &[u8], key: &Key) -> Result<Vec<u8>, String> {
    let plain = Zeroizing::new(serde_json::to_vec(data).map_err(|_| "Ошибка записи данных.")?);
    if plain.len() > MAX_JSON {
        return Err("Данные превышают 128 МиБ.".into());
    }
    let cipher = Aes256Gcm::new_from_slice(&key[..]).map_err(|_| "Ошибка ключа AES.")?;
    let nonce = random_bytes::<NONCE_LEN>()?;
    let mut result = Vec::with_capacity(header.len() + NONCE_LEN + plain.len() + TAG_LEN);
    result.extend_from_slice(header);
    result.extend_from_slice(&nonce[..]);
    let ciphertext = cipher
        .encrypt(
            Nonce::from_slice(&nonce[..]),
            Payload {
                msg: &plain,
                aad: header,
            },
        )
        .map_err(|_| "Не удалось зашифровать данные.")?;
    result.extend_from_slice(&ciphertext);
    Ok(result)
}

fn decrypt(
    bytes: &[u8],
    header: &[u8],
    key: &Key,
    error: &str,
) -> Result<Zeroizing<Vec<u8>>, String> {
    let body = bytes.strip_prefix(header).ok_or(error)?;
    if body.len() < NONCE_LEN + TAG_LEN + 1 {
        return Err(error.into());
    }
    let (nonce, msg) = body.split_at(NONCE_LEN);
    Aes256Gcm::new_from_slice(&key[..])
        .map_err(|_| error)?
        .decrypt(Nonce::from_slice(nonce), Payload { msg, aad: header })
        .map(Zeroizing::new)
        .map_err(|_| error.into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[cfg(windows)]
    fn hold_reader(path: &Path) -> File {
        use std::os::windows::fs::OpenOptionsExt;
        use windows_sys::Win32::Storage::FileSystem::FILE_SHARE_READ;
        File::options()
            .read(true)
            .share_mode(FILE_SHARE_READ)
            .open(path)
            .unwrap()
    }

    #[cfg(windows)]
    #[test]
    fn a_brief_reader_only_delays_the_atomic_replace() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(LOCAL);
        fs::write(&path, b"sealed-old").unwrap();
        let mut reader = Some(hold_reader(&path));
        let staged = staged_file(dir.path(), b"sealed-new").unwrap();
        let mut delays = vec![];
        publish_staged(staged, &path, |delay| {
            assert_eq!(fs::read(&path).unwrap(), b"sealed-old");
            delays.push(delay.as_millis());
            if delays.len() == 2 {
                drop(reader.take());
            }
        })
        .unwrap();
        assert_eq!(delays, [40, 120]);
        assert_eq!(fs::read(&path).unwrap(), b"sealed-new");
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    #[cfg(windows)]
    #[test]
    fn a_persistent_reader_cannot_cause_a_loop_or_lose_the_last_checkpoint() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(LOCAL);
        fs::write(&path, b"sealed-old").unwrap();
        let reader = hold_reader(&path);
        let staged = staged_file(dir.path(), b"sealed-new").unwrap();
        let mut delays = vec![];
        let result = publish_staged(staged, &path, |delay| {
            assert!(delays.len() < 4);
            delays.push(delay.as_millis());
        });
        assert!(result.is_err());
        assert_eq!(delays, [40, 120, 360, 600]);
        drop(reader);
        assert_eq!(fs::read(&path).unwrap(), b"sealed-old");
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    #[cfg(windows)]
    #[test]
    fn invalid_destination_is_not_retried() {
        let dir = tempfile::tempdir().unwrap();
        let nested = dir.path().join("not-a-file");
        fs::create_dir(&nested).unwrap();
        let staged = staged_file(dir.path(), b"sealed").unwrap();
        let result = publish_staged(staged, &nested, |_| panic!("unexpected retry"));
        assert!(result.is_err());
        assert!(nested.is_dir());
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    #[test]
    fn portable_archive_recovers_unicode_and_rejects_bad_password() {
        let data = json!({"contacts":[{"name":"Ирина","bio":"Продукт 🧭"}]});
        let password = "несколько случайных слов";
        let bytes = pack(&data, password).unwrap();
        assert!(bytes.starts_with(TRANSFER_V1));
        assert_eq!(unpack(&bytes, password).unwrap(), data);
        assert_eq!(
            unpack(&bytes, "совсем другой пароль").unwrap_err(),
            IMPORT_ERROR
        );
    }

    #[test]
    fn rejects_bad_password_and_unknown_or_truncated_envelopes() {
        assert!(pack(&json!({}), "  коротко      ").is_err());
        let malformed = [0u8; 100];
        assert!(unpack(&malformed, "длинный пароль").is_err());
        assert!(unpack(TRANSFER_V1, "длинный пароль").is_err());
    }

    #[test]
    fn nonce_changes_and_both_header_and_body_are_authenticated() {
        let key = random_bytes::<32>().unwrap();
        let record = json!({"bio":"Private local note"});
        let sealed = encrypt(&record, LOCAL_V1, &key).unwrap();
        assert_ne!(sealed, encrypt(&record, LOCAL_V1, &key).unwrap());
        let clear = decrypt(&sealed, LOCAL_V1, &key, LOCAL_ERROR).unwrap();
        assert_eq!(serde_json::from_slice::<Value>(&clear).unwrap(), record);
        for i in [
            0,
            LOCAL_V1.len(),
            LOCAL_V1.len() + NONCE_LEN,
            sealed.len() - 1,
        ] {
            let mut corrupted = sealed.clone();
            corrupted[i] ^= 1;
            let header = &corrupted[..LOCAL_V1.len()];
            assert!(decrypt(&corrupted, header, &key, LOCAL_ERROR).is_err());
        }
        assert!(decrypt(&sealed[..10], LOCAL_V1, &key, LOCAL_ERROR).is_err());
    }

    #[cfg(windows)]
    #[test]
    fn dpapi_separates_keys_and_missing_key_never_resets_contacts() {
        use keys::Purpose::{Contacts, Telegram};
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        assert_eq!(read_contacts(dir).unwrap(), json!({}));
        snapshot(dir).unwrap();
        let original = json!({"name":"Before import"});
        store_contacts(dir, &original).unwrap();
        let key = keys::get(dir, Contacts).unwrap();
        let tg = keys::get(dir, Telegram).unwrap();
        assert_ne!(key[..], tg[..]);
        assert_eq!(tg[..], keys::get(dir, Telegram).unwrap()[..]);
        assert_eq!(read_contacts(dir).unwrap(), original);
        let old_bytes = fs::read(dir.join(LOCAL)).unwrap();
        snapshot(dir).unwrap();
        let replacement = json!({"name":"After import"});
        store_contacts(dir, &replacement).unwrap();
        assert_eq!(read_contacts(dir).unwrap(), replacement);
        assert_eq!(fs::read(dir.join(BACKUP)).unwrap(), old_bytes);

        let saved = fs::read(dir.join(LOCAL)).unwrap();
        fs::remove_file(dir.join("contacts.v1.dpapi")).unwrap();
        assert!(read_contacts(dir).is_err());
        assert!(store_contacts(dir, &json!({})).is_err());
        assert_eq!(fs::read(dir.join(LOCAL)).unwrap(), saved);
        assert!(!dir.join("contacts.v1.dpapi").exists());
    }
}
