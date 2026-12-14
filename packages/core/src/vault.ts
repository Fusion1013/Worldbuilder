import { LinkResolver } from "./links.ts";
import { applyMutation, MutationError, type Mutation } from "./mutations.ts";
import { parseNoteRecord } from "./note.ts";
import type { FileContent, FileService, NoteRecord, VaultPath } from "./types.ts";
import type { QueryContext } from "./query.ts";
import { parseSchema, SchemaSet, TYPES_FOLDER, validateNote, type Hint } from "./schema.ts";
import { CONFIG_PATH, isSecret, parseConfig, parseMapNote, projector, WB_FOLDER, type Box, type MapInfo, type SpaceDef, type WorldConfig } from "./world.ts";
import { Calendar, CALENDARS_FOLDER, parseCalendarYaml, type CalendarDef } from "./calendar.ts";
import { CalendarSet, TimeEngine, type Cursor } from "./time.ts";
import { fnv1a } from "./memory-file-service.ts";
import type { Place } from "./types.ts";

/** Where Calendarium (and its predecessor, Fantasy Calendar) keep their settings. */
export const CALENDARIUM_PATHS = [".obsidian/plugins/calendarium/data.json", ".obsidian/plugins/fantasy-calendar/data.json"];

export interface Bookmark { name: string; day: number; kind: "present" | "session" | "config" }

/** Ordinary notes: Markdown outside the Worldbuilder folder. */
export const isNotePath = (p: VaultPath) => /\.md$/i.test(p) && !p.startsWith(WB_FOLDER + "/");
/** Settings files the vault keeps as text: config, schemas, calendars... */
export const isWorldFile = (p: VaultPath) => p.startsWith(WB_FOLDER + "/") && /\.(ya?ml|json)$/i.test(p) && !p.startsWith(WB_FOLDER + "/assets/");

/** Undo/redo refused because a file no longer matches the history. */
export class StaleHistoryError extends MutationError {}

export interface VaultChange {
  source: "load" | "external" | "local" | "undo" | "redo";
  changed: VaultPath[];   // created or modified
  removed: VaultPath[];
  /** Config, schemas or assets changed. */
  world?: boolean;
}

export interface FileChangeRecord { path: VaultPath; before: FileContent | null; after: FileContent | null }
export interface UndoEntry { label: string; changes: FileChangeRecord[] }

export type ApplyResult = { ok: true; entry: UndoEntry } | { ok: false; error: string };

export interface VaultOptions { defaultSpace?: string; concurrency?: number }

/**
 * The in-memory model of a vault, kept in step with disk.
 * - Every change goes through apply(): compare-and-swap writes, replay on conflict, one undo step.
 * - Watcher events for our own writes are recognised by hash and ignored (echo suppression).
 */
export class Vault {
  readonly notes = new Map<VaultPath, NoteRecord>();
  /** Non-note files (images, shapes...) by lower-case file name and by lower-case path. */
  readonly assets = new Map<string, VaultPath>();
  /** Asset path -> modification time (used to bust image caches after an override is replaced). */
  readonly assetMtime = new Map<VaultPath, number>();
  /** Text files under `_worldbuilder/` (config, schemas). */
  readonly files = new Map<VaultPath, FileContent>();
  config: WorldConfig = parseConfig(null);
  schemas = new SchemaSet();
  calendars = new CalendarSet();
  time!: TimeEngine;
  /** Calendarium's settings file, read when the vault opens (dot-folders aren't watched). */
  calendarium: { path: string; text: string } | null = null;
  private fallbackSpace: string;
  private assetTimer: ReturnType<typeof setTimeout> | null = null;
  private resolver = new LinkResolver([]);
  private backlinkCache: Map<VaultPath, Set<VaultPath>> | null = null;
  private aliasIndex: Map<string, VaultPath> | null = null;
  private listeners = new Set<(c: VaultChange) => void>();
  private ownWrites = new Map<VaultPath, Set<string>>();   // hashes we wrote and haven't seen echoed
  private undoStack: UndoEntry[] = [];
  private redoStack: UndoEntry[] = [];
  private queue: Promise<unknown> = Promise.resolve();      // serialises mutations and external reloads
  private stopWatching: (() => void) | null = null;
  private concurrency: number;
  version = 0;
  lastExternalChange: { paths: VaultPath[]; at: number } | null = null;

