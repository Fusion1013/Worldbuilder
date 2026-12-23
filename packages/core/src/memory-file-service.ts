import type { FileContent, FileEntry, FileService, VaultPath, WriteResult } from "./types.ts";

/** FNV-1a 64-bit, hex. Only used by in-memory and test file services. */
export function fnv1a(text: string): string {
  let h = 0xcbf29ce484222325n;
  for (let i = 0; i < text.length; i++) { h ^= BigInt(text.charCodeAt(i)); h = (h * 0x100000001b3n) & 0xffffffffffffffffn; }
  return h.toString(16).padStart(16, "0");
}

/**
 * A vault held in memory. Like a real watcher, it reports every change, including the vault's own
 * writes, so echo suppression is exercised. Use `external*` methods to simulate Obsidian or sync tools.
 */
export class MemoryFileService implements FileService {
  files = new Map<VaultPath, string>();
  trashed: { path: VaultPath; text: string }[] = [];
  private listeners = new Set<(paths: VaultPath[]) => void>();
  writes = 0;

  constructor(initial: Record<VaultPath, string> = {}) { for (const [p, t] of Object.entries(initial)) this.files.set(p, t); }

  async list(): Promise<FileEntry[]> {
    return [...this.files.keys()].map((path) => ({ path, mtime: 0, size: this.files.get(path)!.length }));
  }
  async read(path: VaultPath): Promise<FileContent | null> {
    const t = this.files.get(path);
    return t === undefined ? null : { text: t, hash: fnv1a(t) };
  }
  async readMany(paths: VaultPath[]): Promise<(FileContent | null)[]> { return Promise.all(paths.map((p) => this.read(p))); }
  /** Binary files are kept as a marker string; tests only need to see that they exist. */
  binaries = new Map<VaultPath, Uint8Array>();
  async writeBinary(path: VaultPath, data: Uint8Array): Promise<WriteResult> {
    this.binaries.set(path, data);
    this.files.set(path, `<binary ${data.length} bytes>`);
    this.notify([path]);
    return { ok: true, hash: fnv1a(String(data.length)) };
  }
  async readBinary(path: VaultPath): Promise<Uint8Array> { const b = this.binaries.get(path); if (!b) throw new Error("can't be read"); return b; }
  async write(path: VaultPath, text: string, expectHash?: string | null): Promise<WriteResult> {
    const cur = this.files.get(path);
    if (expectHash !== undefined) {
      const curHash = cur === undefined ? null : fnv1a(cur);
      if (curHash !== expectHash) return { ok: false, reason: "conflict", current: cur === undefined ? null : { text: cur, hash: curHash! } };
    }
    this.files.set(path, text);
    this.writes++;
    this.notify([path]);
    return { ok: true, hash: fnv1a(text) };
  }
  async trash(path: VaultPath, expectHash?: string): Promise<WriteResult> {
    const cur = this.files.get(path);
    if (cur === undefined) return { ok: false, reason: "conflict", current: null };
    if (expectHash !== undefined && fnv1a(cur) !== expectHash) return { ok: false, reason: "conflict", current: { text: cur, hash: fnv1a(cur) } };
    this.files.delete(path);
    this.trashed.push({ path, text: cur });
    this.notify([path]);
    return { ok: true, hash: "" };
  }
  watch(onChange: (paths: VaultPath[]) => void) { this.listeners.add(onChange); return () => { this.listeners.delete(onChange); }; }
  assetUrl(path: VaultPath) { return `memory://${path}`; }

  /** Simulate another program writing the file. */
  externalWrite(path: VaultPath, text: string) { this.files.set(path, text); this.notify([path]); }
  externalDelete(path: VaultPath) { this.files.delete(path); this.notify([path]); }
  externalRename(from: VaultPath, to: VaultPath) { const t = this.files.get(from)!; this.files.delete(from); this.files.set(to, t); this.notify([from, to]); }

  private notify(paths: VaultPath[]) {
    // asynchronous, like a real watcher
    setTimeout(() => { for (const l of this.listeners) l(paths); }, 0);
  }
}
