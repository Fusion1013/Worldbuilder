//! Tauri backend: vault file commands and a debounced watcher that emits `vault-changed` events.
mod vaultfs;

use notify::{Config, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use std::collections::BTreeSet;
use std::sync::mpsc::{channel, RecvTimeoutError};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State};
use vaultfs::{is_ignored, FileContent, FileEntry, VaultFs, WriteResult};

#[derive(Default)]
struct AppState {
    vault: Mutex<Option<Arc<VaultFs>>>,
    watcher: Mutex<Option<RecommendedWatcher>>,
}

fn current(state: &State<AppState>) -> Result<Arc<VaultFs>, String> {
    state.vault.lock().unwrap().clone().ok_or_else(|| "no vault open".to_string())
}

#[derive(serde::Serialize)]
struct VaultInfo { root: String, name: String }

#[tauri::command]
fn open_vault(app: AppHandle, state: State<AppState>, path: String) -> Result<VaultInfo, String> {
    let vfs = Arc::new(VaultFs::new(&path)?);
    // let the webview load images (map backgrounds) from this vault only
    app.asset_protocol_scope().allow_directory(&vfs.root, true).map_err(|e| e.to_string())?;
    *state.watcher.lock().unwrap() = Some(start_watcher(app.clone(), vfs.clone())?);
    let info = VaultInfo {
        root: vfs.root.to_string_lossy().trim_start_matches(r"\\?\").to_string(),
        name: vfs.root.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(),
    };
    *state.vault.lock().unwrap() = Some(vfs);
    Ok(info)
}

#[tauri::command]
fn list_files(state: State<AppState>) -> Result<Vec<FileEntry>, String> { current(&state)?.list() }

#[tauri::command]
fn read_file(state: State<AppState>, path: String) -> Result<Option<FileContent>, String> { current(&state)?.read(&path) }

/// Many files in one IPC call (cold indexing). Unreadable or missing files come back as null.
#[tauri::command]
async fn read_files(state: State<'_, AppState>, paths: Vec<String>) -> Result<Vec<Option<FileContent>>, String> {
    let vfs = current(&state)?;
    Ok(paths.iter().map(|p| vfs.read(p).ok().flatten()).collect())
}

#[tauri::command]
fn write_file(state: State<AppState>, path: String, text: String, check: bool, expect_hash: Option<String>) -> Result<WriteResult, String> {
    Ok(current(&state)?.write(&path, &text, check, expect_hash.as_deref()))
}

/// Binary files arrive base64-encoded (IPC arguments are JSON).
#[tauri::command]
fn write_binary(state: State<AppState>, path: String, base64: String) -> Result<WriteResult, String> {
    use base64::Engine;
    let data = base64::engine::general_purpose::STANDARD.decode(base64.as_bytes()).map_err(|e| e.to_string())?;
    Ok(current(&state)?.write_bytes(&path, &data))
}

#[tauri::command]
fn trash_file(state: State<AppState>, path: String, expect_hash: Option<String>) -> Result<WriteResult, String> {
    Ok(current(&state)?.trash(&path, expect_hash.as_deref()))
}

/// Watch the vault; collect paths for 100 ms after the first event, then emit them in one batch.
fn start_watcher(app: AppHandle, vfs: Arc<VaultFs>) -> Result<RecommendedWatcher, String> {
    let (tx, rx) = channel();
    let mut watcher = RecommendedWatcher::new(tx, Config::default()).map_err(|e| e.to_string())?;
    watcher.watch(&vfs.root, RecursiveMode::Recursive).map_err(|e| e.to_string())?;
    std::thread::spawn(move || loop {
        let first = match rx.recv() { Ok(e) => e, Err(_) => return };   // channel closed: watcher dropped
        let mut batch = BTreeSet::new();
        let mut add = |ev: notify::Result<notify::Event>| {
            if let Ok(ev) = ev {
                if matches!(ev.kind, EventKind::Access(_)) { return; }
                for p in ev.paths { if let Some(rel) = vfs.rel(&p) { if !is_ignored(&rel) { batch.insert(rel); } } }
            }
        };
        add(first);
        let deadline = Instant::now() + Duration::from_millis(100);
        loop {
            let left = deadline.saturating_duration_since(Instant::now());
            match rx.recv_timeout(left) {
                Ok(e) => add(e),
                Err(RecvTimeoutError::Timeout) => break,
                Err(RecvTimeoutError::Disconnected) => return,
            }
        }
        if !batch.is_empty() { let _ = app.emit("vault-changed", batch.into_iter().collect::<Vec<_>>()); }
    });
    Ok(watcher)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState::default())
        .invoke_handler(tauri::generate_handler![open_vault, list_files, read_file, read_files, write_file, write_binary, trash_file])
        .run(tauri::generate_context!())
        .expect("error while running Worldbuilder");
}