  readonly fs: FileService;

  constructor(fs: FileService, opts: VaultOptions = {}) {
    this.fs = fs;
    this.fallbackSpace = opts.defaultSpace ?? "world";
    this.concurrency = opts.concurrency ?? 32;
    this.time = this.makeTime();
  }

  private makeTime() {
    return new TimeEngine({
      calendars: this.calendars,
      isA: (a, b) => this.schemas.isA(a, b),
      temporal: (type, key) => this.schemas.field(type, key)?.temporal,
      resolve: (t) => this.resolve(t),
      get: (p) => this.notes.get(p),
      defaultSpace: this.defaultSpace,
    });
  }

  // ---------- loading and watching ----------

  async load(): Promise<{ notes: number; ms: number }> {
    const t0 = performance.now();
    const all = await this.fs.list();
    for (const e of all) if (!isNotePath(e.path) && !isWorldFile(e.path)) this.addAsset(e.path, e.mtime);
    // settings first: the default space decides how notes are parsed
    for (const e of all) if (isWorldFile(e.path)) { const c = await this.fs.read(e.path).catch(() => null); if (c) this.files.set(e.path, c); }
    await this.readCalendarium();
    this.rebuildWorld(false);
    const paths = all.filter((e) => isNotePath(e.path)).map((e) => e.path);
    if (this.fs.readMany) {
      // batches of 500, a few in flight: keeps IPC/HTTP overhead per note tiny
      const batches: string[][] = [];
      for (let k = 0; k < paths.length; k += 500) batches.push(paths.slice(k, k + 500));
      let b = 0;
      const worker = async () => {
        while (b < batches.length) {
          const batch = batches[b++];
          const contents = await this.fs.readMany!(batch);
          contents.forEach((c, j) => { if (c) this.setRecord(batch[j], c); });
        }
      };
      await Promise.all(Array.from({ length: Math.min(4, batches.length) }, worker));
    } else {
      let i = 0;
      const worker = async () => {
        while (i < paths.length) {
          const p = paths[i++];
          const c = await this.fs.read(p);
          if (c) this.setRecord(p, c);
        }
      };
      await Promise.all(Array.from({ length: Math.min(this.concurrency, paths.length) }, worker));
    }
    this.emit({ source: "load", changed: [...this.notes.keys()], removed: [] });
    return { notes: this.notes.size, ms: performance.now() - t0 };
  }

  watch() {
    this.stopWatching?.();
    this.stopWatching = this.fs.watch((paths) => {
      const text = paths.filter((p) => isNotePath(p) || isWorldFile(p));
      if (text.length) this.enqueue(() => this.reloadPaths(text));
      // a changed folder name can mean anything inside it moved: refresh assets for any non-text path
      if (paths.some((p) => !isNotePath(p) && !isWorldFile(p))) this.scheduleAssetRefresh();
    });
  }

  close() { this.stopWatching?.(); this.stopWatching = null; this.listeners.clear(); if (this.assetTimer) clearTimeout(this.assetTimer); }

  /** Re-list attachments (they can't be read as text, so a list is the only way to see deletions). */
  scheduleAssetRefresh(delay = 150) {
    if (this.assetTimer) clearTimeout(this.assetTimer);
    this.assetTimer = setTimeout(() => { this.assetTimer = null; void this.enqueue(() => this.refreshAssets()); }, delay);
  }

  async refreshAssets() {
    const all = await this.fs.list();
    const before = JSON.stringify([...this.assetMtime]);
    this.assets.clear(); this.assetMtime.clear();
    for (const e of all) if (!isNotePath(e.path) && !isWorldFile(e.path)) this.addAsset(e.path, e.mtime);
    if (JSON.stringify([...this.assetMtime]) !== before) this.emit({ source: "external", changed: [], removed: [], world: true });
  }

