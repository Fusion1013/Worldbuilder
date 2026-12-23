/**
 * FileService on Node's fs: used by the browser dev bridge and by scripts.
 * Same rules as the Rust backend: paths confined to the vault, compare-and-swap, atomic writes
 * (temp file + rename), Obsidian-style .trash folder, debounced recursive watching.
 */
import { createHash } from "node:crypto";
import { promises as fsp, watch as fsWatch, type FSWatcher } from "node:fs";
import { join, resolve, relative, sep, dirname } from "node:path";
import type { FileContent, FileEntry, FileService, VaultPath, WriteResult } from "./types.ts";

export const TMP_SUFFIX = ".wbtmp";
const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");

/** Dot-folders (.obsidian, .trash, .git) and our temp files. The `_worldbuilder` folder is listed: it holds settings and assets. */
export function isIgnored(rel: string): boolean {
  return rel.split("/").some((seg) => seg.startsWith(".")) || rel.endsWith(TMP_SUFFIX);
}

/** "castle.svg" -> "castle 1.svg"; "Varn.md" -> "Varn 1.md". */
export function numberedName(name: string, n: number): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? `${name.slice(0, dot)} ${n}${name.slice(dot)}` : `${name} ${n}`;
}

export class NodeFileService implements FileService {
  readonly root: string;
  private assetBase: string;
  constructor(root: string, assetBase = "/api/asset?path=") { this.root = resolve(root); this.assetBase = assetBase; }

  /** Vault-relative path -> absolute path; refuses anything that escapes the vault. */
  abs(path: VaultPath): string {
    const a = resolve(this.root, path);
    if (a !== this.root && !a.startsWith(this.root + sep)) throw new Error(`path outside the vault: ${path}`);
    return a;
  }

  async list(): Promise<FileEntry[]> {
    const out: FileEntry[] = [];
    const walk = async (dir: string) => {
      for (const d of await fsp.readdir(dir, { withFileTypes: true })) {
        const full = join(dir, d.name);
        const rel = relative(this.root, full).split(sep).join("/");
        if (isIgnored(rel)) continue;
        if (d.isDirectory()) await walk(full);
        else if (d.isFile()) {
          const st = await fsp.stat(full);
          out.push({ path: rel, mtime: st.mtimeMs, size: st.size });
        }
      }
    };
    await walk(this.root);
    return out;
  }

  async read(path: VaultPath): Promise<FileContent | null> {
    try {
      const b = await fsp.readFile(this.abs(path));
      // Never lossy-decode: a note that isn't valid UTF-8 must not be rewritten by us (same rule as the Rust backend).
      return { text: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(b), hash: sha(b) };
    } catch (e: any) {
      if (e.code === "ENOENT") return null;
      throw e;
    }
  }

  async readMany(paths: VaultPath[]): Promise<(FileContent | null)[]> {
    return Promise.all(paths.map((p) => this.read(p).catch(() => null)));
  }

  private async currentHash(a: string): Promise<string | null> {
    try { return sha(await fsp.readFile(a)); } catch (e: any) { if (e.code === "ENOENT") return null; throw e; }
  }

  async writeBinary(path: VaultPath, data: Uint8Array): Promise<WriteResult> {
    try {
      const a = this.abs(path);
      await fsp.mkdir(dirname(a), { recursive: true });
      const tmp = a + TMP_SUFFIX;
      await fsp.writeFile(tmp, data);
      for (let i = 0; ; i++) {
        try { await fsp.rename(tmp, a); break; }
        catch (e: any) { if (i > 50 || !["EPERM", "EBUSY", "EACCES"].includes(e.code)) throw e; await new Promise((r) => setTimeout(r, 2)); }
      }
      return { ok: true, hash: sha(Buffer.from(data)) };
    } catch (e: any) {
      return { ok: false, reason: "error", message: String(e?.message ?? e) };
    }
  }

  async write(path: VaultPath, text: string, expectHash?: string | null): Promise<WriteResult> {
    try {
      const a = this.abs(path);
      if (expectHash !== undefined) {
        const cur = await this.currentHash(a);
        if (cur !== expectHash) return { ok: false, reason: "conflict", current: await this.read(path) };
      }
      await fsp.mkdir(dirname(a), { recursive: true });
      const tmp = a + TMP_SUFFIX;
      const buf = Buffer.from(text, "utf8");
      const fh = await fsp.open(tmp, "w");
      try { await fh.writeFile(buf); await fh.sync(); } finally { await fh.close(); }
      for (let i = 0; ; i++) {
        try { await fsp.rename(tmp, a); break; }
        catch (e: any) { if (i > 50 || !["EPERM", "EBUSY", "EACCES"].includes(e.code)) throw e; await new Promise((r) => setTimeout(r, 2)); }
      }
      return { ok: true, hash: sha(buf) };
    } catch (e: any) {
      return { ok: false, reason: "error", message: String(e?.message ?? e) };
    }
  }

  async trash(path: VaultPath, expectHash?: string): Promise<WriteResult> {
    try {
      const a = this.abs(path);
      const cur = await this.currentHash(a);
      if (cur === null || (expectHash !== undefined && cur !== expectHash)) return { ok: false, reason: "conflict", current: await this.read(path).catch(() => null) };
      const trashDir = join(this.root, ".trash");
      await fsp.mkdir(trashDir, { recursive: true });
      const name = path.split("/").pop()!;
      let dest = join(trashDir, name);
      for (let n = 1; await fsp.stat(dest).then(() => true, () => false); n++) dest = join(trashDir, numberedName(name, n));
      await fsp.rename(a, dest);
      return { ok: true, hash: "" };
    } catch (e: any) {
      return { ok: false, reason: "error", message: String(e?.message ?? e) };
    }
  }

  watch(onChange: (paths: VaultPath[]) => void): () => void {
    let pending = new Set<string>();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const w: FSWatcher = fsWatch(this.root, { recursive: true }, (_ev, name) => {
      if (!name) return;
      const rel = name.toString().split(sep).join("/");
      if (isIgnored(rel)) return;
      pending.add(rel);
      if (!timer) timer = setTimeout(() => { const p = [...pending]; pending = new Set(); timer = null; onChange(p); }, 100);
    });
    return () => { w.close(); if (timer) clearTimeout(timer); };
  }

  async readBinary(path: VaultPath): Promise<Uint8Array> { return new Uint8Array(await fsp.readFile(this.abs(path))); }

  assetUrl(path: VaultPath) { return this.assetBase + encodeURIComponent(path); }
}
