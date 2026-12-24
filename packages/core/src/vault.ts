import { placedSkyIssue } from "./almanac/sky.ts";
import { planeOf } from "./planes/planes.ts";
import { isPlane, openPredicate, portalIssues } from "./planes/portals.ts";
import { influencedPredicate, parseSky, skyFileErrors, SKY_PATH, type SkySettings } from "./almanac/influences.ts";
import { compileWhen, whenHolds } from "./almanac/when.ts";
import { LinkResolver } from "./links.ts";
import { applyMutation, MutationError, type Mutation } from "./mutations.ts";
import { parseNoteRecord } from "./note.ts";
import type { FileContent, FileService, NoteRecord, VaultPath } from "./types.ts";
import type { QueryContext } from "./query.ts";
import { parseSchema, SchemaSet, TYPES_FOLDER, validateNote, type Hint } from "./schema.ts";
import { CONFIG_PATH, isSecret, parseConfig, parseMapNote, projector, WB_FOLDER, type Box, type MapInfo, type SpaceDef, type WorldConfig } from "./world.ts";
import { Calendar, CALENDARS_FOLDER, parseCalendarYaml, type CalendarDef } from "./calendar.ts";
import { CalendarSet, TimeEngine, type Cursor } from "./time.ts";
import { parseArt, type ArtDoc } from "./art.ts";
import { compileScenario, parseScenario, scenarioLinks, unitAt, type Compiled, type Scenario } from "./scenario.ts";
import { inShape, labelPointOf, parseShapeFile, shapeArea, union, type MultiPoly, type Pt, type Shape, type ShapeFile } from "./geometry.ts";
import { parseSketches, SKETCH_KEY, type SketchFile } from "./edit/sketch.ts";
import { fnv1a } from "./memory-file-service.ts";
import type { Place } from "./types.ts";
import { POPULATION_PATH, parsePopulationProfile, type PopulationProfile } from "./population/profile.ts";
import { parseRelations, RELATIONS_PATH, type RelationRegistry } from "./relations/registry.ts";
import { buildRelationGraph, type RelationGraph } from "./relations/graph.ts";
import { queryRelations } from "./relations/relquery.ts";
import { claimsOf, isHiddenRelationship, TRUTH, type Perspective } from "./relations/perspective.ts";
import { ENVIRONMENT_PATH, knownValue, parseEnvironment, suggestValue, type Vocabulary } from "./environment.ts";
import { anchorIssue } from "./history.ts";
import { bleedIssues } from "./planes/bleed.ts";
import { journeyIssues } from "./planes/journeys.ts";
import { FIELD_FILE, fieldIssues, fieldNotes, parseFieldFile, type FieldGrid } from "./geography/fields.ts";
import { encounterIssues } from "./geography/encounters.ts";
import { decodePng, type GrayImage } from "./geography/png.ts";
import { echoAt, echoErrors, echoIssues, type EchoView } from "./planes/echo.ts";
import { languageDataIssues } from "./language/data.ts";
import { languageIssues, SPOKEN_IN } from "./language/speech.ts";
import { placeNameIssues } from "./language/placenames.ts";
import { understandsIssues } from "./language/family.ts";
import { scriptIssues } from "./language/script.ts";
import { queryLanguages, speakerIssues } from "./language/people.ts";
import { providedKeys, resolveLocality, seasonalBlocks, seasonalIssues, type Locality } from "./locality.ts";
import { parseProse, PROSE_PATH, type ProseSettings } from "./prose/settings.ts";
import { NOT_NEEDED, parseWorkbench, WORKBENCH_PATH, type WorkbenchSettings } from "./workbench/settings.ts";
import { compileWhere, distributionNotes, FOUND_IN, herePredicate, inRangePredicate, NOT_FOUND_IN, SEASONS, seasonsQuery, splitClause } from "./where.ts";

/** Where Calendarium (and its predecessor, Fantasy Calendar) keep their settings. */
export const CALENDARIUM_PATHS = [".obsidian/plugins/calendarium/data.json", ".obsidian/plugins/fantasy-calendar/data.json"];
/** Obsidian's core Templates plugin settings: `folder` is where templates live (default `Templates`). */
export const OBSIDIAN_TEMPLATES_PATH = ".obsidian/templates.json";

export interface Bookmark { name: string; day: number; kind: "present" | "session" | "config" }

/** Ordinary notes: Markdown outside the Worldbuilder folder. */
export const isNotePath = (p: VaultPath) => /\.md$/i.test(p) && !p.startsWith(WB_FOLDER + "/");
/** Settings files the vault keeps as text: config, schemas, calendars... */
export const isWorldFile = (p: VaultPath) => p.startsWith(WB_FOLDER + "/") && /\.(ya?ml|json)$/i.test(p) && !p.startsWith(WB_FOLDER + "/assets/");

/** Shapes, map art, scenarios, boards and languages: text files next to the notes that own them (`*.geojson`, `*.art.json`, `*.lang.json`, `*.glyphs.json`, `*.field.json`). */
export const isSidecarPath = (p: VaultPath) => /\.(geojson|art\.json|scenario\.json|board\.json|lang\.json|glyphs\.json|field\.json)$/i.test(p) && !p.startsWith(".") && !p.includes("/.");
/** Files the vault keeps as text besides notes: world settings and sidecars. Edits to them are undoable. */
export const isTextFile = (p: VaultPath) => isWorldFile(p) || isSidecarPath(p);

/** A note's shape at a time: the file in force, parsed. */
export interface NoteShape {
  path: VaultPath; key: string; shape: Shape; space: string; file: ShapeFile;
  /** `shape: children`: the union of the note's parts (`part-of`) at that time; there is no file to edit. */
  derived?: { from: VaultPath[] };
  /** Shown through from this space, which `space` echoes (PLANES.md §4.5): not to be edited there. */
  echo?: string;
}

/** The `shape` value that makes a region's shape the union of its parts (MAP-EDITOR.md §8.3). */
export const DERIVED_SHAPE = "children";

/** A note's scenario: parsed, compiled, and the space it plays in. */
export interface ScenarioInfo {
  note: NoteRecord;
  path?: VaultPath;
  scenario?: Scenario;
  compiled?: Compiled;
  /** The space it plays in. */
  space?: string;
  errors: string[];
  warnings: string[];
}
export interface HistoryIssue {
  note: NoteRecord;
  kind: "season" | "portal" | "recurring" | "sky" | "participant" | "part-of" | "place" | "two-places" | "present" | "army" | "scenario" | "link" | "session" | "anchor";
  text: string;
  related?: VaultPath;
  /** A one-click fix: set this key to this value. */
  fix?: { key: string; value: unknown };
}
/** A place whose `region` property and the region borders disagree. */
export interface RegionIssue {
  note: NoteRecord;
  kind: "outside" | "missing";
  /** The region the property names (outside), if any. */
  named?: VaultPath;
  /** The smallest region whose border contains the place. */
  inside?: VaultPath;
  /** Property key to fix (`region`, or the dated `region@…` in force). */
  key: string;
}

/** Undo/redo refused because a file no longer matches the history. */
export class StaleHistoryError extends MutationError {}