  private async reloadPaths(paths: VaultPath[]) {
    const changed: VaultPath[] = [], removed: VaultPath[] = [];
    let world = false;
    for (const path of new Set(paths)) {
      let c: FileContent | null;
      try { c = await this.fs.read(path); } catch { continue; }   // e.g. not UTF-8: leave our copy alone
      const own = this.ownWrites.get(path);
      if (c === null) {
        if (own?.has("<deleted>")) { own.delete("<deleted>"); continue; }
        if (this.hashOf(path) !== undefined) { this.removeRecord(path); removed.push(path); world ||= isWorldFile(path); }
        continue;
      }
      if (own?.has(c.hash)) { own.delete(c.hash); if (this.hashOf(path) === c.hash) continue; }
      if (this.hashOf(path) === c.hash) continue;   // touched but unchanged
      this.setRecord(path, c);
      changed.push(path);
      world ||= isWorldFile(path);
    }
    if (world) this.rebuildWorld(true);
    if (changed.length || removed.length) {
      this.lastExternalChange = { paths: [...changed, ...removed], at: Date.now() };
      this.emit({ source: "external", changed, removed, world });
    }
  }

  // ---------- queries ----------

  subscribe(fn: (c: VaultChange) => void): () => void { this.listeners.add(fn); return () => this.listeners.delete(fn); }

  get(path: VaultPath) { return this.notes.get(path); }

  resolve(target: string): VaultPath | undefined { return this.resolver.resolve(target); }

  private addAsset(path: VaultPath, mtime = 0) {
    this.assets.set(path.toLowerCase(), path);
    const name = "name:" + path.split("/").pop()!.toLowerCase();
    // vault attachments win over world assets when an image name is ambiguous
    if (!this.assets.has(name) || !path.startsWith(WB_FOLDER + "/")) this.assets.set(name, path);
    this.assetMtime.set(path, mtime);
  }

  /** URL for an asset, changing whenever the file does. */
  assetUrl(path: VaultPath): string {
    const u = this.fs.assetUrl(path);
    const m = this.assetMtime.get(path);
    return m ? u + (u.includes("?") ? "&" : "?") + "v=" + Math.round(m) : u;
  }

  /** Write a binary asset (no undo: the asset manager offers Reset instead). */
  async writeAsset(path: VaultPath, data: Uint8Array): Promise<string | null> {
    if (!this.fs.writeBinary) return "this file service can't write binary files";
    const r = await this.fs.writeBinary(path, data);
    if (!r.ok) return r.reason === "error" ? r.message : "conflict";
    await this.enqueue(() => this.refreshAssets());
    return null;
  }

  async removeAsset(path: VaultPath): Promise<string | null> {
    const r = await this.fs.trash(path);
    if (!r.ok) return r.reason === "error" ? r.message : "the file is already gone";
    await this.enqueue(() => this.refreshAssets());
    return null;
  }

  // ---------- world: config, schemas, spaces, maps ----------

  get defaultSpace(): string { return this.config.defaultSpace || this.fallbackSpace; }

  /** Recompute config and schemas from the world files. Reparses notes if the default space changed. */
  private rebuildWorld(reparse: boolean) {
    const prevDefault = this.defaultSpace;
    const cfg = this.files.get(CONFIG_PATH);
    this.config = parseConfig(cfg?.text);
    if (!cfg) this.config.defaultSpace = this.fallbackSpace;
    const schemas = [];
    for (const [p, c] of this.files) {
      if (!p.startsWith(TYPES_FOLDER + "/") || !/\.ya?ml$/i.test(p)) continue;
      schemas.push(parseSchema(p.slice(TYPES_FOLDER.length + 1).replace(/\.ya?ml$/i, ""), c.text, p));
    }
    this.schemas = new SchemaSet(schemas);
    const defs: CalendarDef[] = [], calErrors: string[] = [];
    for (const [p, c] of this.files) {
      if (!p.startsWith(CALENDARS_FOLDER + "/") || !/\.ya?ml$/i.test(p)) continue;
      const id = p.slice(CALENDARS_FOLDER.length + 1).replace(/\.ya?ml$/i, "");
      const r = parseCalendarYaml(id, c.text);
      if (r.def) defs.push(r.def);
      calErrors.push(...r.errors.map((e) => `calendars/${id}.yaml ${e}`));
    }
    defs.sort((a, b) => a.id.localeCompare(b.id));
    this.calendars = new CalendarSet(defs, this.config.defaultCalendar, calErrors);
    this.time = this.makeTime();
    if (reparse && prevDefault !== this.defaultSpace) for (const n of [...this.notes.values()]) this.setRecord(n.path, n);
  }

  // ---------- time ----------

