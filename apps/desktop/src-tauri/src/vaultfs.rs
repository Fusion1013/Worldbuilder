//! Vault file operations: the same rules as the TypeScript NodeFileService.
//! - every path is vault-relative and must stay inside the vault;
//! - writes are compare-and-swap (expected hash) and atomic (temp file + rename);
//! - deletes go to the vault's `.trash` folder (Obsidian's convention);
//! - dot-folders, the Worldbuilder folder and temp files are invisible to the app.
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::fs;
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::time::{Duration, UNIX_EPOCH};

pub const TMP_SUFFIX: &str = ".wbtmp";
pub const WB_FOLDER: &str = "_worldbuilder";

#[derive(Serialize, Debug)]
pub struct FileEntry { pub path: String, pub mtime: f64, pub size: u64 }

#[derive(Serialize, Debug, Clone)]
pub struct FileContent { pub text: String, pub hash: String }

/// Mirrors the TypeScript `WriteResult`: `{ ok: true, hash }` or `{ ok: false, reason, current?, message? }`.
#[derive(Serialize, Debug)]
pub struct WriteResult {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hash: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub current: Option<FileContent>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

impl WriteResult {
    pub fn ok(hash: String) -> Self { Self { ok: true, hash: Some(hash), reason: None, current: None, message: None } }
    pub fn conflict(current: Option<FileContent>) -> Self { Self { ok: false, hash: None, reason: Some("conflict".into()), current, message: None } }
    pub fn error(message: String) -> Self { Self { ok: false, hash: None, reason: Some("error".into()), current: None, message: Some(message) } }
}

pub fn sha(b: &[u8]) -> String {
    let d = Sha256::digest(b);
    d.iter().map(|x| format!("{x:02x}")).collect()
}

/// Dot-folders (.obsidian, .trash, .git) and our temp files. `_worldbuilder` is listed: it holds settings and assets.
pub fn is_ignored(rel: &str) -> bool {
    rel.ends_with(TMP_SUFFIX) || rel.split('/').any(|s| s.starts_with('.'))
}

/// "castle.svg" -> "castle 1.svg"; "Varn.md" -> "Varn 1.md".
pub fn numbered_name(name: &str, n: u32) -> String {
    match name.rfind('.') {
        Some(d) if d > 0 => format!("{} {}{}", &name[..d], n, &name[d..]),
        _ => format!("{name} {n}"),
    }
}

pub struct VaultFs { pub root: PathBuf }

impl VaultFs {
    pub fn new(root: impl Into<PathBuf>) -> Result<Self, String> {
        let root = fs::canonicalize(root.into()).map_err(|e| format!("can't open vault: {e}"))?;
        if !root.is_dir() { return Err("not a folder".into()); }
        Ok(Self { root })
    }

    /// Vault-relative path -> absolute path. Rejects absolute paths, `..` and anything else that could escape.
    pub fn abs(&self, rel: &str) -> Result<PathBuf, String> {
        let p = Path::new(rel);
        if rel.is_empty() || p.is_absolute() { return Err(format!("invalid vault path: {rel}")); }
        for c in p.components() {
            match c { Component::Normal(_) => {}, _ => return Err(format!("path outside the vault: {rel}")) }
        }
        Ok(self.root.join(p))
    }

    pub fn rel(&self, abs: &Path) -> Option<String> {
        let r = abs.strip_prefix(&self.root).ok()?;
        Some(r.components().map(|c| c.as_os_str().to_string_lossy().into_owned()).collect::<Vec<_>>().join("/"))
    }

    pub fn list(&self) -> Result<Vec<FileEntry>, String> {
        let mut out = vec![];
        let mut stack = vec![self.root.clone()];
        while let Some(dir) = stack.pop() {
            let rd = match fs::read_dir(&dir) { Ok(r) => r, Err(_) => continue };
            for e in rd.flatten() {
                let path = e.path();
                let Some(rel) = self.rel(&path) else { continue };
                if is_ignored(&rel) { continue; }
                let Ok(ft) = e.file_type() else { continue };
                if ft.is_dir() { stack.push(path); }
                else if ft.is_file() {
                    let md = e.metadata().map_err(|e| e.to_string())?;
                    let mtime = md.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_secs_f64() * 1000.0).unwrap_or(0.0);
                    out.push(FileEntry { path: rel, mtime, size: md.len() });
                }
            }
        }
        out.sort_by(|a, b| a.path.cmp(&b.path));
        Ok(out)
    }

