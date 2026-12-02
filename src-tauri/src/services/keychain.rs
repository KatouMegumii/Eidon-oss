//! 密钥存储（2026-12-02 起）：**系统密钥库托管一把主密钥 + 本地 AES-256-GCM 文件**。
//!
//! 与 VS Code / Chrome / Signal 同一种做法（Electron `safeStorage` 的思路）：
//! - 系统密钥库里只有**一个**条目（`Eidon Safe Storage`）：一把随机生成的 256 位主密钥。
//!   macOS = 钥匙串，Windows = 凭据管理器（DPAPI），Linux = Secret Service（GNOME 密钥环 / KWallet）。
//! - 各个密钥（token / 密码 / OAuth 凭据）用主密钥加密后写进 `<app_data>/secrets.dat`，
//!   每条随机 nonce，账号名作为附加数据（条目之间不能互换）。
//!
//! 为什么只放一把主密钥、不是每个密钥一个条目：
//! - macOS 上「始终允许」认的是应用的签名身份；签名一变（未签名的版本每次升级 / 开发版每次编译）
//!   每个条目都要再问一次。一个条目 = 最多问一次。
//! - Windows 凭据管理器单条上限 2560 字节，长 OAuth token 会超；主密钥只有 32 字节。
//!
//! 系统密钥库不可用（多见于没有 Secret Service 的 Linux）时退回**本机密钥文件**
//! `secrets.key`（仅当前用户可读），并通过 [`protection`] 如实报出来，设置页据此提示。
//! 已经用系统密钥库加密过的文件**不会**因为一次读失败（例如用户点了「拒绝」）就换钥匙 ——
//! 那样会让已存的密钥全部作废；这种情况直接报错，重启应用再试。
//!
//! 老格式（扁平的 `{account: base64}`，用写死在程序里的密钥做 XOR 混淆）**内核不会解**：
//! 那把钥匙不能随源码公开。需要迁移老文件的构建在启动时装一个解密器（[`set_legacy_decryptor`]），
//! 第一次读到老文件时解开、用主密钥重新加密写回（原子替换），已登录的账号不用重登。
//! 没有解密器时，老文件改名成 `secrets.legacy.dat` 挪开，按空库继续（不解、不崩、不覆盖）。
//!
//! 对外接口不变：`get_secret` / `set_secret` / `delete_secret`（同步，文件 IO + 一次性的密钥库读取）。

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use aes_gcm::aead::{Aead, AeadCore, KeyInit, OsRng, Payload};
use aes_gcm::{Aes256Gcm, Key, Nonce};
use base64::Engine;
use serde::{Deserialize, Serialize};

use crate::error::AppError;

/// 只是一个引用名（写进会话行的 `credential_ref`），不是存储位置。
pub const KEYCHAIN_SERVICE: &str = "com.eidon.app";

/// 系统密钥库里那一个条目。
#[cfg_attr(test, allow(dead_code))]
const MASTER_SERVICE: &str = "Eidon Safe Storage";
const MASTER_ACCOUNT: &str = "master-key";

/// 主密钥放在哪儿。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Protection {
    /// 系统密钥库（钥匙串 / 凭据管理器 / Secret Service）。
    System,
    /// 系统密钥库不可用：主密钥在本机文件里（仅当前用户可读）。
    LocalFile,
}

static FILE_PATH: once_cell::sync::OnceCell<PathBuf> = once_cell::sync::OnceCell::new();
/// 读写 `secrets.dat` 串行化，也保证主密钥只初始化一次。
static FILE_LOCK: Mutex<()> = Mutex::new(());
/// 主密钥：每个进程读一次密钥库。失败也记住（不反复弹授权框），重启应用再试。
static MASTER: Mutex<Option<Result<Master, String>>> = Mutex::new(None);

#[derive(Clone)]
struct Master {
    key: [u8; 32],
    protection: Protection,
}

/// Set the secrets file path (once at app startup, under the app data dir).
pub fn init(path: PathBuf) {
    let _ = FILE_PATH.set(path);
}

fn file_path() -> PathBuf {
    FILE_PATH
        .get()
        .cloned()
        .unwrap_or_else(|| std::env::temp_dir().join("eidon-secrets.dat"))
}

fn fallback_key_path(secrets: &Path) -> PathBuf {
    secrets.with_file_name("secrets.key")
}