  /** The world's present (config `present`), or null if not set. */
  present(): number | null {
    const p = this.config.present;
    if (!p) return null;
    const r = this.calendars.parse(p);
    return "error" in r ? null : r.from;
  }

  /** Problems with calendars and the present date, for a banner. */
  timeErrors(): string[] {
    const out = [...this.calendars.errors];
    if (this.config.present && this.present() === null) out.push(`present "${this.config.present}" isn't a date in ${this.calendars.default.name}`);
    for (const [k, v] of Object.entries(this.config.bookmarks)) if ("error" in this.calendars.parse(v)) out.push(`bookmark "${k}": "${v}" isn't a date`);
    return out;
  }

  /** Named dates for time bars: Present, Last session, then config bookmarks by date. */
  bookmarks(): Bookmark[] {
    const out: Bookmark[] = [];
    const pr = this.present();
    if (pr !== null) out.push({ name: "Present", day: pr, kind: "present" });
    const last = this.time.lastSession(this.notes.values());
    if (last) out.push({ name: `Last session (${last.note.title})`, day: last.day, kind: "session" });
    const conf: Bookmark[] = [];
    for (const [k, v] of Object.entries(this.config.bookmarks)) { const r = this.calendars.parse(v); if (!("error" in r)) conf.push({ name: k, day: r.from, kind: "config" }); }
    return [...out, ...conf.sort((a, b) => a.day - b.day)];
  }

  /** Existence span of the note a link points to. */
  spanOf(target: string): [number, number] | undefined {
    const p = this.resolveLoose(target);
    const n = p ? this.notes.get(p) : undefined;
    if (!n) return undefined;
    const t = this.time.noteTime(n);
    return [t.from, t.to];
  }

  /**
   * Notes on a space's map at a time: placed by (dated) coords or by an `at` link, existing then
   * (or lingering for `linger(n)` days after their end). Timeless: everything placed.
   */
  placedAt(space: string, t: Cursor, linger: (n: NoteRecord) => number = () => 0): { n: NoteRecord; place: Place }[] {
    const out: { n: NoteRecord; place: Place }[] = [];
    for (const n of this.notes.values()) {
      if (n.data["map-hidden"] === true) continue;
      const simple = !n.data.at && !Object.keys(n.data).some((k) => k.startsWith("coords@") || k.startsWith("space@"));
      const place = simple ? n.place : this.time.placeAt(n, t);
      if (!place || place.space !== space) continue;
      if (t !== null && !this.time.exists(n, t, linger(n))) continue;
      out.push({ n, place });
    }
    return out;
  }

  /** Re-read Calendarium's settings (it lives in a dot-folder, which the watcher skips). */
  async readCalendarium(): Promise<void> {
    this.calendarium = null;
    for (const path of CALENDARIUM_PATHS) {
      const c = await this.fs.read(path).catch(() => null);
      if (c) { this.calendarium = { path, text: c.text }; return; }
    }
  }

  /** Calendars defined in Calendarium, converted, each with a hash of its source to notice drift. */
  calendariumCalendars(): { def: CalendarDef; hash: string }[] {
    if (!this.calendarium) return [];
    let data: any;
    try { data = JSON.parse(this.calendarium.text); } catch { return []; }
    const list: any[] = Array.isArray(data?.calendars) ? data.calendars : [];
    const out: { def: CalendarDef; hash: string }[] = [];
    for (const c of list) {
      try {
        const def = Calendar.defFromCalendarium(c);
        new Calendar(def);
        out.push({ def, hash: fnv1a(JSON.stringify(c.static ?? {})) });
      } catch { /* a calendar we can't use */ }
    }
    return out;
  }

  /** Imported calendars whose Calendarium source has changed since. */
  calendarDrift(): { id: string; name: string }[] {
    const src = new Map(this.calendariumCalendars().map((c) => [c.def.importedFrom, c.hash]));
    return this.calendars.list.filter((c) => c.def.importedFrom && src.has(c.def.importedFrom) && src.get(c.def.importedFrom) !== c.def.importHash)
      .map((c) => ({ id: c.id, name: c.name }));
  }

  /** Spaces from config, map notes and placed notes. */
  spaces(): string[] {
    const s = new Set([this.defaultSpace, ...Object.keys(this.config.spaces)]);
    for (const n of this.notes.values()) if (n.place) s.add(n.place.space);
    for (const n of this.notes.values()) if (n.type === "map") s.add(parseMapNote(n, this.defaultSpace).space);
    return [...s].sort();
  }