    /// Read with retries: another program may hold the file briefly while writing it.
    fn read_bytes(&self, a: &Path) -> Result<Option<Vec<u8>>, String> {
        for i in 0..20 {
            match fs::read(a) {
                Ok(b) => return Ok(Some(b)),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
                Err(e) if i < 19 => { let _ = e; std::thread::sleep(Duration::from_millis(5)); }
                Err(e) => return Err(e.to_string()),
            }
        }
        unreachable!()
    }

    pub fn read(&self, rel: &str) -> Result<Option<FileContent>, String> {
        let a = self.abs(rel)?;
        match self.read_bytes(&a)? {
            None => Ok(None),
            // Never lossy-convert: a note that isn't valid UTF-8 must not be rewritten by us.
            Some(b) => {
                let hash = sha(&b);
                let text = String::from_utf8(b).map_err(|_| format!("{rel} isn't valid UTF-8 text"))?;
                Ok(Some(FileContent { text, hash }))
            }
        }
    }

    fn current_hash(&self, a: &Path) -> Result<Option<String>, String> {
        Ok(self.read_bytes(a)?.map(|b| sha(&b)))
    }

    /// Atomic, unconditional write of a binary file (icon overrides and other assets).
    pub fn write_bytes(&self, rel: &str, data: &[u8]) -> WriteResult {
        let a = match self.abs(rel) { Ok(a) => a, Err(e) => return WriteResult::error(e) };
        self.replace_with(&a, data)
    }

    /// Write `data` to a temp file next to `a`, fsync, then rename over `a` (retrying while another program holds it).
    fn replace_with(&self, a: &Path, data: &[u8]) -> WriteResult {
        let fail = WriteResult::error;
        if let Some(parent) = a.parent() { if let Err(e) = fs::create_dir_all(parent) { return fail(e.to_string()); } }
        let mut tmp_name = a.file_name().unwrap().to_os_string();
        tmp_name.push(TMP_SUFFIX);
        let tmp = a.with_file_name(tmp_name);
        let res = (|| -> std::io::Result<()> {
            let mut f = fs::File::create(&tmp)?;
            f.write_all(data)?;
            f.sync_all()?;
            Ok(())
        })();
        if let Err(e) = res { let _ = fs::remove_file(&tmp); return fail(e.to_string()); }
        // MoveFileEx(REPLACE_EXISTING) on Windows; retry if a reader (Obsidian, antivirus) holds the file.
        let mut tries = 0;
        loop {
            match fs::rename(&tmp, a) {
                Ok(_) => break,
                Err(_) if tries < 50 => { tries += 1; std::thread::sleep(Duration::from_millis(2)); }
                Err(e) => { let _ = fs::remove_file(&tmp); return fail(e.to_string()); }
            }
        }
        WriteResult::ok(sha(data))
    }

    /// `check`: false = write unconditionally; true = only if the current hash equals `expect`
    /// (`expect` None = the file must not exist).
    pub fn write(&self, rel: &str, text: &str, check: bool, expect: Option<&str>) -> WriteResult {
        let fail = WriteResult::error;
        let a = match self.abs(rel) { Ok(a) => a, Err(e) => return fail(e) };
        if check {
            match self.current_hash(&a) {
                Ok(cur) if cur.as_deref() == expect => {}
                Ok(_) => return WriteResult::conflict(self.read(rel).ok().flatten()),
                Err(e) => return fail(e),
            }
        }
        self.replace_with(&a, text.as_bytes())
    }