fn b64() -> base64::engine::GeneralPurpose {
    base64::engine::general_purpose::STANDARD
}

// ── 文件格式 ──────────────────────────────────────────────────────────────

/// `secrets.dat` v2：`{v, protection, entries: {account: base64(nonce ‖ 密文+tag)}}`。
#[derive(Debug, Default, Serialize, Deserialize)]
struct VaultFile {
    v: u32,
    protection: Option<Protection>,
    entries: BTreeMap<String, String>,
}

enum Loaded {
    Missing,
    V2(VaultFile),
    /// 老格式：扁平的 `{account: base64(nonce ‖ xor 密文)}`。
    Legacy(BTreeMap<String, String>),
}

fn read_file(path: &Path) -> Result<Loaded, AppError> {
    let text = match std::fs::read_to_string(path) {
        Ok(t) => t,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Loaded::Missing),
        Err(e) => return Err(AppError::Internal(format!("secret read: {e}"))),
    };
    let value: serde_json::Value = serde_json::from_str(&text)
        .map_err(|e| AppError::Internal(format!("secrets.dat 读不出来：{e}")))?;
    if value.get("v").is_some() {
        let file: VaultFile = serde_json::from_value(value)
            .map_err(|e| AppError::Internal(format!("secrets.dat 读不出来：{e}")))?;
        return Ok(Loaded::V2(file));
    }
    let map: BTreeMap<String, String> = serde_json::from_value(value)
        .map_err(|e| AppError::Internal(format!("secrets.dat 读不出来：{e}")))?;
    Ok(Loaded::Legacy(map))
}

/// 原子写：先写同目录临时文件再改名，写到一半断电也不会留下半个文件。
fn write_file(path: &Path, file: &VaultFile) -> Result<(), AppError> {
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let text = serde_json::to_string(file)
        .map_err(|e| AppError::Internal(format!("secret serialize: {e}")))?;
    let tmp = path.with_extension("dat.tmp");
    write_private(&tmp, text.as_bytes())?;
    std::fs::rename(&tmp, path).map_err(|e| AppError::Internal(format!("secret write: {e}")))
}

/// 写一个只有当前用户可读写的文件（Unix 0600；Windows 的用户目录本来就按用户隔离）。
fn write_private(path: &Path, bytes: &[u8]) -> Result<(), AppError> {
    use std::io::Write;
    let mut opts = std::fs::OpenOptions::new();
    opts.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut f = opts
        .open(path)
        .map_err(|e| AppError::Internal(format!("secret write: {e}")))?;
    f.write_all(bytes)
        .and_then(|()| f.sync_all())
        .map_err(|e| AppError::Internal(format!("secret write: {e}")))
}

// ── 加解密 ────────────────────────────────────────────────────────────────

fn seal(key: &[u8; 32], account: &str, plain: &str) -> Result<String, AppError> {
    let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(key));
    let nonce = Aes256Gcm::generate_nonce(&mut OsRng);
    let ct = cipher
        .encrypt(
            &nonce,
            Payload {
                msg: plain.as_bytes(),
                aad: account.as_bytes(),
            },
        )
        .map_err(|_| AppError::Internal("secret encrypt failed".into()))?;
    let mut buf = Vec::with_capacity(12 + ct.len());
    buf.extend_from_slice(&nonce);
    buf.extend_from_slice(&ct);
    Ok(b64().encode(buf))
}

fn open(key: &[u8; 32], account: &str, sealed: &str) -> Result<String, AppError> {
    let raw = b64()
        .decode(sealed)
        .map_err(|e| AppError::Internal(format!("secret decode: {e}")))?;
    if raw.len() < 12 + 16 {
        return Err(AppError::Internal(format!("secret {account} is truncated")));
    }
    let (nonce, ct) = raw.split_at(12);
    let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(key));
    let plain = cipher
        .decrypt(
            Nonce::from_slice(nonce),
            Payload {
                msg: ct,
                aad: account.as_bytes(),
            },
        )
        .map_err(|_| {
            AppError::Internal(format!("密钥 {account} 解不开（主密钥不对，或文件被改过）"))
        })?;
    String::from_utf8(plain)
        .map_err(|_| AppError::Internal(format!("secret {account} is not utf-8")))
}

/// 老格式条目的解密器：`base64(nonce ‖ xor 密文)` → 明文；解不开返回 `None`。
pub type LegacyDecryptor = fn(&str) -> Option<String>;

