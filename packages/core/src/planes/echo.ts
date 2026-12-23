/**
 * Echo planes (PLANES.md §4.5): a space with `echo-of` shows its parent's land without a copy of it.
 * What differs is a note in the echo's own space, with `replaces` if it stands for something there.
 */
import { stringify } from "yaml";
import { writeShapeFile } from "../geometry.ts";
import { splitLink } from "../links.ts";
import type { Mutation } from "../mutations.ts";
import type { Cursor } from "../time.ts";
import type { NoteRecord, VaultPath } from "../types.ts";
import type { NoteShape, Vault } from "../vault.ts";
import { isPortal } from "./portals.ts";
import { planeOfSpace } from "./planes.ts";

export const REPLACES = "replaces";
/** What an echo keeps when it doesn't say: land and water, no towns or borders. */
export const ECHO_KEEPS = ["landmass", "island", "water-body", "river", "biome", "geology", "climate-zone", "field", "landmark"];

export interface Echo { space: string; of: string; keeps: (type: string) => boolean }

interface Cache { version: number; echoes: Map<string, Echo | null>; replacing: NoteRecord[]; gone: Map<string, Set<VaultPath>> }
const caches = new WeakMap<Vault, Cache>();
const baseOf = (k: string) => k.split("@")[0];
function cacheOf(vault: Vault): Cache {
  let c = caches.get(vault);
  if (!c || c.version !== vault.version) {
    c = { version: vault.version, echoes: new Map(), replacing: [...vault.notes.values()].filter((n) => Object.keys(n.data).some((k) => baseOf(k) === REPLACES)), gone: new Map() };
    caches.set(vault, c);
  }
  return c;
}

/** What a space echoes, if it does. */
export function echoOf(vault: Vault, space: string): Echo | undefined {
  const def = vault.config.spaces[space];
  if (!def?.echoOf) return undefined;
  const c = cacheOf(vault);
  let e = c.echoes.get(space);
  if (e === undefined) {
    const types = def.echoKeeps ?? ECHO_KEEPS, seen = new Map<string, boolean>();
    // a portal leads from one map to another, so it is never on two
    const keeps = (t: string) => { let k = seen.get(t); if (k === undefined) { k = t !== "map" && t !== "portal" && !vault.schemas.isA(t, "portal") && types.some((x) => t === x || vault.schemas.isA(t, x)); seen.set(t, k); } return k; };
    e = { space, of: def.echoOf, keeps };
    c.echoes.set(space, e);
  }
  return e ?? undefined;
}

const targets = (vault: Vault, v: unknown): string[] => (Array.isArray(v) ? v : [v]).filter((x): x is string => typeof x === "string" && !!x.trim()).map((x) => splitLink(x.trim().replace(/^\[\[|\]\]$/g, "")).target);
/** The map a replacing note is on: its `space`, also when it has nothing drawn there. */
const spaceOf = (vault: Vault, n: NoteRecord, t: Cursor): string => {
  const s = vault.time.valueAt(n, "space", t) ?? n.data.space;
  return typeof s === "string" && s.trim() ? s.trim() : vault.shapeAt(n, t)?.space ?? vault.defaultSpace;
};

/** The parent's notes that something in the echo stands for at `t`, or that are removed there. */
export function replacedIn(vault: Vault, space: string, t: Cursor): Set<VaultPath> {
  const c = cacheOf(vault), key = `${space}\u0000${t}`;
  let out = c.gone.get(key);
  if (!out) {
    out = new Set();
    for (const n of c.replacing) {
      if ((t !== null && !vault.time.exists(n, t)) || spaceOf(vault, n, t) !== space) continue;
      for (const x of targets(vault, vault.time.valueAt(n, REPLACES, t))) { const p = vault.resolve(x); if (p && p !== n.path) out.add(p); }
    }
    if (c.gone.size > 64) c.gone.clear();
    c.gone.set(key, out);
  }
  return out;
}

export interface EchoView { of: string; shows: (n: NoteRecord) => boolean }
/** An echo at `t`: which notes can show through. Whether one is on the parent's map is for the caller to see. Get it once for a pass over all notes. */
export function echoAt(vault: Vault, space: string, t: Cursor): EchoView | undefined {
  const e = echoOf(vault, space);
  if (!e) return undefined;
  const gone = replacedIn(vault, space, t);
  return { of: e.of, shows: gone.size ? (n) => e.keeps(n.type) && !gone.has(n.path) : (n) => e.keeps(n.type) };
}

/** The parent's notes that an echo shows at `t`. */
export function echoed(vault: Vault, space: string, t: Cursor): NoteRecord[] {
  return echoOf(vault, space) ? [...new Set([...vault.shapesIn(space, t).filter((x) => x.s.echo).map((x) => x.n), ...vault.placedAt(space, t).filter((x) => x.place.echo).map((x) => x.n)])] : [];
}

