/**
 * World settings (`_worldbuilder/config.yaml`), coordinate spaces and map notes.
 */
import { parse as parseYaml } from "yaml";
import type { NoteRecord } from "./types.ts";

export const WB_FOLDER = "_worldbuilder";
export const CONFIG_PATH = `${WB_FOLDER}/config.yaml`;

export type Box = [[number, number], [number, number]];

export interface SpaceDef {
  name: string;
  units?: string;
  parent?: string;
  /** Link target of the note this space sits at in its parent ("Varn"). */
  anchor?: string;
  /** Footprint in the parent space. */
  extent?: Box;
  /** The space's own extent in its units (used to project into the parent). */
  bounds?: Box;
  /** What a point is when no landmass or water-body zone says (GEOGRAPHY.md §3.4). */
  surface?: "land" | "water";
  /** y of the equator and the distance from it to a pole, for a rough latitude. */
  equator?: number;
  poleDistance?: number;
  /** Where no landmass or water body says, a point is under water below this elevation (GEOGRAPHY.md §3.4). */
  seaLevel?: number;
  /** The plane it is on, as a link target (PLANES.md §4.4). Spaces inside it are on the same one. */
  plane?: string;
  /** The space whose land it shows (PLANES.md §4.5), and the types it takes from there. */
  echoOf?: string;
  echoKeeps?: string[];
}

export interface WorldConfig {
  defaultSpace: string;
  spaces: Record<string, SpaceDef>;
  /** Named filter presets: name -> query. */
  filters: Record<string, string>;
  /** Folders whose notes are GM-only. */
  secretFolders: string[];
  /** Properties that are GM-only on every note (`secret-properties`), besides schema fields marked secret. */
  secretProperties: string[];
  /** Add property types to Obsidian's `.obsidian/types.json` (`obsidian-types: false` turns it off). */
  obsidianTypes: boolean;
  /** Asset style setting (Phase 5 uses it; kept here so it round-trips). */
  unitSymbols?: string;
  /** Calendar id or name that world time counts in. */
  defaultCalendar?: string;
  /** The world's "now", as written (a date in the default calendar). */
  present?: string;
  /** Named dates shown on every time bar. */
  bookmarks: Record<string, string>;
  /** What share words in `spoken-in` and `languages` stand for, in percent (LANGUAGES.md §3.6). */
  speechShares: Record<string, number>;
  errors: string[];
}