  spaceDef(space: string): SpaceDef { return this.config.spaces[space] ?? { name: space }; }

  /** Root-first chain of spaces down to `space`: ["world", "varn", "drowned-lantern"]. */
  spaceChain(space: string): string[] {
    const out = [space];
    for (let p = this.spaceDef(space).parent; p && !out.includes(p); p = this.spaceDef(p).parent) out.unshift(p);
    return out;
  }

  childSpaces(space: string): SpaceDef[] { return Object.values(this.config.spaces).filter((d) => d.parent === space); }

  /** The note a space is anchored at, if it resolves. */
  anchorNote(space: string): NoteRecord | undefined {
    const a = this.spaceDef(space).anchor;
    const p = a ? this.resolve(a) : undefined;
    return p ? this.notes.get(p) : undefined;
  }

  /** Child spaces anchored at this note (drill-down targets). */
  spacesAnchoredAt(path: VaultPath): SpaceDef[] {
    return Object.values(this.config.spaces).filter((d) => d.anchor && this.resolve(d.anchor) === path);
  }

  /** The space's own extent: config bounds, else its first map's bounds, else the box around its places. */
  spaceBounds(space: string): Box | undefined {
    const d = this.spaceDef(space);
    if (d.bounds) return d.bounds;
    const m = this.maps(space).find((m) => m.bounds);
    if (m?.bounds) return m.bounds;
    const pts = this.placed(space).map((n) => n.place!);
    if (pts.length < 2) return undefined;
    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
    const b: Box = [[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]];
    return b[0][0] < b[1][0] && b[0][1] < b[1][1] ? b : undefined;
  }

  /** Maps a point in a child space onto its parent (needs an `extent`). */
  projectorFor(space: string) {
    const d = this.spaceDef(space);
    const b = this.spaceBounds(space);
    return d.extent && b ? projector(b, d.extent) : undefined;
  }

  /** All map notes, or those of one space, sorted by title. */
  maps(space?: string): MapInfo[] {
    const out: MapInfo[] = [];
    for (const n of this.notes.values()) {
      if (n.type !== "map") continue;
      const m = parseMapNote(n, this.defaultSpace);
      if (space === undefined || m.space === space) out.push(m);
    }
    return out.sort((a, b) => a.title.localeCompare(b.title));
  }

  isSecret(n: NoteRecord): boolean { return isSecret(n, this.config); }

  /** Resolve a link target, falling back to aliases (for queries and pickers; Obsidian links don't use aliases). */
  resolveLoose(name: string): VaultPath | undefined {
    const p = this.resolver.resolve(name);
    if (p) return p;
    if (!this.aliasIndex) {
      this.aliasIndex = new Map();
      for (const n of this.notes.values()) for (const a of n.aliases) if (!this.aliasIndex.has(a.toLowerCase())) this.aliasIndex.set(a.toLowerCase(), n.path);
    }
    return this.aliasIndex.get(name.trim().toLowerCase());
  }

  /** What the query language needs from the vault, at a time cursor (undefined/null: timeless). */
  queryContext(cursor: Cursor = null): QueryContext {
    const time = this.time;
    return {
      resolve: (t) => this.resolveLoose(t), isA: (a, b) => this.schemas.isA(a, b), isSecret: (n) => this.isSecret(n),
      time: {
        cursor,
        span: (n) => { const s = time.noteTime(n); return [s.from, s.to]; },
        spanOf: (t) => this.spanOf(t),
        valueAt: (n, key) => time.valueAt(n, key, cursor),
        parse: (text) => { const r = this.calendars.parse(text); return "error" in r ? r.error : [r.from, r.to]; },
      },
    };
  }

  /** Type of the note a link points to (undefined: no such note). */
  typeOf(target: string): string | undefined { const p = this.resolve(target); return p ? this.notes.get(p)?.type : undefined; }

  hints(n: NoteRecord): Hint[] { return validateNote(n, this.schemas, (t) => this.typeOf(t)); }

  /** Text of a world file, or null. */
  fileText(path: VaultPath): string | null { return this.files.get(path)?.text ?? null; }

  private hashOf(path: VaultPath): string | undefined { return this.notes.get(path)?.hash ?? this.files.get(path)?.hash; }