export interface VaultChange {
  source: "load" | "external" | "local" | "undo" | "redo";
  changed: VaultPath[];   // created or modified
  removed: VaultPath[];
  /** Config, schemas or assets changed. */
  world?: boolean;
  /** A note was renamed or moved (or that was undone): what showed `from` can show `to`. */
  moved?: Moved;
}

export interface FileChangeRecord { path: VaultPath; before: FileContent | null; after: FileContent | null }
export interface Moved { from: VaultPath; to: VaultPath; /** The others, when several moved in one step. */ also?: { from: VaultPath; to: VaultPath }[] }
export interface UndoEntry { label: string; changes: FileChangeRecord[]; moved?: Moved }

export type ApplyResult = { ok: true; entry: UndoEntry } | { ok: false; error: string };

export interface VaultOptions {
  defaultSpace?: string;
  concurrency?: number;
  /** A player vault (secrets already removed, see secrets.ts): read-only. */
  player?: boolean;
}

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
  /** Text files: under `_worldbuilder/` (config, schemas, calendars), and sidecars (shapes, map art). */
  readonly files = new Map<VaultPath, FileContent>();
  config: WorldConfig = parseConfig(null);
  schemas = new SchemaSet();
  calendars = new CalendarSet();
  /** The environment vocabulary (`_worldbuilder/environment.yaml`, or the starter one). */
  environment: Vocabulary = parseEnvironment(null);
  /** The population calculator's profile (`_worldbuilder/calc/population.yaml`, or the starter one). */
  population: PopulationProfile = parsePopulationProfile(null);
  /** Relation kinds (`_worldbuilder/relations.yaml` over the built-in ones, RELATIONS.md §3.3). */
  relations: RelationRegistry = parseRelations(null);
  /** What the workbench looks for and leaves out (`_worldbuilder/workbench.yaml`, WORKBENCH.md §4.3). */
  workbench: WorkbenchSettings = parseWorkbench(null);
  /** What the sky does to the world (`_worldbuilder/sky.yaml`, ALMANAC.md §4.6). */
  sky: SkySettings = parseSky(null);
  /** What From text remembers (`_worldbuilder/prose.yaml`, PROSE-TO-STRUCTURE.md §4.2). */
  prose: ProseSettings = parseProse(null);
  private relationCache: { version: number; graphs: Map<string, RelationGraph> } = { version: -1, graphs: new Map() };
  time!: TimeEngine;
  /** Calendarium's settings file, read when the vault opens (dot-folders aren't watched). */
  calendarium: { path: string; text: string } | null = null;
  /** Obsidian's templates folder; its notes are parsed as plain notes. */
  templatesFolder = "Templates";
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
  /** While a note moves, its many files' changes are gathered here and reported as one. */
  private held: VaultChange | null = null;
  version = 0;
  lastExternalChange: { paths: VaultPath[]; at: number } | null = null;

  readonly fs: FileService;
  /** True for a player vault: built with secrets removed, and every edit is refused. */
  readonly player: boolean;

  constructor(fs: FileService, opts: VaultOptions = {}) {
    this.fs = fs;
    this.player = opts.player === true;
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
      when: (n, src) => compileWhen(src, this, n.path),
    });
  }

  // ---------- loading and watching ----------

  async load(): Promise<{ notes: number; ms: number }> {
    const t0 = performance.now();
    const all = await this.fs.list();
    for (const e of all) if (!isNotePath(e.path) && !isWorldFile(e.path)) this.addAsset(e.path, e.mtime);
    // settings first: the default space decides how notes are parsed
    for (const e of all) if (isTextFile(e.path)) { const c = await this.fs.read(e.path).catch(() => null); if (c) this.files.set(e.path, c); }
    await this.readCalendarium();
    await this.readTemplatesFolder();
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
      const text = paths.filter((p) => isNotePath(p) || isTextFile(p));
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
      // Varn.md renamed to varn.md: on Windows both names read the one file
      if (this.hashOf(path) === undefined && [...this.notes.values()].some((n) => n.hash === c!.hash && n.path !== path && n.path.toLowerCase() === path.toLowerCase())) continue;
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
  /** The notes whose files were changed last, the latest first. */
  async changedLast(count: number): Promise<VaultPath[]> {
    const all = await this.fs.list();
    return all.filter((e) => e.mtime > 0 && this.notes.has(e.path)).sort((a, b) => b.mtime - a.mtime || a.path.localeCompare(b.path)).slice(0, count).map((e) => e.path);
  }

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
    this.environment = parseEnvironment(this.files.get(ENVIRONMENT_PATH)?.text ?? null);
    const cal = this.calendars.default;
    this.population = parsePopulationProfile(this.files.get(POPULATION_PATH)?.text ?? null, { days: cal.meanYear, months: cal.regularMonths });
    this.relations = parseRelations(this.files.get(RELATIONS_PATH)?.text ?? null);
    this.workbench = parseWorkbench(this.files.get(WORKBENCH_PATH)?.text ?? null);
    this.sky = parseSky(this.files.get(SKY_PATH)?.text ?? null);
    this.prose = parseProse(this.files.get(PROSE_PATH)?.text ?? null);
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
    const out = [...this.calendars.errors, ...skyFileErrors(this)];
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
   * (or lingering for `linger(n)` days after their end); a repeating event only while it takes place,
   * unless `allYear`. Timeless: everything placed.
   */
  placedAt(space: string, t: Cursor, linger: (n: NoteRecord) => number = () => 0, opts: { allYear?: boolean } = {}): { n: NoteRecord; place: Place }[] {
    const out: { n: NoteRecord; place: Place }[] = [], echo = echoAt(this, space, t);
    for (const n of this.notes.values()) {
      if (n.data["map-hidden"] === true) continue;
      const simple = !n.data.at && !Object.keys(n.data).some((k) => k.startsWith("coords@") || k.startsWith("space@"));
      const place = simple ? n.place : this.time.placeAt(n, t);
      if (!place) continue;
      const through = place.space !== space;
      if (through && !(echo && place.space === echo.of && echo.shows(n))) continue;
      if (t !== null && !(opts.allYear ? this.time.exists(n, t, linger(n)) : this.time.onMap(n, t, linger(n)))) continue;
      out.push({ n, place: through ? { ...place, space, echo: echo!.of } : place });
    }
    return out;
  }

  /** Where a note is on this map at a time: its own place, or the one that shows through on an echo. */
  placeOn(n: NoteRecord, space: string, t: Cursor): Place | undefined {
    const p = this.time.placeAt(n, t);
    if (!p || p.space === space) return p;
    const e = echoAt(this, space, t);
    return e && p.space === e.of && e.shows(n) ? { ...p, space, echo: e.of } : undefined;
  }

  /** A note's shape on this map at a time: its own, or the one that shows through on an echo. */
  shapeOn(n: NoteRecord, space: string, t: Cursor, e: EchoView | undefined = echoAt(this, space, t)): NoteShape | undefined {
    const s = this.shapeAt(n, t);
    if (!s || s.space === space) return s;
    return e && s.space === e.of && e.shows(n) ? { ...s, space, echo: e.of } : undefined;
  }

  /** Read the templates folder from Obsidian's Templates settings (a dot-folder, so read once at load). */
  async readTemplatesFolder(): Promise<void> {
    const c = await this.fs.read(OBSIDIAN_TEMPLATES_PATH).catch(() => null);
    let folder = "Templates";
    try { const f = c ? JSON.parse(c.text)?.folder : undefined; if (typeof f === "string" && f.trim()) folder = f.trim().replace(/^\/+|\/+$/g, ""); } catch { /* keep the default */ }
    this.templatesFolder = folder;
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
    if (d.echoOf) return this.spaceBounds(d.echoOf);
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
      if (space !== undefined && m.space !== space) continue;
      const from = this.echoedMap(m);
      out.push(!from ? m : { ...m, ...(m.image ? {} : { image: from.image, bounds: from.bounds ?? m.bounds }), ...(Object.keys(n.data).some((k) => k === "art" || k.startsWith("art@")) ? {} : { echoOf: from.path }) });
    }
    return out.sort((a, b) => a.title.localeCompare(b.title));
  }

  /** The map an echo's map takes its picture from: the first one of the space it echoes that has any. */
  private echoedMap(m: MapInfo): MapInfo | undefined {
    const of = this.config.spaces[m.space]?.echoOf;
    if (!of) return undefined;
    const all = this.mapsFor(of).map((x) => parseMapNote(x, this.defaultSpace)).sort((a, b) => a.title.localeCompare(b.title));   // as the pickers list them
    return all.find((x) => x.image || x.art) ?? all[0];
  }

  isSecret(n: NoteRecord): boolean { return isSecret(n, this.config) || isHiddenRelationship(this, n); }

  /** Resolve a link target, falling back to aliases (for queries and pickers; Obsidian links don't use aliases). */
  resolveLoose(name: string): VaultPath | undefined {
    name = name.replace(/\\$/, "");   // what is left of a table's `\|`, as in LinkResolver
    const p = this.resolver.resolve(name);
    if (p) return p;
    if (!this.aliasIndex) {
      this.aliasIndex = new Map();
      for (const n of this.notes.values()) for (const a of n.aliases) if (!this.aliasIndex.has(a.toLowerCase())) this.aliasIndex.set(a.toLowerCase(), n.path);
    }
    return this.aliasIndex.get(name.trim().toLowerCase());
  }

  // ---------- shapes ----------

  private shapeCache = new Map<VaultPath, { hash: string; file?: ShapeFile; error?: string }>();

  /** A shape file, parsed (cached by content). */
  shapeFile(path: VaultPath): { file?: ShapeFile; error?: string } {
    const c = this.files.get(path);
    if (!c) return { error: "doesn't exist" };
    const hit = this.shapeCache.get(path);
    if (hit && hit.hash === c.hash) return hit;
    const r = parseShapeFile(c.text);
    this.shapeCache.set(path, { hash: c.hash, ...r });
    return r;
  }

  // ---------- fields (GEOGRAPHY.md §3.3) ----------

  private fieldCache = new Map<VaultPath, { hash: string; grid?: FieldGrid; error?: string }>();
  /** A painted field, parsed (cached by content). */
  fieldFile(path: VaultPath): { grid?: FieldGrid; error?: string } {
    const c = this.files.get(path);
    if (!c) return { error: "doesn't exist" };
    const hit = this.fieldCache.get(path);
    if (hit && hit.hash === c.hash) return hit;
    const r = { hash: c.hash, ...parseFieldFile(c.text) };
    this.fieldCache.set(path, r);
    return r;
  }

  private fieldImages = new Map<VaultPath, { mtime: number; image?: GrayImage; error?: string }>();
  private fieldLoading: Promise<void> | null = null;
  /** A field's picture, once it is read; nothing while it isn't. */
  fieldImage(path: VaultPath): { image?: GrayImage; error?: string } | undefined { return this.fieldImages.get(path); }

  /** Read the pictures of field notes that are new or changed. The vault changes once when they are in. */
  private readFieldImages() {
    if (this.fieldLoading) return;
    const want = new Map<VaultPath, number>();
    for (const n of fieldNotes(this)) for (const [k, v] of Object.entries(n.data)) {
      if (k.split("@")[0] !== "data" || typeof v !== "string") continue;
      const p = this.resolveAsset(v), m = p && !FIELD_FILE.test(p) ? this.assetMtime.get(p) ?? 0 : undefined;
      if (m !== undefined && this.fieldImages.get(p!)?.mtime !== m) want.set(p!, m);
    }
    if (!want.size) return;
    this.fieldLoading = (async () => {
      for (const [p, mtime] of want) {
        try {
          let bytes: Uint8Array;
          if (this.fs.readBinary) bytes = await this.fs.readBinary(p);
          else { const r = await fetch(this.assetUrl(p)); if (!r.ok) throw new Error("can't be read"); bytes = new Uint8Array(await r.arrayBuffer()); }
          this.fieldImages.set(p, { mtime, image: await decodePng(bytes) });
        } catch (e) { this.fieldImages.set(p, { mtime, error: e instanceof Error && !(e instanceof TypeError) ? e.message : "can't be read" }); }
      }
      this.fieldLoading = null;
      this.emit({ source: "external", changed: [], removed: [], world: true });
    })();
  }
  /** Resolves when no field's picture is still being read. */
  async fieldsReady(): Promise<void> { while (this.fieldLoading) await this.fieldLoading; }

  /** The `shape` key in force at `t` (timeless: the plain one, else the latest dated one). */
  shapeKeyAt(n: NoteRecord, t: Cursor): string | undefined {
    const k = this.time.effectiveKey(n, "shape", t);
    if (k) return k;
    if (t === null) { const dated = this.time.noteTime(n).changes.get("shape"); if (dated?.length) return dated.at(-1)!.key; }
    return undefined;
  }

  /** A note's shape at a time, or undefined (no shape, or not one in force then). */
  shapeAt(n: NoteRecord, t: Cursor): NoteShape | undefined {
    const key = this.shapeKeyAt(n, t);
    const v = key ? n.data[key] : undefined;
    if (typeof v !== "string" || !v.trim()) return undefined;
    if (v.trim() === DERIVED_SHAPE) return this.derivedShape(n, key!, t);
    const path = this.resolveAsset(v);
    if (!path) return undefined;
    const { file } = this.shapeFile(path);
    if (!file) return undefined;
    const space = file.space ?? n.place?.space ?? (typeof n.data.space === "string" ? n.data.space : this.defaultSpace);
    return { path, key: key!, shape: file.shape, space, file };
  }

  // ---------- derived shapes (`shape: children`) ----------

  private partsIndex: { version: number; parts: Map<VaultPath, VaultPath[]> } | null = null;
  private derivedCache = new Map<string, NoteShape | null>();
  private deriving = new Set<VaultPath>();

  /** Notes that are, or ever were, `part-of` each note (any date). */
  partsOf(parent: VaultPath): VaultPath[] {
    if (!this.partsIndex || this.partsIndex.version !== this.version) {
      const parts = new Map<VaultPath, VaultPath[]>();
      for (const n of this.notes.values()) {
        const vals = Object.entries(n.data).filter(([k]) => k === "part-of" || k.startsWith("part-of@")).flatMap(([, v]) => (Array.isArray(v) ? v : [v]));
        for (const x of vals) {
          if (typeof x !== "string") continue;
          const m = /\[\[([^\]|#]+)/.exec(x);
          const p = m ? this.resolve(m[1].trim()) : undefined;
          if (p && !(parts.get(p) ?? []).includes(n.path)) { if (!parts.has(p)) parts.set(p, []); parts.get(p)!.push(n.path); }
        }
      }
      this.partsIndex = { version: this.version, parts };
      this.derivedCache.clear();
    }
    return this.partsIndex.parts.get(parent) ?? [];
  }

  /** The union of the parts' shapes in force at t (cached by the parts' shape files). */
  private derivedShape(n: NoteRecord, key: string, t: Cursor): NoteShape | undefined {
    if (this.deriving.has(n.path)) return undefined;   // a cycle of part-of
    this.deriving.add(n.path);
    try {
      const parts: { p: NoteRecord; s: NoteShape }[] = [];
      for (const cp of this.partsOf(n.path)) {
        const c = this.notes.get(cp);
        if (!c || (t !== null && !this.time.exists(c, t))) continue;
        // still part of this note at t
        const now = this.time.valueAt(c, "part-of", t);
        const vals = (Array.isArray(now) ? now : [now]).filter((x): x is string => typeof x === "string");
        if (!vals.some((x) => { const m = /\[\[([^\]|#]+)/.exec(x); return !!m && this.resolve(m[1].trim()) === n.path; })) continue;
        const s = this.shapeAt(c, t);
        if (s && s.shape.kind === "area") parts.push({ p: c, s });
      }
      if (!parts.length) return undefined;
      const space = parts[0].s.space;
      const same = parts.filter((x) => x.s.space === space);
      const sig = `${n.path}\u0000${key}\u0000` + same.map((x) => `${x.p.path}=${x.s.derived ? "d:" + x.s.derived.from.join(",") + ":" + (x.s.shape as any).polys.length : x.s.path + "#" + (this.files.get(x.s.path)?.hash ?? "")}`).join("|");
      if (this.derivedCache.has(sig)) return this.derivedCache.get(sig) ?? undefined;
      const polys: MultiPoly = union(same.map((x) => (x.s.shape as { polys: MultiPoly }).polys));
      const out: NoteShape | null = polys.length ? {
        path: "", key, space, shape: { kind: "area", polys }, file: { shape: { kind: "area", polys }, space, props: {} }, derived: { from: same.map((x) => x.p.path) },
      } : null;
      if (this.derivedCache.size > 500) this.derivedCache.clear();
      this.derivedCache.set(sig, out);
      return out ?? undefined;
    } finally { this.deriving.delete(n.path); }
  }

  // ---------- sketches (MAP-EDITOR.md §8.6) ----------

  /** A map note's sketch sidecar: its path (existing or not) and its sketches. */
  sketchesFor(mapPath: VaultPath): { path?: VaultPath; file: SketchFile; errors: string[] } {
    const n = this.notes.get(mapPath);
    const v = n?.data[SKETCH_KEY];
    const path = typeof v === "string" && v.trim() ? this.resolveAsset(v) : undefined;
    if (!path) return { file: { sketches: [] }, errors: typeof v === "string" && v.trim() ? [`${SKETCH_KEY}: no file ${v}`] : [] };
    const r = parseSketches(this.fileText(path));
    return { path, ...r };
  }

  /** Problems with a note's shape (missing file, bad GeoJSON), for hints. */
  shapeProblems(n: NoteRecord): string[] {
    const out: string[] = [];
    for (const k of Object.keys(n.data)) {
      if (k !== "shape" && !k.startsWith("shape@")) continue;
      const v = n.data[k];
      if (typeof v !== "string") { out.push(`${k} should be a link to a .geojson file`); continue; }
      if (v.trim() === DERIVED_SHAPE) { if (!this.partsOf(n.path).length) out.push(`${k}: children, but nothing is part-of ${n.title}`); continue; }
      const path = this.resolveAsset(v);
      if (!path) { out.push(`${k}: no file ${v}`); continue; }
      const r = this.shapeFile(path);
      if (r.error) out.push(`${k}: ${path} ${r.error}`);
    }
    return out;
  }

  /** Notes with a shape in a space at a time (existing then). */
  shapesIn(space: string, t: Cursor, linger: (n: NoteRecord) => number = () => 0): { n: NoteRecord; s: NoteShape }[] {
    const out: { n: NoteRecord; s: NoteShape }[] = [], echo = echoAt(this, space, t);
    for (const n of this.notes.values()) {   // on an echo, with what shows through
      if (!("shape" in n.data) && !Object.keys(n.data).some((k) => k.startsWith("shape@"))) continue;
      if (n.data["map-hidden"] === true) continue;
      if (t !== null && !this.time.onMap(n, t, linger(n))) continue;
      const s = this.shapeOn(n, space, t, echo);
      if (s) out.push({ n, s });
    }
    return out;
  }

  /** A point carried up the space chain into `space` (child maps sit inside their parent). */
  pointIn(space: string, from: string, p: Pt): Pt | undefined {
    let cur = from, pt: Pt = p;
    for (let guard = 0; cur !== space && guard < 20; guard++) {
      const parent = this.spaceDef(cur).parent;
      const pr = parent ? this.projectorFor(cur) : undefined;
      if (!parent || !pr) return undefined;
      pt = pr.toParent(pt[0], pt[1]);
      cur = parent;
    }
    return cur === space ? pt : undefined;
  }

  /** Where a note is for geometric tests: its place, else its own shape's label point. */
  /** Where a note is at t: its place, else the label point of its shape. */
  locationOf(n: NoteRecord, t: Cursor): { space: string; p: Pt } | undefined { return this.probe(n, t); }

  private probe(n: NoteRecord, t: Cursor): { space: string; p: Pt } | undefined {
    const pl = this.time.placeAt(n, t);
    if (pl) return { space: pl.space, p: [pl.x, pl.y] };
    const s = this.shapeAt(n, t);
    const lp = s ? labelPointOf(s.shape) : null;
    return s && lp ? { space: s.space, p: lp } : undefined;
  }

  /** Is the note inside the area of `region` (a note path) at time t? */
  within(n: NoteRecord, region: VaultPath, t: Cursor): boolean {
    if (n.path === region) return false;
    const r = this.notes.get(region);
    const rs = r ? this.shapeAt(r, t) : undefined;
    if (!rs || rs.shape.kind !== "area") return false;
    const pr = this.probe(n, t);
    if (!pr) return false;
    const p = this.pointIn(rs.space, pr.space, pr.p);
    return !!p && inShape(p, rs.shape);
  }

  /** Regions (with an area shape) that contain the note at time t, smallest first. */
  regionsContaining(n: NoteRecord, t: Cursor): NoteRecord[] {
    const out: { r: NoteRecord; a: number }[] = [];
    for (const r of this.notes.values()) {
      if (r.path === n.path || !this.schemas.isA(r.type, "region")) continue;
      if (t !== null && !this.time.exists(r, t)) continue;
      if (!this.within(n, r.path, t)) continue;
      const s = this.shapeAt(r, t)!;
      out.push({ r, a: shapeArea(s.shape) });
    }
    return out.sort((a, b) => a.a - b.a).map((x) => x.r);
  }

  /**
   * Places whose `region` property disagrees with the region borders at time t (§7.6): the named
   * region's border doesn't contain them, or they have no region but lie inside one.
   */
  regionChecks(t: Cursor): RegionIssue[] {
    const regions: { n: NoteRecord; s: NoteShape; area: number }[] = [];
    for (const n of this.notes.values()) {
      if (!this.schemas.isA(n.type, "region")) continue;
      if (t !== null && !this.time.exists(n, t)) continue;
      const s = this.shapeAt(n, t);
      if (s?.shape.kind === "area") regions.push({ n, s, area: shapeArea(s.shape) });
    }
    if (!regions.length) return [];
    regions.sort((a, b) => a.area - b.area);   // smallest (most specific) first
    const out: RegionIssue[] = [];
    for (const n of this.notes.values()) {
      // places only: events placed `at` a place take their region from it
      if (!this.schemas.isA(n.type, "place") || this.schemas.isA(n.type, "region") || n.data["map-hidden"] === true) continue;
      if (t !== null && !this.time.exists(n, t)) continue;
      const pl = this.time.placeAt(n, t);
      // places inside a child map take their region from the map's anchor: only check the region's own space
      if (!pl || !regions.some((r) => r.s.space === pl.space)) continue;
      const containing = regions.filter((r) => r.s.space === pl.space && inShape([pl.x, pl.y], r.s.shape));
      const v = this.time.valueAt(n, "region", t);
      const named = typeof v === "string" ? this.resolve(v.replace(/^\s*\[\[|\]\]\s*$/g, "").split("|")[0]) : undefined;
      const key = this.time.effectiveKey(n, "region", t) ?? "region";
      const inside = containing[0]?.n.path;
      if (named) {
        const nr = regions.find((r) => r.n.path === named);
        if (nr && !containing.includes(nr)) out.push({ note: n, kind: "outside", named, inside, key });
      } else if (inside && v === undefined) out.push({ note: n, kind: "missing", inside, key });
    }
    return out.sort((a, b) => a.note.title.localeCompare(b.note.title));
  }

  // ---------- map art ----------

  private artCache = new Map<VaultPath, { hash: string; doc?: ArtDoc; errors: string[] }>();

  /** The art file of a map note at a time (`art`, or the dated `art@…` in force), parsed. */
  artFor(mapPath: VaultPath, t: Cursor): { path?: VaultPath; key?: string; doc?: ArtDoc; errors: string[]; /** It is another map's, which this one echoes. */ from?: VaultPath } {
    const n = this.notes.get(mapPath);
    if (!n) return { errors: [] };
    if (!Object.keys(n.data).some((k) => k === "art" || k.startsWith("art@"))) {
      const from = this.echoedMap(parseMapNote(n, this.defaultSpace));
      return from ? { ...this.artFor(from.path, t), from: from.path } : { errors: [] };
    }
    const key = this.time.effectiveKey(n, "art", t) ?? (t === null ? this.time.noteTime(n).changes.get("art")?.at(-1)?.key : undefined);
    const v = key ? n.data[key] : undefined;
    if (typeof v !== "string" || !v.trim()) return { errors: [] };
    const path = this.resolveAsset(v);
    if (!path) return { key, errors: [`${key}: no file ${v}`] };
    const c = this.files.get(path);
    if (!c) return { path, key, errors: [`${path} can't be read`] };
    let hit = this.artCache.get(path);
    if (!hit || hit.hash !== c.hash) { hit = { hash: c.hash, ...parseArt(c.text) }; this.artCache.set(path, hit); }
    return { path, key, doc: hit.doc, errors: hit.errors.map((e) => `${path} ${e}`) };
  }

  // ---------- scenarios (§9.6, §9.7) ----------

  private scenarioCache = new Map<VaultPath, { hash: string; cals: CalendarSet; r: ScenarioInfo }>();

  /** A note's scenario, parsed and compiled (cached by content). */
  scenarioFor(n: NoteRecord): ScenarioInfo | undefined {
    const v = n.data.scenario;
    if (typeof v !== "string" || !v.trim()) return undefined;
    const path = this.resolveAsset(v);
    if (!path) return { note: n, errors: [`scenario: no file ${v}`], warnings: [] };
    const c = this.files.get(path);
    if (!c) return { note: n, path, errors: [`${path} can't be read`], warnings: [] };
    const hit = this.scenarioCache.get(path);
    if (hit && hit.hash === c.hash && hit.cals === this.calendars && hit.r.note === n) return hit.r;
    const parsed = parseScenario(c.text);
    let r: ScenarioInfo = { note: n, path, errors: parsed.errors, warnings: parsed.warnings, scenario: parsed.scenario };
    if (parsed.scenario) {
      const comp = compileScenario(parsed.scenario, this.scenarioDayOf(n, parsed.scenario));
      if (typeof comp === "string") r = { ...r, errors: [...r.errors, comp] };
      else r = { ...r, compiled: comp, warnings: [...r.warnings, ...comp.warnings], space: parsed.scenario.space ?? n.place?.space ?? (typeof n.data.space === "string" ? n.data.space : this.defaultSpace) };
    }
    this.scenarioCache.set(path, { hash: c.hash, cals: this.calendars, r });
    return r;
  }

  /** How a scenario's dates become world days: its own calendar, else its note's. */
  scenarioDayOf(n: NoteRecord, s: Pick<Scenario, "calendar">): (d: string) => number | undefined {
    const cal = this.calendars.get(s.calendar) ?? this.time.noteTime(n).calendar;
    return (d: string) => { const x = this.calendars.parse(d, cal); return "error" in x ? undefined : x.from; };
  }

  /** Notes with a scenario that compiles, optionally only those in one space. */
  scenarios(space?: string): (ScenarioInfo & { compiled: Compiled; space: string })[] {
    const out: (ScenarioInfo & { compiled: Compiled; space: string })[] = [];
    for (const n of this.notes.values()) {
      if (!("scenario" in n.data)) continue;
      const r = this.scenarioFor(n);
      if (r?.compiled && r.space && (space === undefined || r.space === space)) out.push(r as ScenarioInfo & { compiled: Compiled; space: string });
    }
    return out.sort((a, b) => a.compiled.clock.origin - b.compiled.clock.origin);
  }

  /** History checks (§9.10): warnings the user can look at and dismiss. */
  historyChecks(): HistoryIssue[] {
    const out: HistoryIssue[] = [];
    const time = this.time, fmt = (d: number) => this.calendars.format(Math.floor(d));
    const targets = (v: unknown): VaultPath[] => (Array.isArray(v) ? v : [v]).flatMap((x) => {
      if (typeof x !== "string") return [];
      const m = /\[\[([^\]|#]+)/.exec(x);
      const p = m ? this.resolve(m[1].trim()) : undefined;
      return p ? [p] : [];
    });
    const sessions: NoteRecord[] = [];
    const journeys: { n: NoteRecord; who: VaultPath[]; from: number; to: number }[] = [];
    for (const n of this.notes.values()) {
      const nt = time.noteTime(n);
      if (n.type === "session") sessions.push(n);
      if (time.neverOccurs(n)) out.push({ note: n, kind: "recurring", text: nt.pattern ? `repeats on a date that no year of ${nt.calendar.name} has` : `its condition never holds: ${nt.occurs}` });
      for (const x of portalIssues(this, n)) out.push({ note: n, kind: "portal", text: x.message });
      for (const x of journeyIssues(this, n)) out.push({ note: n, kind: "portal", text: x.message, related: x.portal });
      const sky = placedSkyIssue(this, n);
      if (sky) out.push({ note: n, kind: "sky", text: sky });
      const anchor = anchorIssue(this, n);
      if (anchor) out.push({ note: n, kind: "anchor", ...anchor });
      // a temporal property whose plain value disagrees with the dated value in force at the present
      const present = this.present();
      if (present !== null) for (const [key, list] of nt.changes) {
        if (!(key in n.data) || !list.length || key === "shape" || key === "art") continue;
        const now = time.valueAt(n, key, present);
        if (now !== undefined && JSON.stringify(now) !== JSON.stringify(n.data[key]))
          out.push({ note: n, kind: "present", text: `${key} is ${JSON.stringify(n.data[key])} but its dated value at the present is ${JSON.stringify(now)}`, fix: { key, value: now } });
      }
      if (!nt.history || !nt.dated) continue;
      const at = nt.from;
      for (const p of targets(n.data.participants)) {
        const pn = this.notes.get(p);
        if (!pn) continue;
        const pt = time.noteTime(pn);
        if (!pt.dated) continue;
        if (at > pt.to) out.push({ note: n, kind: "participant", related: p, text: `${pn.title} takes part on ${fmt(at)}, after ${pt.end ? "their end" : "it ended"} (${fmt(pt.to - 1e-9)})` });
        else if (at < pt.from) out.push({ note: n, kind: "participant", related: p, text: `${pn.title} takes part on ${fmt(at)}, before they existed (${fmt(pt.from)})` });
      }
      for (const p of targets(n.data["part-of"])) {
        const pn = this.notes.get(p);
        if (!pn) continue;
        const pt = time.noteTime(pn);
        // a history note dated to the day covers that day
        const end = Math.max(pt.to, Math.floor(pt.from) + 1);
        if (pt.dated && (at < pt.from || at >= end)) out.push({ note: n, kind: "part-of", related: p, text: `${fmt(at)} is outside ${pn.title} (${fmt(pt.from)} – ${fmt(end - 1e-9)})` });
      }
      for (const p of targets(n.data.at)) {
        const pn = this.notes.get(p);
        if (pn && time.noteTime(pn).dated && !time.exists(pn, at)) out.push({ note: n, kind: "place", related: p, text: `takes place at ${pn.title}, which doesn't exist on ${fmt(at)}` });
      }
      const who = targets(n.data.travelers);
      if (who.length && Number.isFinite(nt.to)) journeys.push({ n, who, from: nt.from, to: nt.to });
    }
    // season names a calendar change left behind
    for (const n of distributionNotes(this)) for (const h of this.seasonHints(n)) out.push({ note: n, kind: "season", text: h.message });
    for (const n of this.notes.values()) for (const h of seasonalIssues(this, n)) out.push({ note: n, kind: "season", text: `${h.key}: ${h.message}` });
    // scenarios: broken links, warnings, travelers in scenarios, armies late for their battles
    for (const r of this.scenarios()) {
      for (const w of r.warnings) out.push({ note: r.note, kind: "scenario", text: `${r.path}: ${w}` });
      for (const l of scenarioLinks(r.compiled.s)) if (!this.resolve(l.link)) out.push({ note: r.note, kind: "link", text: `${r.path}: ${l.where} links to [[${l.link}]], which doesn't exist` });
      const c = r.compiled;
      for (const cu of c.units) {
        const p = cu.u.note ? targets(cu.u.note)[0] : undefined;
        if (p && cu.keys.length) journeys.push({ n: r.note, who: [p], from: c.clock.world(cu.keys[0].T), to: c.clock.world(cu.keys[cu.keys.length - 1].T) });
      }
      if (c.clock.scale !== "world") continue;
      for (const b of this.backlinks(r.note.path)) {
        if (!this.schemas.isA(b.type, "battle") || !targets(b.data["part-of"]).includes(r.note.path) || !b.place || b.place.space !== r.space) continue;
        const bt = time.noteTime(b).from;
        const parts = targets(b.data.participants);
        for (const cu of c.units) {
          const p = cu.u.note ? targets(cu.u.note)[0] : undefined;
          if (!p || !parts.includes(p)) continue;
          const T = c.clock.fromWorld(bt);
          const st = unitAt(cu, T);
          const near = Math.max(5, (this.spaceBounds(r.space)?.[1][0] ?? 1000) / 200);
          if (st && Math.hypot(st.pos[0] - b.place.x, st.pos[1] - b.place.y) > near)
            out.push({ note: r.note, kind: "army", related: b.path, text: `${cu.u.name} isn't at ${b.title} when it begins (${fmt(bt)})` });
        }
      }
    }
    // the same traveler in two journeys or scenarios at once
    for (let i = 0; i < journeys.length; i++) for (let k = i + 1; k < journeys.length; k++) {
      const a = journeys[i], b = journeys[k];
      if (a.n === b.n || a.from >= b.to || b.from >= a.to) continue;
      // a scenario nested in another (a skirmish inside its battle) isn't a contradiction
      if (targets(a.n.data["part-of"]).includes(b.n.path) || targets(b.n.data["part-of"]).includes(a.n.path)) continue;
      for (const w of a.who) if (b.who.includes(w)) out.push({ note: a.n, kind: "two-places", related: b.n.path, text: `${this.notes.get(w)?.title ?? w} is also in ${b.n.title} at the same time` });
    }
    // sessions covering the same in-world dates, unless one is a flashback
    const ss = sessions.map((n) => ({ n, t: time.noteTime(n) })).filter((x) => x.t.dated && x.n.data.flashback !== true).sort((a, b) => a.t.from - b.t.from);
    for (let i = 1; i < ss.length; i++) if (ss[i].t.from < ss[i - 1].t.to - 1e-9 && ss[i].t.from > ss[i - 1].t.from)
      out.push({ note: ss[i].n, kind: "session", related: ss[i - 1].n.path, text: `starts on ${fmt(ss[i].t.from)}, inside ${ss[i - 1].n.title}; mark one flashback: true if that's intended` });
    return out;
  }

  /** What the query language needs from the vault, at a time cursor (undefined/null: timeless). */
  queryContext(cursor: Cursor = null, perspective?: Perspective): QueryContext {
    const time = this.time;
    return {
      resolve: (t) => this.resolveLoose(t), isA: (a, b) => this.schemas.isA(a, b), isSecret: (n) => this.isSecret(n),
      geo: { within: (n, region) => this.within(n, region, cursor), hasShape: (region) => { const r = this.notes.get(region); return !!r && !!this.shapeAt(r, cursor ?? null); } },
      rel: queryRelations(this, cursor, perspective),
      lang: queryLanguages(this, cursor),
      env: { here: (src) => herePredicate(this, src, cursor), inRange: (target) => inRangePredicate(this, target, cursor) },
      time: {
        cursor,
        recurring: (n) => time.noteTime(n).recurring,
        occurring: (n) => !!time.occurring(n, cursor),
        open: openPredicate(this, cursor),
        plane: (n) => { const p = isPlane(this, n) ? undefined : planeOf(this, n, cursor); return p && `[[${p.replace(/\.md$/i, "")}]]`; },
        influenced: () => influencedPredicate(this, cursor),
        dated: (src) => {
          const q = compileWhen(src, this);
          if (!q.ok) return q.error;
          // a month has to fit as a whole, and a year alone can't tell
          return (n) => { const s = time.noteTime(n).start; if (!s || s.precision === "year") return false; for (let d = s.from; d <= s.to; d++) if (!whenHolds(q, d)) return false; return true; };
        },
        span: (n) => { const s = time.noteTime(n); return [s.from, s.to]; },
        spanOf: (t) => this.spanOf(t),
        valueAt: (n, key) => time.valueAt(n, key, cursor),
        parse: (text) => { const r = this.calendars.parse(text); return "error" in r ? r.error : [r.from, r.to]; },
      },
    };
  }

  /** Type of the note a link points to (undefined: no such note). */
  typeOf(target: string): string | undefined { const p = this.resolve(target); return p ? this.notes.get(p)?.type : undefined; }

  hints(n: NoteRecord): Hint[] {
    return [...validateNote(n, this.schemas, (t) => this.typeOf(t)), ...this.shapeProblems(n).map((message) => ({ key: message.split(/[: ]/)[0], message })), ...this.environmentHints(n), ...fieldIssues(this, n), ...encounterIssues(this, n), ...this.whereHints(n), ...this.occursHints(n), ...portalIssues(this, n), ...bleedIssues(this, n), ...echoIssues(this, n), ...languageIssues(this, n), ...(this.schemas.isA(n.type, "language") ? understandsIssues(this, n) : []), ...languageDataIssues(this, n), ...scriptIssues(this, n), ...placeNameIssues(this, n), ...speakerIssues(this, n)];
  }

  private occursHints(n: NoteRecord): Hint[] {
    const src = this.time.noteTime(n).occurs, q = src === undefined ? undefined : compileWhen(src, this, n.path);
    return q && !q.ok ? [{ key: "occurs", message: `occurs: ${q.error}` }] : [];
  }

  /** Seasons and months in a note's distribution that the calendar doesn't have. */
  private seasonHints(n: NoteRecord): Hint[] {
    const out: Hint[] = [];
    if (!Object.keys(n.data).some((k) => k.split("@")[0] === FOUND_IN)) return out;
    for (const [key, v] of Object.entries(n.data)) {
      const base = key.split("@")[0];
      if (base !== SEASONS && base !== FOUND_IN && base !== NOT_FOUND_IN) continue;
      const xs = (Array.isArray(v) ? v : [v]).filter((x): x is string => typeof x === "string" && !!x.trim());
      if (!xs.length) continue;
      for (const src of base === SEASONS ? [seasonsQuery(xs)] : xs.map((x) => splitClause(x).src)) {
        const q = compileWhere(src, this);
        if (q.ok) for (const w of q.timeWarnings) out.push({ key, message: `${key}: ${w}` });
        else if (base === SEASONS) out.push({ key, message: `${key}: ${q.error}` });
      }
    }
    return out;
  }

  /** Where-queries in found-in / not-found-in (and `where` fields) that don't compile, or use unknown values. */
  whereHints(n: NoteRecord): Hint[] {
    const out: Hint[] = [];
    const whereFields = new Set([FOUND_IN, NOT_FOUND_IN, ...(this.schemas.resolve(n.type)?.fields ?? []).filter((f) => f.type === "where").map((f) => f.name)]);
    for (const k of Object.keys(n.data)) {
      const base = k.includes("@") ? k.slice(0, k.indexOf("@")) : k;
      if (!whereFields.has(base)) continue;
      const v = n.data[k];
      for (const x of Array.isArray(v) ? v : [v]) {
        if (x === null || x === undefined || x === "") continue;
        if (typeof x !== "string") { out.push({ key: k, message: `${base} should be a where-query in quotes, or a list of them` }); continue; }
        const { abundance, src } = splitClause(x);
        if (abundance && base !== SPOKEN_IN && this.environment.abundance.length && !this.environment.abundance.includes(abundance)) out.push({ key: k, message: `[${abundance}] isn't in the vocabulary's abundance list (${this.environment.abundance.join(", ")})` });
        const q = compileWhere(src, this);
        if (!q.ok) out.push({ key: k, message: `${base}: ${q.error}${src.length > 40 ? "" : ` in "${src}"`}` });
        else for (const w of q.warnings) out.push({ key: k, message: `${base}: ${w}` });
      }
    }
    for (const { key, message } of this.seasonHints(n)) if (key.split("@")[0] === SEASONS) out.push({ key, message });
    return out;
  }

  /** Provided values the vocabulary doesn't know ("bogg isn't a known terrain; did you mean bog?"). */
  environmentHints(n: NoteRecord): Hint[] {
    const out: Hint[] = seasonalIssues(this, n);
    const voc = this.environment;
    for (const { attr, key } of providedKeys(this, n)) {
      const def = voc.attributes.get(attr);
      for (const k of Object.keys(n.data)) {
        if (k !== key && !k.startsWith(key + "@")) continue;
        const v = n.data[k];
        if (v === null || v === undefined || v === "") continue;
        if (!def) { if (k.startsWith("env-")) out.push({ key: k, message: `${attr} isn't an attribute in environment.yaml yet` }); continue; }
        for (const x of Array.isArray(v) ? v : [v]) {
          if (knownValue(voc, attr, x)) continue;
          if (def.type === "number") { out.push({ key: k, message: `${attr} should be a number` }); continue; }
          const s = suggestValue(voc, attr, String(x));
          out.push({ key: k, message: `${String(x)} isn't a known ${attr}${s ? `; did you mean ${s}?` : ""}` });
        }
      }
      if (def) for (const b of seasonalBlocks(n)) for (const { season, values } of b.seasons) for (const k of key === attr ? [key] : [key, attr]) for (const x of [values[k]].flat()) {
        if (x === null || x === undefined || x === "" || knownValue(voc, attr, x as string)) continue;
        const s = def.type === "number" ? undefined : suggestValue(voc, attr, String(x));
        out.push({ key: b.key, message: def.type === "number" ? `${season}: ${attr} should be a number` : `${season}: ${String(x)} isn't a known ${attr}${s ? `; did you mean ${s}?` : ""}` });
      }
    }
    return out;
  }

  /** Everything known about a point of a space at a time (GEOGRAPHY.md §4.2). */
  locality(space: string, p: Pt, t: Cursor): Locality { return resolveLocality(this, space, p, t); }

  /** Text of a world file, or null. */
  fileText(path: VaultPath): string | null { return this.files.get(path)?.text ?? null; }

  private hashOf(path: VaultPath): string | undefined { return this.notes.get(path)?.hash ?? this.files.get(path)?.hash; }

  /** Resolve an attachment reference such as "[[erathis.png]]" or "Assets/maps/erathis.png". */
  resolveAsset(ref: string): VaultPath | undefined {
    const t = ref.replace(/^!?\[\[/, "").replace(/\]\]$/, "").split("|")[0].replace(/\\$/, "").trim().replace(/^\/+/, "").toLowerCase();
    return this.assets.get(t) ?? this.assets.get("name:" + t.split("/").pop());
  }

  // ---------- relations (RELATIONS.md) ----------

  /**
   * Every typed relation as of t (null: timeless), as it is, or as the public or some note's people
   * hold it to be. Cached per vault version; the last few are kept.
   */
  relationGraph(t: Cursor = null, perspective: Perspective = TRUTH): RelationGraph {
    if (this.relationCache.version !== this.version) this.relationCache = { version: this.version, graphs: new Map() };
    const key = `${t}|${perspective}`;
    const graphs = this.relationCache.graphs;
    let g = graphs.get(key);
    if (!g) {
      g = buildRelationGraph(this, t, perspective);
      graphs.set(key, g);
      if (graphs.size > 12) graphs.delete(graphs.keys().next().value!);
    }
    return g;
  }

  /** Problems with relation settings: relations.yaml, and schema fields naming a kind it doesn't have. */
  relationErrors(): string[] {
    const out = [...this.relations.errors, ...echoErrors(this)];
    for (const type of this.schemas.types()) {
      for (const f of this.schemas.byType.get(type)!.fields) {
        if (f.kind && !this.relations.kinds.has(f.kind)) out.push(`types/${type}.yaml: field ${f.name}: no relation kind "${f.kind}"`);
      }
    }
    return out;
  }

  /** Is this property of a note GM-only: by its field, the config, its relation kind, or a claim that stands in for it? */
  isSecretProperty(n: NoteRecord, key: string): boolean {
    if (this.player) return false;
    return key === NOT_NEEDED || this.schemas.field(n.type, key)?.secret === true || this.config.secretProperties.includes(key) || this.secretByKind(n.type, key) || claimsOf(this, n).some((c) => c.truth === key || c.field.name === key);
  }

  /** Is this property of a note GM-only because of the relation kind its schema field gives it? */
  secretByKind(type: string, key: string): boolean {
    const k = this.schemas.field(type, key)?.kind;
    return !!k && this.relations.kinds.get(k)?.secret === true;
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
    const e = echoAt(this, space, null);
    return [...this.notes.values()].filter((n) => n.place && n.data["map-hidden"] !== true && (n.place.space === space || (!!e && n.place.space === e.of && e.shows(n))));
  }

  /** Map notes that show `space` (first one is used as the background). */
  mapsFor(space: string): NoteRecord[] {
    return [...this.notes.values()].filter((n) => n.type === "map" && (typeof n.data.space === "string" ? n.data.space : this.defaultSpace) === space)
      .sort((a, b) => a.path.localeCompare(b.path));
  }

  // ---------- changes ----------

  /**
   * Apply mutations as one undoable step. Conflicting writes are replayed on the fresh file once.
   * `moved` says the step renames or moves a note (see rename.ts).
   */
  apply(label: string, mutations: Mutation[], moved?: Moved): Promise<ApplyResult> {
    if (this.player) return Promise.resolve({ ok: false, error: "This is the players' view: it can't be edited." });
    return this.enqueue(async () => {
      const changes: FileChangeRecord[] = [];
      if (moved) this.held = { source: "local", changed: [], removed: [] };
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
        this.release();
        return { ok: false, error: e instanceof Error ? e.message : String(e) };
      }
      const entry: UndoEntry = { label, changes, ...(moved && { moved }) };
      if (changes.length) { this.undoStack.push(entry); this.redoStack = []; if (this.undoStack.length > 200) this.undoStack.shift(); }
      this.release(moved);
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
  /** The undo and redo steps by label, oldest first (the edit history panel). */
  history(): { undo: { label: string; files: number }[]; redo: { label: string; files: number }[] } {
    const one = (e: UndoEntry) => ({ label: e.label, files: e.changes.length });
    return { undo: this.undoStack.map(one), redo: [...this.redoStack].reverse().map(one) };
  }
  redoLabel() { return this.redoStack.at(-1)?.label; }

  undo(): Promise<ApplyResult> { return this.step(this.undoStack, this.redoStack, true); }
  redo(): Promise<ApplyResult> { return this.step(this.redoStack, this.undoStack, false); }

  private step(from: UndoEntry[], to: UndoEntry[], backwards: boolean): Promise<ApplyResult> {
    return this.enqueue(async () => {
      const entry = from.at(-1);
      if (!entry) return { ok: false, error: "nothing to " + (backwards ? "undo" : "redo") };
      const done: FileChangeRecord[] = [];
      const moved = entry.moved && (backwards ? { from: entry.moved.to, to: entry.moved.from, ...(entry.moved.also && { also: entry.moved.also.map((m) => ({ from: m.to, to: m.from })) }) } : entry.moved);
      if (moved) this.held = { source: "local", changed: [], removed: [] };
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
        this.release();
        // A step whose files were changed elsewhere can never be applied again: drop it, so it doesn't
        // block the steps behind it. (Other errors, such as a locked file, may be temporary: keep it.)
        if (e instanceof StaleHistoryError) { from.pop(); return { ok: false, error: e.message + " It was removed from the history." }; }
        return { ok: false, error: e instanceof Error ? e.message : String(e) };
      }
      from.pop();
      to.push(entry);
      this.release(moved);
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
      if (isTextFile(path)) {
        this.files.set(path, { text: c.text, hash: c.hash });
        if (isSidecarPath(path) && !this.assetMtime.has(path)) this.addAsset(path, Date.now());
      }
      return;
    }
    const isNew = !this.notes.has(path);
    this.notes.set(path, parseNoteRecord(path, c.text, c.hash, { defaultSpace: this.defaultSpace, templatesFolder: this.templatesFolder }));
    if (isNew) this.resolver.add(path);
    this.backlinkCache = null;
    this.aliasIndex = null;
  }

  private removeRecord(path: VaultPath) {
    if (this.files.delete(path)) {
      if (isSidecarPath(path)) {
        this.assetMtime.delete(path);
        this.assets.delete(path.toLowerCase());
        const name = "name:" + path.split("/").pop()!.toLowerCase();
        if (this.assets.get(name) === path) {
          this.assets.delete(name);
          for (const other of this.assetMtime.keys()) if ("name:" + other.split("/").pop()!.toLowerCase() === name) { this.assets.set(name, other); break; }
        }
      }
      return;
    }
    if (!this.notes.has(path)) return;
    this.notes.delete(path);
    this.resolver.remove(path);
    this.backlinkCache = null;
    this.aliasIndex = null;
  }

  /** Report what was held as one change. */
  private release(moved?: Moved) {
    const h = this.held;
    this.held = null;
    if (h && (h.changed.length || h.removed.length)) this.emit({ ...h, ...(moved && { moved }) });
  }

  private emit(c: VaultChange) {
    if (this.held) { this.held.changed.push(...c.changed); this.held.removed.push(...c.removed); this.held.world ||= c.world; return; }
    this.version++;
    for (const fn of this.listeners) fn(c);
    this.readFieldImages();
  }
}
