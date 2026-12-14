//! Phase 0 spike: file watching, atomic writes and echo suppression on a vault folder.
//!
//! `watcher-spike <empty-or-new-dir>` runs a self-test:
//!   1. app writes (atomic: temp file + rename) must not be reported as external changes (echo suppression);
//!   2. external in-place writes (like Obsidian or a sync tool) must all be detected, with latency measured;
//!   3. app and external writers on the same files at once: no torn reads, read-before-write check catches races;
//!   4. external renames and deletes are seen; our temp files never surface.
use notify::{Config, Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use std::collections::{hash_map::DefaultHasher, HashMap, HashSet};
use std::fs;
use std::hash::{Hash, Hasher};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{channel, Receiver};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

const TMP_EXT: &str = "wbtmp";

fn hash(b: &[u8]) -> u64 { let mut h = DefaultHasher::new(); b.hash(&mut h); h.finish() }

/// What the app believes is on disk, plus the hashes of its own recent writes (for echo suppression).
#[derive(Default)]
struct State {
    known: HashMap<PathBuf, u64>,     // last content hash we read or wrote
    own_writes: HashMap<PathBuf, u64>, // hashes we wrote and haven't seen echoed yet
    external: Vec<(PathBuf, Instant)>, // detected external changes
    echoes: usize,
    removed: HashSet<PathBuf>,
    tmp_seen: usize,
}

#[derive(Debug)]
enum WriteError { Conflict }

/// Atomic write with a read-before-write check: fails if the file changed since `expect`.
fn atomic_write(st: &Arc<Mutex<State>>, path: &Path, content: &[u8], expect: Option<u64>) -> Result<(), WriteError> {
    if let Some(e) = expect {
        let cur = fs::read(path).map(|b| hash(&b)).unwrap_or(0);
        if cur != e { return Err(WriteError::Conflict); }
    }
    let tmp = path.with_extension(format!("md.{TMP_EXT}"));
    {
        let mut f = fs::File::create(&tmp).unwrap();
        f.write_all(content).unwrap();
        f.sync_all().unwrap();
    }
    let h = hash(content);
    {
        let mut s = st.lock().unwrap();
        s.own_writes.insert(path.to_path_buf(), h);
        s.known.insert(path.to_path_buf(), h);
    }
    // Windows: std::fs::rename uses MoveFileExW(MOVEFILE_REPLACE_EXISTING). Retry briefly if another
    // process (antivirus, indexer, Obsidian reading the file) holds it open.
    let mut tries = 0;
    loop {
        match fs::rename(&tmp, path) {
            Ok(_) => break,
            Err(e) if tries < 50 => { tries += 1; let _ = e; thread::sleep(Duration::from_millis(2)); }
            Err(e) => panic!("rename failed: {e}"),
        }
    }
    Ok(())
}

/// Read a file the way the indexer would; handles files that are mid-write by an external tool.
fn read_stable(path: &Path) -> Option<Vec<u8>> {
    for _ in 0..20 {
        match fs::read(path) {
            Ok(b) => return Some(b),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return None,
            Err(_) => thread::sleep(Duration::from_millis(5)), // sharing violation while another process writes
        }
    }
    None
}

fn handle_batch(st: &Arc<Mutex<State>>, paths: HashSet<PathBuf>) {
    for p in paths {
        if p.extension().map(|e| e == TMP_EXT).unwrap_or(false) { st.lock().unwrap().tmp_seen += 1; continue; }
        if p.extension().map(|e| e != "md").unwrap_or(true) { continue; }
        let content = read_stable(&p);
        let mut s = st.lock().unwrap();
        match content {
            None => { s.known.remove(&p); s.removed.insert(p); }
            Some(b) => {
                let h = hash(&b);
                if s.own_writes.get(&p) == Some(&h) { s.own_writes.remove(&p); s.echoes += 1; continue; }
                if s.known.get(&p) == Some(&h) { continue; } // metadata-only or duplicate event
                s.known.insert(p.clone(), h);
                s.removed.remove(&p);
                s.external.push((p, Instant::now()));
            }
        }
    }
}

/// Debounce: collect events for 100 ms after the first one, then process the set of touched paths.
fn run_watch_loop(rx: Receiver<notify::Result<Event>>, st: Arc<Mutex<State>>) {
    loop {
        let first = match rx.recv() { Ok(e) => e, Err(_) => return };
        let mut batch: HashSet<PathBuf> = HashSet::new();
        let mut add = |ev: notify::Result<Event>| if let Ok(ev) = ev {
            if matches!(ev.kind, EventKind::Access(_)) { return; }
            batch.extend(ev.paths);
        };
        add(first);
        let deadline = Instant::now() + Duration::from_millis(100);
        while let Some(left) = deadline.checked_duration_since(Instant::now()) {
            match rx.recv_timeout(left) { Ok(e) => add(e), Err(_) => break }
        }
        handle_batch(&st, batch);
    }
}

fn note(id: usize, rev: usize, pad: usize) -> Vec<u8> {
    let mut s = format!("---\ntype: city\nrev: {rev}\n---\n# Note {id}\n");
    s.push_str(&"Lorem ipsum dolor sit amet. ".repeat(pad));
    s.push_str(&format!("\nEND {id} {rev}\n"));
    s.into_bytes()
}

fn wait_quiet(st: &Arc<Mutex<State>>) {
    // wait until no new external events for 500 ms
    let mut last = usize::MAX;
    loop {
        thread::sleep(Duration::from_millis(500));
        let n = { let s = st.lock().unwrap(); s.external.len() + s.echoes + s.removed.len() };
        if n == last { return; }
        last = n;
    }
}

fn main() {
    let dir = PathBuf::from(std::env::args().nth(1).expect("usage: watcher-spike <dir>"));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(dir.join("Places")).unwrap();
    let n = 200;
    let path = |i: usize| dir.join("Places").join(format!("Note {i}.md"));
    for i in 0..n { fs::write(path(i), note(i, 0, 20)).unwrap(); }

    let st = Arc::new(Mutex::new(State::default()));
    for i in 0..n { let b = fs::read(path(i)).unwrap(); st.lock().unwrap().known.insert(path(i), hash(&b)); }
    let (tx, rx) = channel();
    let mut watcher = RecommendedWatcher::new(tx, Config::default()).unwrap();
    watcher.watch(&dir, RecursiveMode::Recursive).unwrap();
    let st2 = st.clone();
    thread::spawn(move || run_watch_loop(rx, st2));
    thread::sleep(Duration::from_millis(300));

    // ---- 1. app writes only ----
    let t = Instant::now();
    for k in 0..500 { let i = (k * 7) % n; atomic_write(&st, &path(i), &note(i, k + 1, 20), None).unwrap(); }
    let w = t.elapsed();
    wait_quiet(&st);
    let (ext1, echo1, tmp1) = { let s = st.lock().unwrap(); (s.external.len(), s.echoes, s.tmp_seen) };
    println!("1. app writes: 500 atomic writes in {:?} ({:.2} ms each)", w, w.as_secs_f64() * 1000.0 / 500.0);
    println!("   echoes suppressed: {echo1}, false 'external' changes: {ext1}, temp-file events filtered: {tmp1}");

    // ---- 2. external in-place writes, one at a time, latency measured ----
    let mut lat = vec![];
    for k in 0..100 {
        let i = (k * 13) % n;
        let before = st.lock().unwrap().external.len();
        let t = Instant::now();
        fs::write(path(i), note(i, 10_000 + k, 20)).unwrap();
        loop {
            if st.lock().unwrap().external.len() > before { lat.push(t.elapsed()); break; }
            if t.elapsed() > Duration::from_secs(3) { println!("   MISSED external write to {i}"); break; }
            thread::sleep(Duration::from_millis(1));
        }
    }
    lat.sort();
    println!("2. external writes: {}/100 detected; latency median {:?}, p95 {:?}, max {:?} (includes 100 ms debounce)",
        lat.len(), lat[lat.len() / 2], lat[lat.len() * 95 / 100], lat[lat.len() - 1]);

    // ---- 3. app and external writer on the same files at the same time ----
    let ext_dir = dir.clone();
    let stop = Arc::new(Mutex::new(false));
    let stop2 = stop.clone();
    let external = thread::spawn(move || {
        let mut k = 0usize;
        while !*stop2.lock().unwrap() {
            let i = (k * 3) % 20; // hammer the first 20 files
            let _ = fs::write(ext_dir.join("Places").join(format!("Note {i}.md")), note(i, 50_000 + k, 200));
            k += 1;
            thread::sleep(Duration::from_millis(1));
        }
        k
    });
    let (mut ok, mut conflicts, mut torn) = (0, 0, 0);
    for k in 0..400 {
        let i = k % 20;
        // the app's edit: read, modify, write back if the file didn't change meanwhile
        let Some(cur) = read_stable(&path(i)) else { continue };
        let text = String::from_utf8_lossy(&cur);
        if !text.trim_end().ends_with(&format!("END {i}").as_str()[..]) && !text.contains(&format!("END {i} ")) { torn += 1; }
        thread::sleep(Duration::from_millis(3)); // the user's edit takes a moment; the external tool keeps writing
        match atomic_write(&st, &path(i), &note(i, 90_000 + k, 200), Some(hash(&cur))) {
            Ok(_) => ok += 1,
            Err(WriteError::Conflict) => conflicts += 1,
        }
    }
    *stop.lock().unwrap() = true;
    let ext_writes = external.join().unwrap();
    wait_quiet(&st);
    // final consistency: index matches disk for every file
    let mut mismatched = 0;
    for i in 0..n {
        let disk = hash(&fs::read(path(i)).unwrap());
        if st.lock().unwrap().known.get(&path(i)) != Some(&disk) { mismatched += 1; }
    }
    println!("3. concurrent: {ok} app writes, {conflicts} refused by read-before-write check, {ext_writes} external writes,");
    println!("   torn reads seen by the app: {torn}, index entries out of sync with disk after settling: {mismatched}");

    // ---- 4. renames and deletes from outside ----
    for i in 150..160 { fs::rename(path(i), dir.join("Places").join(format!("Renamed {i}.md"))).unwrap(); }
    for i in 160..170 { fs::remove_file(path(i)).unwrap(); }
    wait_quiet(&st);
    let s = st.lock().unwrap();
    let renamed_seen = (150..160).filter(|i| s.known.contains_key(&dir.join("Places").join(format!("Renamed {i}.md")))).count();
    let removed_seen = (150..170).filter(|&i| s.removed.contains(&path(i))).count();
    println!("4. external renames: {renamed_seen}/10 new paths indexed; removals seen: {removed_seen}/20 (10 renamed-away + 10 deleted)");
    let leftover_tmp = fs::read_dir(dir.join("Places")).unwrap().filter(|e| e.as_ref().unwrap().path().extension().map(|x| x == TMP_EXT).unwrap_or(false)).count();
    println!("   leftover temp files: {leftover_tmp}");
}