static LEGACY: once_cell::sync::OnceCell<LegacyDecryptor> = once_cell::sync::OnceCell::new();

/// 装上老格式解密器（启动时、第一次读密钥之前；只认第一次）。
pub fn set_legacy_decryptor(decrypt: LegacyDecryptor) {
    let _ = LEGACY.set(decrypt);
}

/// 没有解密器时把老文件挪开：`secrets.legacy.dat`，已有同名的就往后编号，不覆盖。
fn set_aside(path: &Path) -> Result<PathBuf, AppError> {
    let mut aside = path.with_file_name("secrets.legacy.dat");
    let mut n = 1;
    while aside.exists() {
        aside = path.with_file_name(format!("secrets.legacy.{n}.dat"));
        n += 1;
    }
    std::fs::rename(path, &aside)
        .map_err(|e| AppError::Internal(format!("secrets.dat 挪不开：{e}")))?;
    Ok(aside)
}

// ── 主密钥 ────────────────────────────────────────────────────────────────

/// 系统密钥库的那一格。测试里永远不碰真的密钥库（见 [`master`]）。
trait KeyStore {
    /// `Ok(None)` = 还没有这个条目；`Err` = 密钥库不可用 / 被拒绝。
    fn get(&self) -> Result<Option<Vec<u8>>, String>;
    fn set(&self, key: &[u8]) -> Result<(), String>;
}

#[cfg_attr(test, allow(dead_code))]
struct OsKeyStore;

impl KeyStore for OsKeyStore {
    fn get(&self) -> Result<Option<Vec<u8>>, String> {
        let entry =
            keyring::Entry::new(MASTER_SERVICE, MASTER_ACCOUNT).map_err(|e| e.to_string())?;
        match entry.get_password() {
            Ok(text) => b64()
                .decode(text.trim())
                .map(Some)
                .map_err(|e| format!("master key decode: {e}")),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(e.to_string()),
        }
    }

    fn set(&self, key: &[u8]) -> Result<(), String> {
        let entry =
            keyring::Entry::new(MASTER_SERVICE, MASTER_ACCOUNT).map_err(|e| e.to_string())?;
        entry
            .set_password(&b64().encode(key))
            .map_err(|e| e.to_string())
    }
}

fn key_from(bytes: &[u8]) -> Result<[u8; 32], String> {
    bytes
        .try_into()
        .map_err(|_| format!("master key has {} bytes, expected 32", bytes.len()))
}

fn new_key() -> [u8; 32] {
    let key = Aes256Gcm::generate_key(OsRng);
    let mut out = [0u8; 32];
    out.copy_from_slice(&key);
    out
}

/// 定下这一次用哪把主密钥。`recorded` = 文件里记着上次用的是哪儿（没有文件 / 老格式 = `None`）。
fn resolve_master(
    store: &dyn KeyStore,
    secrets: &Path,
    recorded: Option<Protection>,
) -> Result<Master, String> {
    let fallback_path = fallback_key_path(secrets);
    let read_fallback = || -> Result<Option<[u8; 32]>, String> {
        match std::fs::read_to_string(&fallback_path) {
            Ok(text) => b64()
                .decode(text.trim())
                .map_err(|e| format!("secrets.key decode: {e}"))
                .and_then(|b| key_from(&b))
                .map(Some),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(format!("secrets.key read: {e}")),
        }
    };

    // 上次就落在本机文件：继续用它（系统密钥库后来能用了也不悄悄换，避免两把钥匙）。
    if recorded == Some(Protection::LocalFile) {
        return match read_fallback()? {
            Some(key) => Ok(Master {
                key,
                protection: Protection::LocalFile,
            }),
            None => Err("secrets.key 不见了，已存的密钥解不开".into()),
        };
    }

    match store.get() {
        Ok(Some(bytes)) => Ok(Master {
            key: key_from(&bytes)?,
            protection: Protection::System,
        }),
        Ok(None) => {
            if recorded == Some(Protection::System) {
                // 文件是用系统密钥库里的钥匙加密的，钥匙却没了：不另起一把（会覆盖掉旧数据）。
                return Err("系统密钥库里的主密钥不见了，已存的密钥解不开".into());
            }
            let key = new_key();
            match store.set(&key) {
                Ok(()) => Ok(Master {
                    key,
                    protection: Protection::System,
                }),
                Err(e) => {
                    tracing::warn!(error = %e, "OS keyring unavailable — using a local key file");
                    local_fallback(&fallback_path, read_fallback()?)
                }
            }
        }
        Err(e) => {
            if recorded == Some(Protection::System) {
                return Err(format!("读不到系统密钥库（{e}）；请重启应用再试"));
            }
            tracing::warn!(error = %e, "OS keyring unavailable — using a local key file");
            local_fallback(&fallback_path, read_fallback()?)
        }
    }
}