  /** Resolve an attachment reference such as "[[erathis.png]]" or "Assets/maps/erathis.png". */
  resolveAsset(ref: string): VaultPath | undefined {
    const t = ref.replace(/^!?\[\[/, "").replace(/\]\]$/, "").split("|")[0].trim().replace(/^\/+/, "").toLowerCase();
    return this.assets.get(t) ?? this.assets.get("name:" + t.split("/").pop());
  }

  backlinks(path: VaultPath): NoteRecord[] {
    if (!this.backlinkCache) {
      const m = new Map<VaultPath, Set<VaultPath>>();
      for (const n of this.notes.values()) for (const l of n.links) {
        const t = this.resolver.resolve(l.target);
        if (t && t !== n.path) { if (!m.has(t)) m.set(t, new Set()); m.get(t)!.add(n.path); }
      }
      this.backlinkCache = m;
    }
    return [...(this.backlinkCache.get(path) ?? [])].map((p) => this.notes.get(p)!).filter(Boolean);
  }

  placed(space: string): NoteRecord[] {
    return [...this.notes.values()].filter((n) => n.place?.space === space && n.data["map-hidden"] !== true);
  }

  /** Map notes that show `space` (first one is used as the background). */
  mapsFor(space: string): NoteRecord[] {
    return [...this.notes.values()].filter((n) => n.type === "map" && (typeof n.data.space === "string" ? n.data.space : this.defaultSpace) === space)
      .sort((a, b) => a.path.localeCompare(b.path));
  }

  // ---------- changes ----------

  /** Apply mutations as one undoable step. Conflicting writes are replayed on the fresh file once. */
  apply(label: string, mutations: Mutation[]): Promise<ApplyResult> {
    return this.enqueue(async () => {
      const changes: FileChangeRecord[] = [];
      try {
        // group by path so several mutations to one file become one write
        const byPath = new Map<VaultPath, Mutation[]>();
        for (const m of mutations) { if (!byPath.has(m.path)) byPath.set(m.path, []); byPath.get(m.path)!.push(m); }
        for (const [path, ms] of byPath) {
          const rec = await this.writeWithReplay(path, ms);
          if (rec) changes.push(rec);
        }
      } catch (e) {
        // roll back what we already wrote in this step
        if (changes.length) await this.revert(changes);
        return { ok: false, error: e instanceof Error ? e.message : String(e) };
      }
      const entry: UndoEntry = { label, changes };
      if (changes.length) { this.undoStack.push(entry); this.redoStack = []; if (this.undoStack.length > 200) this.undoStack.shift(); }
      return { ok: true, entry };
    });
  }

  private async writeWithReplay(path: VaultPath, ms: Mutation[]): Promise<FileChangeRecord | null> {
    const known = this.notes.get(path) ?? this.files.get(path);
    let base: FileContent | null = known ? { text: known.text, hash: known.hash } : await this.fs.read(path);
    for (let attempt = 0; attempt < 2; attempt++) {
      let text: string | null = base?.text ?? null;
      for (const m of ms) text = applyMutation(m, text);
      if (text === (base?.text ?? null)) return null;   // nothing to change: never touch the file
      const after = await this.commit(path, base, text);
      if (after !== "conflict") return { path, before: base, after };
      base = await this.fs.read(path);                   // someone else changed it: replay on their version
    }
    throw new MutationError(`${path} keeps changing on disk; try again`);
  }

  /** Write (or trash) with compare-and-swap. Returns the new content, null for deleted, or "conflict". */
  private async commit(path: VaultPath, base: FileContent | null, text: string | null): Promise<FileContent | null | "conflict"> {
    if (text === null) {
      this.markOwn(path, "<deleted>");
      const r = await this.fs.trash(path, base?.hash);
      if (!r.ok) { this.ownWrites.get(path)?.delete("<deleted>"); if (r.reason === "conflict") return "conflict"; throw new MutationError(r.message); }
      if (this.hashOf(path) !== undefined) {
        this.removeRecord(path);
        const world = isWorldFile(path);
        if (world) this.rebuildWorld(true);
        this.emit({ source: "local", changed: [], removed: [path], world });
      }
      return null;
    }
    const r = await this.fs.write(path, text, base ? base.hash : null);
    if (!r.ok) { if (r.reason === "conflict") return "conflict"; throw new MutationError(r.message); }
    this.markOwn(path, r.hash);
    const after = { text, hash: r.hash };
    this.setRecord(path, after);
    const world = isWorldFile(path);
    if (world) this.rebuildWorld(true);
    this.emit({ source: "local", changed: [path], removed: [], world });
    return after;
  }

