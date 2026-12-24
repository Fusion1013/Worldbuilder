/**
 * Where files come from: the Rust backend inside the desktop app, or the dev bridge over HTTP
 * when the UI runs in an ordinary browser. Both expose the same FileService to the core.
 */
import { parse as parseYaml } from "yaml";
import type { FileContent, FileEntry, FileService, VaultPath, WriteResult } from "@worldbuilder/core";

export interface VaultInfo { root: string; name: string }
export interface OpenedVault { info: VaultInfo; fs: FileService; config: Record<string, any> }

export const isTauri = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

class TauriFileService implements FileService {
  private root: string;
  private core: typeof import("@tauri-apps/api/core");
  private events: typeof import("@tauri-apps/api/event");
  constructor(root: string, core: typeof import("@tauri-apps/api/core"), events: typeof import("@tauri-apps/api/event")) {
    this.root = root; this.core = core; this.events = events;
  }
  list() { return this.core.invoke<FileEntry[]>("list_files"); }
  read(path: VaultPath) { return this.core.invoke<FileContent | null>("read_file", { path }); }
  readMany(paths: VaultPath[]) { return this.core.invoke<(FileContent | null)[]>("read_files", { paths }); }
  write(path: VaultPath, text: string, expectHash?: string | null) {
    return this.core.invoke<WriteResult>("write_file", { path, text, check: expectHash !== undefined, expectHash: expectHash ?? null });
  }
  writeBinary(path: VaultPath, data: Uint8Array) {
    let bin = "";
    for (let i = 0; i < data.length; i += 0x8000) bin += String.fromCharCode(...data.subarray(i, i + 0x8000));
    return this.core.invoke<WriteResult>("write_binary", { path, base64: btoa(bin) });
  }
  trash(path: VaultPath, expectHash?: string) { return this.core.invoke<WriteResult>("trash_file", { path, expectHash: expectHash ?? null }); }
  watch(onChange: (paths: VaultPath[]) => void) {
    let stop: (() => void) | null = null, stopped = false;
    this.events.listen<string[]>("vault-changed", (e) => onChange(e.payload)).then((un) => { if (stopped) un(); else stop = un; });
    return () => { stopped = true; stop?.(); };
  }
  assetUrl(path: VaultPath) {
    const sep = this.root.includes("\\") ? "\\" : "/";
    return this.core.convertFileSrc(this.root + sep + path.split("/").join(sep));
  }
}

class HttpFileService implements FileService {
  private async post(url: string, body: unknown) {
    const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    if (!r.ok) return { ok: false as const, reason: "error" as const, message: (await r.json()).error ?? r.statusText };
    return r.json();
  }
  async list() { return (await fetch("/api/list")).json(); }
  async read(path: VaultPath) { return (await fetch("/api/read?path=" + encodeURIComponent(path))).json(); }
  async readMany(paths: VaultPath[]) {
    const r = await fetch("/api/read-many", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ paths }) });
    return r.json();
  }
  write(path: VaultPath, text: string, expectHash?: string | null) { return this.post("/api/write", { path, text, check: expectHash !== undefined, expectHash: expectHash ?? null }); }
  async writeBinary(path: VaultPath, data: Uint8Array) {
    const r = await fetch("/api/write-binary?path=" + encodeURIComponent(path), { method: "POST", headers: { "content-type": "application/octet-stream" }, body: data as BodyInit });
    return r.json();
  }
  trash(path: VaultPath, expectHash?: string) { return this.post("/api/trash", { path, expectHash: expectHash ?? null }); }
  watch(onChange: (paths: VaultPath[]) => void) {
    const es = new EventSource("/api/events");
    es.onmessage = (e) => onChange(JSON.parse(e.data));
    return () => es.close();
  }
  assetUrl(path: VaultPath) { return "/api/asset?path=" + encodeURIComponent(path); }
}

async function readConfig(fs: FileService): Promise<Record<string, any>> {
  try {
    const c = await fs.read("_worldbuilder/config.yaml");
    const v = c ? parseYaml(c.text) : null;
    return v && typeof v === "object" ? v : {};
  } catch { return {}; }
}

const LAST_VAULT = "worldbuilder.lastVault";

/** Desktop: ask for a folder (or reopen the last one). Browser: the dev bridge's vault. */
const RECENT_VAULTS = "worldbuilder.recentVaults";
/** The vaults opened on this computer, the latest first. */
export function recentVaults(): VaultInfo[] {
  try { const v = JSON.parse(localStorage.getItem(RECENT_VAULTS) ?? "[]"); return Array.isArray(v) ? v.filter((x) => typeof x?.root === "string" && typeof x?.name === "string") : []; } catch { return []; }
}
const keepRecent = (l: VaultInfo[]) => localStorage.setItem(RECENT_VAULTS, JSON.stringify(l.slice(0, 8)));
export const forgetRecent = (root: string) => keepRecent(recentVaults().filter((x) => x.root !== root));

/** Desktop: the sample world's folder, copied into Documents the first time. */
export async function sampleWorld(): Promise<string> {
  return (await import("@tauri-apps/api/core")).invoke<string>("sample_world");
}

export async function openVault(opts: { pick: boolean; path?: string }): Promise<OpenedVault | null> {
  if (isTauri()) {
    const core = await import("@tauri-apps/api/core");
    const events = await import("@tauri-apps/api/event");
    let path: string | null = opts.path ?? (opts.pick ? null : localStorage.getItem(LAST_VAULT));
    if (!path) {
      if (!opts.pick) return null;
      const { open } = await import("@tauri-apps/plugin-dialog");
      const picked = await open({ directory: true, title: "Open a vault folder" });
      if (typeof picked !== "string") return null;
      path = picked;
    }
    const info = await core.invoke<VaultInfo>("open_vault", { path });
    localStorage.setItem(LAST_VAULT, path);
    keepRecent([info, ...recentVaults().filter((x) => x.root !== info.root)]);
    const fs = new TauriFileService(info.root, core, events);
    return { info, fs, config: await readConfig(fs) };
  }
  const r = await fetch("/api/vault");
  if (!r.ok) throw new Error("dev bridge not running");
  const fs = new HttpFileService();
  return { info: await r.json(), fs, config: await readConfig(fs) };
}

export function forgetVault() { localStorage.removeItem(LAST_VAULT); }
