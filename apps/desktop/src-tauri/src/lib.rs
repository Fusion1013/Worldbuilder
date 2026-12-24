//! Tauri backend: vault file commands and a debounced watcher that emits `vault-changed` events.
mod vaultfs;

use notify::{Config, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use std::collections::BTreeSet;
use std::sync::mpsc::{channel, RecvTimeoutError};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Emitter, Manager, State, Url, WebviewUrl, WebviewWindowBuilder};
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

/// Copy a folder, leaving out Obsidian's own folders and trash.
fn copy_dir(from: &std::path::Path, to: &std::path::Path) -> std::io::Result<()> {
    std::fs::create_dir_all(to)?;
    for e in std::fs::read_dir(from)? {
        let e = e?;
        if e.file_name().to_string_lossy().starts_with('.') { continue; }
        let dest = to.join(e.file_name());
        if e.file_type()?.is_dir() { copy_dir(&e.path(), &dest)?; } else { std::fs::copy(e.path(), &dest)?; }
    }
    Ok(())
}

/// The sample world's folder: a copy in Documents, made the first time and the user's to change after that.
#[tauri::command]
async fn sample_world(app: AppHandle) -> Result<String, String> {
    let home = app.path().document_dir().map_err(|e| e.to_string())?.join("Worldbuilder");
    let to = home.join("Erathis");
    if !to.exists() {
        let from = app.path().resource_dir().map_err(|e| e.to_string())?.join("sample").join("Erathis");
        if !from.is_dir() { return Err("this copy of the app came without the sample world".into()); }
        // under another name first, so a copy that is cut short isn't taken for the whole
        let part = home.join(".Erathis.part");
        if part.exists() { std::fs::remove_dir_all(&part).map_err(|e| e.to_string())?; }
        copy_dir(&from, &part).and_then(|_| std::fs::rename(&part, &to)).map_err(|e| format!("the sample world couldn't be copied: {e}"))?;
    }
    Ok(to.to_string_lossy().into_owned())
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

/// The page dockview opens for a popped-out panel: the only address `window.open` may use.
fn is_popout(url: &Url) -> bool {
    url.path() == "/popout.html" && match (url.scheme(), url.host_str(), url.port()) {
        ("http", Some("localhost"), Some(1420)) | ("http", Some("tauri.localhost"), None) | ("tauri", Some("localhost"), None) => true,
        _ => false,
    }
}

/// The main window, made here and not from the config so that pop-out windows can turn off Tauri's own
/// file-drop handler too: on Windows it blocks every drag inside the page (config `onNewWindow` can't do that).
/// Pop-outs are labelled `main-created-<n>`, which popoutWindows.ts looks for.
fn open_main_window(app: &AppHandle) -> tauri::Result<()> {
    let config = app.config().app.windows[0].clone();
    let handle = app.clone();
    WebviewWindowBuilder::from_config(app, &config)?
        .on_new_window(move |url, features| {
            if !is_popout(&url) { return NewWindowResponse::Deny; }
            let label = (0..).map(|n| format!("main-created-{n}")).find(|l| handle.get_webview_window(l).is_none()).unwrap();
            let blank = WebviewUrl::External("about:blank".parse().unwrap());
            let window = WebviewWindowBuilder::new(&handle, label, blank)
                .window_features(features)
                .disable_drag_drop_handler()
                .on_document_title_changed(|window, title| { let _ = window.set_title(&title); })
                .on_navigation(|url| url.as_str() == "about:blank" || is_popout(url))
                .title(url.as_str())
                .build();
            match window {
                Ok(window) => NewWindowResponse::Create { window },
                Err(e) => { eprintln!("could not open a pop-out window: {e}"); NewWindowResponse::Deny }
            }
        })
        .build()?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState::default())
        .invoke_handler(tauri::generate_handler![open_vault, sample_world, list_files, read_file, read_files, write_file, write_binary, trash_file])
        .setup(|app| Ok(open_main_window(app.handle())?))
        .run(tauri::generate_context!())
        .expect("error while running Worldbuilder");
}

#[cfg(test)]
mod tests {
    use super::is_popout;

    #[test]
    fn only_the_popout_page_may_open_a_window() {
        for ok in ["http://localhost:1420/popout.html", "http://tauri.localhost/popout.html", "tauri://localhost/popout.html"] {
            assert!(is_popout(&ok.parse().unwrap()), "{ok}");
        }
        for no in ["https://example.com/popout.html", "http://localhost:9999/popout.html", "http://tauri.localhost/index.html", "http://tauri.localhost.example.com/popout.html"] {
            assert!(!is_popout(&no.parse().unwrap()), "{no}");
        }
    }
}