fn local_fallback(path: &Path, existing: Option<[u8; 32]>) -> Result<Master, String> {
    let key = match existing {
        Some(key) => key,
        None => {
            let key = new_key();
            write_private(path, b64().encode(key).as_bytes()).map_err(|e| e.user_message())?;
            key
        }
    };
    Ok(Master {
        key,
        protection: Protection::LocalFile,
    })
}

/// 本进程的主密钥（第一次调用时读密钥库；结果——包括失败——记住到进程结束）。
fn master(recorded: Option<Protection>) -> Result<Master, AppError> {
    let mut slot = MASTER.lock().unwrap_or_else(|p| p.into_inner());
    if slot.is_none() {
        #[cfg(test)]
        let resolved: Result<Master, String> = {
            let _ = recorded;
            Ok(Master {
                key: [7u8; 32],
                protection: Protection::System,
            })
        };
        #[cfg(not(test))]
        let resolved = resolve_master(&OsKeyStore, &file_path(), recorded);
        *slot = Some(resolved);
    }
    match slot.as_ref().expect("master resolved above") {
        Ok(m) => Ok(m.clone()),
        Err(e) => Err(AppError::Internal(e.clone())),
    }
}

// ── 读写 ──────────────────────────────────────────────────────────────────

/// 读出文件（老格式就地迁移成 v2，或挪开）。调用方持有 `FILE_LOCK`。
fn load(path: &Path) -> Result<(VaultFile, Master), AppError> {
    load_with(path, LEGACY.get().copied())
}

fn load_with(
    path: &Path,
    legacy: Option<LegacyDecryptor>,
) -> Result<(VaultFile, Master), AppError> {
    match read_file(path)? {
        Loaded::Missing => {
            let m = master(None)?;
            Ok((
                VaultFile {
                    v: 2,
                    protection: Some(m.protection),
                    entries: BTreeMap::new(),
                },
                m,
            ))
        }
        Loaded::V2(file) => {
            let m = master(file.protection)?;
            Ok((file, m))
        }
        Loaded::Legacy(old) => {
            let m = master(None)?;
            let Some(decrypt) = legacy else {
                let aside = set_aside(path)?;
                tracing::warn!(
                    count = old.len(),
                    to = %aside.display(),
                    "old-format secrets.dat cannot be read by this build; moved aside, starting empty"
                );
                let file = VaultFile {
                    v: 2,
                    protection: Some(m.protection),
                    entries: BTreeMap::new(),
                };
                return Ok((file, m));
            };
            let mut entries = BTreeMap::new();
            for (account, enc) in &old {
                match decrypt(enc) {
                    Some(plain) if !plain.is_empty() => {
                        entries.insert(account.clone(), seal(&m.key, account, &plain)?);
                    }
                    _ => tracing::warn!(account = %account, "dropping an unreadable legacy secret"),
                }
            }
            let file = VaultFile {
                v: 2,
                protection: Some(m.protection),
                entries,
            };
            write_file(path, &file)?;
            tracing::info!(
                count = file.entries.len(),
                "migrated secrets.dat to the OS-keyring master key"
            );
            Ok((file, m))
        }
    }
}

/// 测试用（也给插件的测试）：走一遍老格式迁移，返回解开后的明文。
#[cfg(test)]
pub fn migrate_legacy_for_test(
    path: &Path,
    legacy: Option<LegacyDecryptor>,
) -> Result<BTreeMap<String, String>, AppError> {
    let (file, m) = load_with(path, legacy)?;
    file.entries
        .iter()
        .map(|(account, sealed)| Ok((account.clone(), open(&m.key, account, sealed)?)))
        .collect()
}

fn lock() -> std::sync::MutexGuard<'static, ()> {
    FILE_LOCK.lock().unwrap_or_else(|p| p.into_inner())
}