    pub fn trash(&self, rel: &str, expect: Option<&str>) -> WriteResult {
        let fail = WriteResult::error;
        let a = match self.abs(rel) { Ok(a) => a, Err(e) => return fail(e) };
        match self.current_hash(&a) {
            Ok(None) => return WriteResult::conflict(None),
            Ok(Some(h)) if expect.is_some() && expect != Some(h.as_str()) =>
                return WriteResult::conflict(self.read(rel).ok().flatten()),
            Err(e) => return fail(e),
            _ => {}
        }
        let trash = self.root.join(".trash");
        if let Err(e) = fs::create_dir_all(&trash) { return fail(e.to_string()); }
        let name = a.file_name().unwrap().to_string_lossy().into_owned();
        let mut dest = trash.join(&name);
        let mut n = 1;
        while dest.exists() { dest = trash.join(numbered_name(&name, n)); n += 1; }
        match fs::rename(&a, &dest) { Ok(_) => WriteResult::ok(String::new()), Err(e) => fail(e.to_string()) }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_vault(name: &str) -> VaultFs {
        let dir = std::env::temp_dir().join(format!("wb-test-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("Places")).unwrap();
        fs::create_dir_all(dir.join(".obsidian")).unwrap();
        fs::create_dir_all(dir.join(WB_FOLDER)).unwrap();
        fs::write(dir.join("Places/Varn.md"), "---\ntype: city\n---\n").unwrap();
        fs::write(dir.join(".obsidian/x.md"), "hidden").unwrap();
        fs::write(dir.join(format!("{WB_FOLDER}/config.yaml")), "default-space: world\n").unwrap();
        VaultFs::new(dir).unwrap()
    }

    fn is_ok(r: &WriteResult) -> bool { r.ok }
    fn is_conflict(r: &WriteResult) -> bool { !r.ok && r.reason.as_deref() == Some("conflict") }

    #[test]
    fn list_skips_dot_folders_but_not_the_worldbuilder_folder() {
        let v = temp_vault("list");
        fs::write(v.root.join("Places/map.png"), [1, 2, 3]).unwrap();
        fs::write(v.root.join("Places/Varn.md.wbtmp"), "temp").unwrap();
        let l: Vec<_> = v.list().unwrap().into_iter().map(|e| e.path).collect();
        assert_eq!(l, vec!["Places/Varn.md", "Places/map.png", "_worldbuilder/config.yaml"]);
    }

    #[test]
    fn binary_writes_and_trash_names_keep_extensions() {
        let v = temp_vault("binary");
        let r = v.write_bytes("_worldbuilder/assets/icons/castle.svg", &[0xff, 0xfe, 0x00]);
        assert!(is_ok(&r));
        assert_eq!(fs::read(v.root.join("_worldbuilder/assets/icons/castle.svg")).unwrap(), vec![0xff, 0xfe, 0x00]);
        assert!(v.read("_worldbuilder/assets/icons/castle.svg").is_err(), "binary isn't text");
        assert!(is_ok(&v.trash("_worldbuilder/assets/icons/castle.svg", None)));
        v.write_bytes("_worldbuilder/assets/icons/castle.svg", &[1]);
        assert!(is_ok(&v.trash("_worldbuilder/assets/icons/castle.svg", None)));
        assert!(v.root.join(".trash/castle 1.svg").exists());
    }

    #[test]
    fn paths_cannot_escape_the_vault() {
        let v = temp_vault("escape");
        assert!(v.abs("../x.md").is_err());
        assert!(v.abs("Places/../../x.md").is_err());
        assert!(v.abs("C:/Windows/x.md").is_err());
        assert!(v.abs("/etc/passwd").is_err());
        assert!(v.abs("Places/Varn.md").is_ok());
    }

    #[test]
    fn compare_and_swap_writes() {
        let v = temp_vault("cas");
        let c = v.read("Places/Varn.md").unwrap().unwrap();
        assert!(is_conflict(&v.write("Places/Varn.md", "x", true, Some("nope"))));
        assert!(is_conflict(&v.write("Places/Varn.md", "x", true, None)), "must not exist");
        let r = v.write("Places/Varn.md", "changed", true, Some(&c.hash));
        assert!(is_ok(&r));
        assert_eq!(fs::read_to_string(v.root.join("Places/Varn.md")).unwrap(), "changed");
        assert!(!v.root.join("Places/Varn.md.wbtmp").exists());
        assert!(is_ok(&v.write("New/Deep/Note.md", "new", true, None)));
        assert_eq!(v.read("New/Deep/Note.md").unwrap().unwrap().text, "new");
        let r = v.write("Places/Varn.md", "abc", false, None);
        assert_eq!(r.hash.unwrap(), v.read("Places/Varn.md").unwrap().unwrap().hash);
    }

    #[test]
    fn invalid_utf8_is_refused_not_mangled() {
        let v = temp_vault("utf8");
        fs::write(v.root.join("Places/Bad.md"), [0x66, 0xff, 0xfe, 0x0a]).unwrap();
        assert!(v.read("Places/Bad.md").is_err());
    }

    #[test]
    fn trash_moves_to_obsidian_trash() {
        let v = temp_vault("trash");
        let c = v.read("Places/Varn.md").unwrap().unwrap();
        assert!(is_conflict(&v.trash("Places/Varn.md", Some("nope"))));
        assert!(is_ok(&v.trash("Places/Varn.md", Some(&c.hash))));
        assert!(v.root.join(".trash/Varn.md").exists());
        fs::write(v.root.join("Places/Varn.md"), "again").unwrap();
        assert!(is_ok(&v.trash("Places/Varn.md", None)));
        assert!(v.root.join(".trash/Varn 1.md").exists());
    }

    #[test]
    fn serializes_like_the_typescript_write_result() {
        let ok = serde_json::to_value(WriteResult::ok("h".into())).unwrap();
        assert_eq!(ok, serde_json::json!({"ok": true, "hash": "h"}));
        let c = serde_json::to_value(WriteResult::conflict(None)).unwrap();
        assert_eq!(c, serde_json::json!({"ok": false, "reason": "conflict"}));
    }
}