/** What is wrong with the echoes in config.yaml (what only the notes can tell). */
export function echoErrors(vault: Vault): string[] {
  const known = new Set(vault.schemas.types()), all = new Set([...Object.keys(vault.config.spaces), vault.defaultSpace]);
  return Object.values(vault.config.spaces).flatMap((s) => {
    if (!s.echoOf) return [];
    const at = `config.yaml: space "${s.name}": `, out: string[] = [];
    if (!all.has(s.echoOf) && !vault.maps(s.echoOf).length && !vault.placed(s.echoOf).length) out.push(`${at}there is no space "${s.echoOf}" to echo`);
    for (const t of s.echoKeeps ?? []) {
      if (t === "portal" || vault.schemas.isA(t, "portal")) out.push(`${at}portals can't be echoed`);
      else if (!known.has(t)) out.push(`${at}echo-keeps has "${t}", which isn't a type`);
    }
    return out;
  });
}

/** What is wrong with a note's `replaces`. */
export function echoIssues(vault: Vault, n: NoteRecord): { key: string; message: string }[] {
  if (!Object.keys(n.data).some((k) => baseOf(k) === REPLACES) || !Object.values(vault.config.spaces).some((s) => s.echoOf)) return [];
  const out: { key: string; message: string }[] = [];
  const mapped = ["place", "zone"].some((x) => n.type === x || vault.schemas.isA(n.type, x));
  for (const key of Object.keys(n.data).filter((k) => baseOf(k) === REPLACES)) {
    // a dated line is tested on its first day
    const day = vault.time.noteTime(n).changes.get(REPLACES)?.find((c) => c.key === key)?.day ?? null, e = echoOf(vault, spaceOf(vault, n, day));
    if (!e) { if (mapped) out.push({ key, message: `${key} is for notes on an echo's map, and "${spaceOf(vault, n, day)}" isn't one` }); continue; }
    for (const x of targets(vault, n.data[key])) {
      const p = vault.resolve(x), o = p ? vault.get(p) : undefined;
      if (!o) out.push({ key, message: `${key}: there is no note "${x}"` });
      else if (!e.keeps(o.type)) out.push({ key, message: `${key}: ${o.title} is a ${o.type}, which this echo doesn't show` });
      else if (![vault.shapeAt(o, day)?.space, vault.time.placeAt(o, day)?.space, o.place?.space, vault.shapeAt(o, null)?.space].includes(e.of)) out.push({ key, message: `${key}: ${o.title} isn't on the map of "${e.of}"` });
    }
  }
  return out;
}

/** Properties that say where or when something is drawn, or are its own name: not for its counterpart. */
const OWN = new Set(["type", "space", "coords", "shape", "at", "aliases", "map-hidden", "secret", REPLACES]);
const hasLink = (v: unknown): boolean => (typeof v === "string" ? v.includes("[[") : !!v && typeof v === "object" && Object.values(v).some(hasLink));

/**
 * The note that stands for a parent's note on an echo: a copy to change ("change"), or one with
 * nothing drawn, which takes it away there ("remove"). Or what is in the way.
 */
export function replacePlan(vault: Vault, n: NoteRecord, space: string, t: Cursor, mode: "change" | "remove"): { ms: Mutation[]; path: VaultPath } | { error: string } {
  const s = vault.shapeOn(n, space, t), pl = vault.placeOn(n, space, t);
  if (!s?.echo && !pl?.echo) return { error: `${n.title} doesn't show through on this map` };
  const pp = planeOfSpace(vault, space), plane = pp ? vault.get(pp) : undefined;
  const folder = n.path.includes("/") ? n.path.slice(0, n.path.lastIndexOf("/") + 1) : "", title = `${n.title} (${plane?.title ?? space})`, path = `${folder}${title}.md`;
  if ([...vault.notes.keys()].some((k) => k.toLowerCase() === path.toLowerCase())) return { error: `There is already a note ${path}` };
  const link = `[[${vault.resolve(n.title) === n.path ? n.title : n.path.replace(/\.md$/i, "")}]]`;
  const data: Record<string, unknown> = { type: n.type, space, [REPLACES]: link };
  // its name says which plane it is on, so it is as secret as that is
  if (n.data.secret === true || (plane && vault.isSecret(plane))) data.secret = true;
  const ms: Mutation[] = [];
  if (mode === "change") {
    for (const [k, v] of Object.entries(n.data)) if (!OWN.has(baseOf(k)) && !hasLink(v)) data[k] = v;
    if (pl) data.coords = [pl.x, pl.y];
    if (s) {
      const stem = title.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "shape";
      let file = `${stem}.geojson`;
      for (let i = 2; vault.resolveAsset(file) || vault.fileText(folder + file) !== null; i++) file = `${stem}-${i}.geojson`;
      ms.push({ kind: "create", path: folder + file, text: writeShapeFile({ ...s.file, shape: s.shape, space }) });
      data.shape = `[[${file}]]`;
    }
  }
  const what = mode === "change" ? `${link} as it is here.` : `${link} isn't here.`;
  ms.push({ kind: "create", path, text: `---\n${stringify(data, { lineWidth: 0 })}---\n# ${title}\n\n${what}\n` });
  return { ms, path };
}