const linkTarget = (v: unknown): string | undefined => {
  if (typeof v !== "string" || !v.trim()) return undefined;
  const m = /^\s*!?\[\[([^\]|#^]+)/.exec(v);
  return (m ? m[1] : v).trim();
};

export function parseBox(v: unknown): Box | undefined {
  if (!Array.isArray(v) || v.length !== 2) return undefined;
  if (!v.every((c) => Array.isArray(c) && c.length === 2 && c.every((n) => typeof n === "number" && Number.isFinite(n)))) return undefined;
  const [[x0, y0], [x1, y1]] = v as number[][];
  if (x0 === x1 || y0 === y1) return undefined;
  return [[Math.min(x0, x1), Math.min(y0, y1)], [Math.max(x0, x1), Math.max(y0, y1)]];
}

export function parseConfig(text: string | null | undefined): WorldConfig {
  const cfg: WorldConfig = { defaultSpace: "world", spaces: {}, filters: {}, secretFolders: [], secretProperties: [], obsidianTypes: true, bookmarks: {}, speechShares: {}, errors: [] };
  if (!text) return cfg;
  let raw: any;
  try { raw = parseYaml(text); } catch (e) { cfg.errors.push("config.yaml can't be read: " + (e instanceof Error ? e.message : String(e))); return cfg; }
  if (!raw || typeof raw !== "object") return cfg;
  if (typeof raw["default-space"] === "string" && raw["default-space"].trim()) cfg.defaultSpace = raw["default-space"].trim();
  if (raw.spaces && typeof raw.spaces === "object") {
    for (const [name, d] of Object.entries<any>(raw.spaces)) {
      const def: SpaceDef = { name };
      if (d && typeof d === "object") {
        if (typeof d.units === "string") def.units = d.units;
        if (typeof d.parent === "string") def.parent = d.parent;
        def.anchor = linkTarget(d.anchor);
        def.plane = linkTarget(d.plane);
        def.extent = parseBox(d.extent);
        def.bounds = parseBox(d.bounds);
        if (d.extent !== undefined && !def.extent) cfg.errors.push(`space "${name}": extent must be [[x0, y0], [x1, y1]]`);
        if (d.surface === "land" || d.surface === "water") def.surface = d.surface;
        else if (d.surface !== undefined) cfg.errors.push(`space "${name}": surface should be land or water`);
        if (typeof d.equator === "number" && Number.isFinite(d.equator)) def.equator = d.equator;
        if (typeof d["pole-distance"] === "number" && d["pole-distance"] > 0) def.poleDistance = d["pole-distance"];
        if (typeof d["sea-level"] === "number" && Number.isFinite(d["sea-level"])) def.seaLevel = d["sea-level"];
        else if (d["sea-level"] !== undefined) cfg.errors.push(`space "${name}": sea-level should be a number`);
        if (typeof d["echo-of"] === "string" && d["echo-of"].trim()) def.echoOf = d["echo-of"].trim();
        if (Array.isArray(d["echo-keeps"])) def.echoKeeps = d["echo-keeps"].filter((x: unknown): x is string => typeof x === "string" && !!x.trim()).map((x: string) => x.trim());
        else if (d["echo-keeps"] !== undefined) cfg.errors.push(`space "${name}": echo-keeps should be a list of types`);
        if (def.parent === name) { cfg.errors.push(`space "${name}" can't be its own parent`); delete def.parent; }
      }
      cfg.spaces[name] = def;
    }
  }
  if (raw.filters && typeof raw.filters === "object") {
    for (const [k, v] of Object.entries(raw.filters)) if (typeof v === "string") cfg.filters[k] = v;
  }
  if (raw["obsidian-types"] === false) cfg.obsidianTypes = false;
  if (Array.isArray(raw["secret-properties"])) cfg.secretProperties = raw["secret-properties"].filter((x: unknown) => typeof x === "string").map((s: string) => s.trim()).filter(Boolean);
  if (Array.isArray(raw["secret-folders"])) cfg.secretFolders = raw["secret-folders"].filter((x: unknown) => typeof x === "string").map((s: string) => s.replace(/^\/+|\/+$/g, ""));
  if (typeof raw["unit-symbols"] === "string") cfg.unitSymbols = raw["unit-symbols"];
  if (typeof raw["default-calendar"] === "string" && raw["default-calendar"].trim()) cfg.defaultCalendar = raw["default-calendar"].trim();
  if (raw.present !== undefined && raw.present !== null && raw.present !== "") cfg.present = String(raw.present);
  if (raw.bookmarks && typeof raw.bookmarks === "object") {
    for (const [k, v] of Object.entries(raw.bookmarks)) if (typeof v === "string" || typeof v === "number") cfg.bookmarks[k] = String(v);
  }
  if (raw["speech-shares"] && typeof raw["speech-shares"] === "object") {
    for (const [k, v] of Object.entries(raw["speech-shares"])) {
      if (typeof v === "number" && v >= 0 && v <= 100) cfg.speechShares[k.toLowerCase()] = v;
      else cfg.errors.push(`speech-shares: ${k} should be a percentage from 0 to 100`);
    }
  }
  // a parent cycle would make drill-down loop forever: cut it
  for (const name of Object.keys(cfg.spaces)) {
    const seen = new Set<string>([name]);
    let cur = cfg.spaces[name];
    while (cur?.parent) {
      if (seen.has(cur.parent)) { cfg.errors.push(`spaces ${[...seen].join(" → ")} form a loop`); cur.parent = undefined; break; }
      seen.add(cur.parent);
      cur = cfg.spaces[cur.parent];
    }
  }
  for (const d of Object.values(cfg.spaces)) if (d.parent && d.plane) {
    cfg.errors.push(`space "${d.name}": plane goes on the outermost space, and those inside it are on the same one; this one is ignored`);
    d.plane = undefined;
  }
  // an echo shows a map as it is: no chains, and nothing around it
  for (const d of Object.values(cfg.spaces)) {
    if (!d.echoOf) continue;
    const of = cfg.spaces[d.echoOf];
    const wrong = d.echoOf === d.name ? "can't echo itself" : d.parent ? "is inside another, so it can't be an echo" : raw.spaces[d.echoOf]?.["echo-of"] ? `echoes "${d.echoOf}", which is an echo itself` : undefined;
    if (wrong) { cfg.errors.push(`space "${d.name}" ${wrong}`); d.echoOf = undefined; continue; }
    if (of && d.units && d.units !== of.units) cfg.errors.push(`space "${d.name}" is measured in ${of.units ?? "the units"} of "${of.name}", which it echoes; its own units are ignored`);
    if (of) Object.assign(d, { units: of.units, surface: d.surface ?? of.surface, equator: of.equator, poleDistance: of.poleDistance, seaLevel: of.seaLevel });
    if (d.bounds) { cfg.errors.push(`space "${d.name}" has the bounds of "${d.echoOf}", which it echoes; its own are ignored`); d.bounds = undefined; }
  }
  return cfg;
}

export type MapKind = "world" | "region" | "city" | "building" | "battle" | "other";
export type GridKind = "none" | "square" | "hex-flat" | "hex-pointy";

export interface MapInfo {
  path: string;
  title: string;
  space: string;
  kind: MapKind;
  image?: string;
  bounds?: Box;
  /** Initial view, if narrower than the bounds (region maps on a world space). */
  view?: Box;
  grid: GridKind;
  gridSize?: number;
  defaultFilter?: string;
  layers?: string[];
  /** Time cursor the map opens at: a date, "present" or "timeless". */
  date?: string;
  calendar?: string;
  /** Map art sidecar (`[[erathis.art.json]]`); dated versions use `art@date`. */
  art?: string;
  /** The map whose image and art it shows: that of the space it echoes. */
  echoOf?: string;
}

const KINDS = new Set(["world", "region", "city", "building", "battle", "other"]);
const GRIDS = new Set(["none", "square", "hex-flat", "hex-pointy"]);

export function parseMapNote(n: NoteRecord, defaultSpace: string): MapInfo {
  const d = n.data;
  const kind = (typeof d["map-kind"] === "string" && KINDS.has(d["map-kind"]) ? d["map-kind"] : "other") as MapKind;
  const grid = (typeof d.grid === "string" && GRIDS.has(d.grid) ? d.grid : kind === "building" ? "square" : "none") as GridKind;
  return {
    path: n.path, title: n.title,
    space: typeof d.space === "string" && d.space.trim() ? d.space.trim() : defaultSpace,
    kind,
    image: typeof d.image === "string" && d.image.trim() ? d.image : undefined,
    bounds: parseBox(d.bounds),
    view: parseBox(d.view),
    grid,
    gridSize: typeof d["grid-size"] === "number" && d["grid-size"] > 0 ? d["grid-size"] : undefined,
    defaultFilter: typeof d["default-filter"] === "string" && d["default-filter"].trim() ? d["default-filter"] : undefined,
    layers: Array.isArray(d.layers) ? d.layers.filter((x): x is string => typeof x === "string") : undefined,
    date: d.date !== undefined && d.date !== null && d.date !== "" ? String(d.date) : undefined,
    calendar: typeof d.calendar === "string" && d.calendar.trim() ? d.calendar.trim() : undefined,
    art: typeof d.art === "string" && d.art.trim() ? d.art : undefined,
  };
}

/** Linear map from a child space's bounds onto its extent in the parent. */
export function projector(bounds: Box, extent: Box) {
  const sx = (extent[1][0] - extent[0][0]) / (bounds[1][0] - bounds[0][0]);
  const sy = (extent[1][1] - extent[0][1]) / (bounds[1][1] - bounds[0][1]);
  return {
    toParent: (x: number, y: number): [number, number] => [extent[0][0] + (x - bounds[0][0]) * sx, extent[0][1] + (y - bounds[0][1]) * sy],
    toChild: (x: number, y: number): [number, number] => [bounds[0][0] + (x - extent[0][0]) / sx, bounds[0][1] + (y - extent[0][1]) / sy],
  };
}

/** GM-only: `secret: true`, or inside a secret folder. */
export function isSecret(n: NoteRecord, cfg: Pick<WorldConfig, "secretFolders">): boolean {
  if (n.data.secret === true) return true;
  return cfg.secretFolders.some((f) => n.path.startsWith(f + "/"));
}

/** Notes that may leave the GM's hands (exports, player views). Every exporter must filter through this. */
export function playerSafe<T extends NoteRecord>(notes: Iterable<T>, cfg: Pick<WorldConfig, "secretFolders">): T[] {
  return [...notes].filter((n) => !isSecret(n, cfg));
}