/// Read a secret. Returns `None` when no entry exists.
pub fn get_secret(account: &str) -> Result<Option<String>, AppError> {
    let _g = lock();
    let (file, m) = load(&file_path())?;
    file.entries
        .get(account)
        .map(|sealed| open(&m.key, account, sealed))
        .transpose()
}

/// Store a secret. Empty values delete the entry.
pub fn set_secret(account: &str, value: &str) -> Result<(), AppError> {
    if value.is_empty() {
        return delete_secret(account);
    }
    let _g = lock();
    let path = file_path();
    let (mut file, m) = load(&path)?;
    file.entries
        .insert(account.to_string(), seal(&m.key, account, value)?);
    file.protection = Some(m.protection);
    write_file(&path, &file)
}

/// Delete a stored secret. Missing is a no-op.
pub fn delete_secret(account: &str) -> Result<(), AppError> {
    let _g = lock();
    let path = file_path();
    let (mut file, _) = load(&path)?;
    if file.entries.remove(account).is_some() {
        write_file(&path, &file)?;
    }
    Ok(())
}

/// 主密钥现在放在哪儿（设置页据此决定要不要提示「密钥未受系统保护」）。
pub fn protection() -> Result<Protection, AppError> {
    let _g = lock();
    load(&file_path()).map(|(_, m)| m.protection)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    /// 内存里的「系统密钥库」：可以设成不可用，验证退回逻辑。
    struct FakeStore {
        key: RefCell<Option<Vec<u8>>>,
        available: bool,
    }

    impl KeyStore for FakeStore {
        fn get(&self) -> Result<Option<Vec<u8>>, String> {
            if self.available {
                Ok(self.key.borrow().clone())
            } else {
                Err("no secret service".into())
            }
        }
        fn set(&self, key: &[u8]) -> Result<(), String> {
            if !self.available {
                return Err("no secret service".into());
            }
            *self.key.borrow_mut() = Some(key.to_vec());
            Ok(())
        }
    }

    fn store(available: bool) -> FakeStore {
        FakeStore {
            key: RefCell::new(None),
            available,
        }
    }

    #[test]
    fn set_get_delete_roundtrip_is_not_plaintext() {
        let _ = std::fs::remove_file(file_path());
        assert!(get_secret("rt:a").unwrap().is_none());
        set_secret("rt:a", "secret-value").unwrap();
        assert_eq!(get_secret("rt:a").unwrap().as_deref(), Some("secret-value"));
        let text = std::fs::read_to_string(file_path()).unwrap();
        assert!(!text.contains("secret-value"));
        assert!(text.contains("\"v\":2"));
        delete_secret("rt:a").unwrap();
        assert!(get_secret("rt:a").unwrap().is_none());
    }

    #[test]
    fn sealed_entries_are_bound_to_their_account_and_key() {
        let key = [1u8; 32];
        let sealed = seal(&key, "a", "hello").unwrap();
        assert_eq!(open(&key, "a", &sealed).unwrap(), "hello");
        assert!(
            open(&key, "b", &sealed).is_err(),
            "swapping entries must fail"
        );
        assert!(
            open(&[2u8; 32], "a", &sealed).is_err(),
            "a different master key must fail"
        );
        assert_ne!(
            seal(&key, "a", "hello").unwrap(),
            sealed,
            "fresh nonce every time"
        );
    }

    /// 测试用的「老格式」：倒序。内核只关心解密器怎么接，不关心老算法本身。
    fn reversed(enc: &str) -> Option<String> {
        Some(enc.chars().rev().collect())
    }

    fn write_legacy(path: &Path, entries: &[(&str, &str)]) -> String {
        let old: BTreeMap<String, String> = entries
            .iter()
            .map(|(a, e)| (a.to_string(), e.to_string()))
            .collect();
        let text = serde_json::to_string(&old).unwrap();
        std::fs::write(path, &text).unwrap();
        text
    }

    #[test]
    fn legacy_files_migrate_to_v2_in_place_with_a_decryptor() {
        let dir = tempfile::TempDir::new().unwrap();
        let path = dir.path().join("secrets.dat");
        write_legacy(&path, &[("plugin:access", "1-kot"), ("ai:token", "2-kot")]);

        let (file, m) = load_with(&path, Some(reversed)).unwrap();
        assert_eq!(file.entries.len(), 2);
        assert_eq!(
            open(&m.key, "plugin:access", &file.entries["plugin:access"]).unwrap(),
            "tok-1"
        );
        let on_disk = std::fs::read_to_string(&path).unwrap();
        assert!(
            on_disk.contains("\"v\":2"),
            "written back in the new format"
        );
        assert!(!on_disk.contains("2-kot"), "the old ciphertext is gone");
        assert!(matches!(read_file(&path).unwrap(), Loaded::V2(_)));
        assert!(!dir.path().join("secrets.legacy.dat").exists());
    }

    #[test]
    fn legacy_files_without_a_decryptor_are_moved_aside() {
        let dir = tempfile::TempDir::new().unwrap();
        let path = dir.path().join("secrets.dat");
        let original = write_legacy(&path, &[("plugin:access", "1-kot")]);

        let (file, _) = load_with(&path, None).unwrap();
        assert!(file.entries.is_empty(), "starts empty, nothing decrypted");
        assert!(!path.exists(), "the old file is no longer in the way");
        let aside = dir.path().join("secrets.legacy.dat");
        assert_eq!(std::fs::read_to_string(&aside).unwrap(), original);

        // 再来一份老文件：不覆盖已挪开的那份
        write_legacy(&path, &[("ai:token", "2-kot")]);
        load_with(&path, None).unwrap();
        assert_eq!(std::fs::read_to_string(&aside).unwrap(), original);
        assert!(dir.path().join("secrets.legacy.1.dat").exists());
        // 之后按空库照常读写
        assert!(matches!(read_file(&path).unwrap(), Loaded::Missing));
    }

    #[test]
    fn first_run_creates_one_master_key_in_the_os_store() {
        let dir = tempfile::TempDir::new().unwrap();
        let secrets = dir.path().join("secrets.dat");
        let s = store(true);
        let first = resolve_master(&s, &secrets, None).unwrap();
        assert_eq!(first.protection, Protection::System);
        let again = resolve_master(&s, &secrets, Some(Protection::System)).unwrap();
        assert_eq!(
            first.key, again.key,
            "the stored key is reused, not regenerated"
        );
        assert!(!fallback_key_path(&secrets).exists());
    }

    #[test]
    fn no_os_store_falls_back_to_a_private_local_key_file() {
        let dir = tempfile::TempDir::new().unwrap();
        let secrets = dir.path().join("secrets.dat");
        let m = resolve_master(&store(false), &secrets, None).unwrap();
        assert_eq!(m.protection, Protection::LocalFile);
        let key_file = fallback_key_path(&secrets);
        assert!(key_file.exists());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(&key_file).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o600);
        }
        // 以后系统密钥库能用了也继续用本机文件：不悄悄换钥匙
        let later = resolve_master(&store(true), &secrets, Some(Protection::LocalFile)).unwrap();
        assert_eq!(later.key, m.key);
        assert_eq!(later.protection, Protection::LocalFile);
    }

    #[test]
    fn a_failed_os_read_never_replaces_an_existing_system_key() {
        let dir = tempfile::TempDir::new().unwrap();
        let secrets = dir.path().join("secrets.dat");
        // 文件记着用的是系统密钥库，这次却读不到（用户点了「拒绝」/ 密钥库锁着）
        let err = resolve_master(&store(false), &secrets, Some(Protection::System))
            .err()
            .unwrap();
        assert!(err.contains("重启"));
        assert!(
            !fallback_key_path(&secrets).exists(),
            "no second key is invented"
        );
        // 条目被删了：同样不另起一把
        assert!(resolve_master(&store(true), &secrets, Some(Protection::System)).is_err());
    }

    /// 真的系统密钥库（Windows CI 跑；本机想验证就 `cargo test -- --ignored os_keyring`）。
    #[test]
    #[ignore = "touches the real OS keyring"]
    fn os_keyring_roundtrip() {
        let service = format!("Eidon Test {}", uuid::Uuid::new_v4());
        let entry = keyring::Entry::new(&service, MASTER_ACCOUNT).unwrap();
        let key = b64().encode(new_key());
        entry.set_password(&key).unwrap();
        let again = keyring::Entry::new(&service, MASTER_ACCOUNT).unwrap();
        assert_eq!(again.get_password().unwrap(), key);
        again.delete_credential().unwrap();
        assert!(matches!(again.get_password(), Err(keyring::Error::NoEntry)));
    }
}