  private markOwn(path: VaultPath, hash: string) {
    if (!this.ownWrites.has(path)) this.ownWrites.set(path, new Set());
    this.ownWrites.get(path)!.add(hash);
  }

  private async revert(changes: FileChangeRecord[]) {
    for (const c of [...changes].reverse()) {
      try { await this.restore(c.path, c.after, c.before); } catch { /* best effort */ }
    }
  }

  /** Put a file back from `from` to `to`, only if it is still at `from`. */
  private async restore(path: VaultPath, from: FileContent | null, to: FileContent | null): Promise<void> {
    if (to === null) {
      const r = await this.commit(path, from, null);
      if (r === "conflict") throw new MutationError(`${path} was changed elsewhere since; can't undo`);
      return;
    }
    const r = await this.commit(path, from, to.text);
    if (r === "conflict") throw new MutationError(`${path} was changed elsewhere since; can't undo`);
  }

  canUndo() { return this.undoStack.length > 0; }
  canRedo() { return this.redoStack.length > 0; }
  undoLabel() { return this.undoStack.at(-1)?.label; }
  redoLabel() { return this.redoStack.at(-1)?.label; }

  undo(): Promise<ApplyResult> { return this.step(this.undoStack, this.redoStack, true); }
  redo(): Promise<ApplyResult> { return this.step(this.redoStack, this.undoStack, false); }

  private step(from: UndoEntry[], to: UndoEntry[], backwards: boolean): Promise<ApplyResult> {
    return this.enqueue(async () => {
      const entry = from.at(-1);
      if (!entry) return { ok: false, error: "nothing to " + (backwards ? "undo" : "redo") };
      const done: FileChangeRecord[] = [];
      try {
        for (const c of backwards ? [...entry.changes].reverse() : entry.changes) {
          const [a, b] = backwards ? [c.after, c.before] : [c.before, c.after];
          const cur = await this.fs.read(c.path);
          if ((cur?.hash ?? null) !== (a?.hash ?? null)) throw new StaleHistoryError(`${c.path} was changed elsewhere, so "${entry.label}" can't be ${backwards ? "undone" : "redone"}.`);
          await this.restore(c.path, a, b);
          done.push({ path: c.path, before: a, after: b });
        }
      } catch (e) {
        await this.revert(done);
        // A step whose files were changed elsewhere can never be applied again: drop it, so it doesn't
        // block the steps behind it. (Other errors, such as a locked file, may be temporary: keep it.)
        if (e instanceof StaleHistoryError) { from.pop(); return { ok: false, error: e.message + " It was removed from the history." }; }
        return { ok: false, error: e instanceof Error ? e.message : String(e) };
      }
      from.pop();
      to.push(entry);
      this.emit({ source: backwards ? "undo" : "redo", changed: entry.changes.map((c) => c.path), removed: [], world: entry.changes.some((c) => isWorldFile(c.path)) });
      return { ok: true, entry };
    });
  }

  // ---------- internals ----------

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.queue.then(fn, fn);
    this.queue = p.catch(() => undefined);
    return p;
  }

  private setRecord(path: VaultPath, c: FileContent) {
    if (!isNotePath(path)) {
      if (isWorldFile(path)) this.files.set(path, { text: c.text, hash: c.hash });
      return;
    }
    const isNew = !this.notes.has(path);
    this.notes.set(path, parseNoteRecord(path, c.text, c.hash, { defaultSpace: this.defaultSpace }));
    if (isNew) this.resolver.add(path);
    this.backlinkCache = null;
    this.aliasIndex = null;
  }

  private removeRecord(path: VaultPath) {
    if (this.files.delete(path)) return;
    if (!this.notes.has(path)) return;
    this.notes.delete(path);
    this.resolver.remove(path);
    this.backlinkCache = null;
    this.aliasIndex = null;
  }

  private emit(c: VaultChange) {
    this.version++;
    for (const fn of this.listeners) fn(c);
  }
}
