/**
 * Planar bleed (PLANES.md §4.6): a portal with a `bleed-radius` works as a zone round where it stands,
 * and round its other end, that provides `planar-bleed` and `planar-strength`. No zone is drawn.
 *
 * It lasts as long as the portal exists, open or closed, and its numbers hold from date to date without
 * sliding between them. Ranges are cached between dated changes only, so nothing here may change on
 * any other day.
 */
import { ENV_PREFIX, knownValue, suggestValue } from "../environment.ts";
import { METRES, bbox, bufferShape, shapeArea, type MultiPoly, type Pt, type Shape } from "../geometry.ts";
import type { ZoneEntry } from "../locality.ts";
import type { Cursor } from "../time.ts";
import type { NoteRecord, VaultPath } from "../types.ts";
import type { Vault } from "../vault.ts";
import { planeOf, planeOfSpace } from "./planes.ts";
import { isPlane, isPortal, portalAt, portals } from "./portals.ts";

/** The attributes bleed provides, and the keys it comes from. */
export const PLANAR_BLEED = "planar-bleed", PLANAR_STRENGTH = "planar-strength";
export const BLEED_RADIUS = "bleed-radius", BLEED_STRENGTH = "bleed-strength", BLEEDS_AS = "bleeds-as";

const slug = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** What `planar-bleed` is near a way to this plane: `bleeds-as`, or the value named after it. */
export function bleedValue(vault: Vault, plane: VaultPath): string | undefined {
  const n = vault.get(plane), def = vault.environment.attributes.get(PLANAR_BLEED);
  if (!n || !def) return undefined;
  const as = n.data[BLEEDS_AS];
  if (typeof as === "string" && as.trim()) return as.trim();
  const aliases = [n.data.aliases ?? []].flat().filter((a): a is string => typeof a === "string"), names = [n.title, ...aliases].map(slug).filter(Boolean);
  if (!def.values.length) return names[0];   // any value goes
  const bare = names.map((x) => x.replace(/^the-/, "")), known = new Map(def.values.map((v) => [slug(v).replace(/^the-/, ""), v]));
  // "Tenebris, Realm of Night" is tenebris, and "Plane of Dreams" is dreams
  for (const x of [...bare, bare[0]?.split("-")[0], ...bare.map((b) => /(?:^|-)plane-of-(.+)$/.exec(b)?.[1])]) { const v = x && known.get(x); if (v) return v; }
  return undefined;
}

/** The number in force at t. Before the first dated one the plain one holds: `bleed-strength@1330: 0` is a seal. */
function numberAt(vault: Vault, n: NoteRecord, key: string, t: Cursor): number | undefined {
  const dated = t === null ? undefined : vault.time.noteTime(n).changes.get(key)?.filter((d) => d.day <= t).at(-1);
  const v = dated ? dated.value : n.data[key];
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

export interface BleedEnd {
  space: string;
  /** The planes that come through here, and their values. */
  planes: VaultPath[];
  values: string[];
  /** In the units of this end's own space. */
  radius: number;
  /** What it spreads from. */
  from: Shape | Pt;
}
export interface Bleed { strength?: number; near?: BleedEnd; far?: BleedEnd }

/** What a portal lets through at t, on both sides; undefined when nothing. */
export function bleedAt(vault: Vault, n: NoteRecord, t: Cursor): Bleed | undefined {
  if (!isPortal(vault, n) || (t !== null && !vault.time.exists(n, t))) return undefined;
  const radius = numberAt(vault, n, BLEED_RADIUS, t), strength = numberAt(vault, n, BLEED_STRENGTH, t);
  if (!radius || radius < 0 || (strength !== undefined && strength <= 0)) return undefined;
  const p = portalAt(vault, n, t), drawn = vault.shapeAt(n, t), space = drawn?.space ?? p.near?.space;
  const home = planeOf(vault, n, t) ?? (space ? planeOfSpace(vault, space) : undefined), planes = p.planes.filter((x) => x !== home);
  if (!planes.length) return undefined;
  const values = (list: VaultPath[]) => [...new Set(list.flatMap((x) => bleedValue(vault, x) ?? []))];
  const out: Bleed = strength === undefined ? {} : { strength };
  if (space) out.near = { space, planes, values: values(planes), radius, from: drawn?.shape ?? [p.near!.x, p.near!.y] };
  if (p.far && home && !p.oneWay) {
    const unit = (s: string | undefined) => METRES[(s ? vault.spaceDef(s).units ?? "" : "").toLowerCase()], a = unit(space), b = unit(p.far.space);
    out.far = { space: p.far.space, planes: [home], values: values([home]), radius: a && b ? (radius * a) / b : radius, from: [p.far.x, p.far.y] };
  }
  return out.near || out.far ? out : undefined;
}

const SIDES = 72, ROUND = Math.sqrt(Math.PI / ((SIDES / 2) * Math.sin((2 * Math.PI) / SIDES)));
/** A circle as a polygon of the same area. */
const circle = ([x, y]: Pt, r: number): MultiPoly => [[Array.from({ length: SIDES }, (_, i): Pt => { const a = (i / SIDES) * 2 * Math.PI; return [x + Math.cos(a) * r * ROUND, y + Math.sin(a) * r * ROUND]; })]];
const isPoint = (x: Shape | Pt): x is Pt => Array.isArray(x);

/** The bleed on a map at t, as zones beside the drawn ones. */
export function bleedZones(vault: Vault, space: string, t: Cursor): ZoneEntry[] {
  if (!vault.environment.attributes.has(PLANAR_BLEED)) return [];
  const out: ZoneEntry[] = [];
  for (const n of portals(vault)) {
    const b = bleedAt(vault, n, t);
    for (const end of [b?.near, b?.far]) {
      if (!end || end.space !== space) continue;
      const polys = isPoint(end.from) ? circle(end.from, end.radius) : bufferShape(end.from, end.radius, 24);
      // an outline too long to grow exactly stays as it is, with a buffer
      const shape: Shape = polys ? { kind: "area", polys } : (end.from as Shape), values: ZoneEntry["values"] = {};
      if (end.values.length) values[PLANAR_BLEED] = end.values;
      if (b!.strength !== undefined) values[PLANAR_STRENGTH] = [b!.strength];
      out.push({
        n, shape, bbox: bbox(shape), area: shapeArea(shape), buffer: polys ? 0 : end.radius, kind: "zone", priority: 0, values,
        provides: Object.keys(values).map((attr) => ({ attr, key: attr === PLANAR_BLEED ? BLEED_RADIUS : BLEED_STRENGTH })),
        secret: vault.isSecret(n) || end.planes.some((p) => vault.isSecret(vault.get(p)!)),
      });
    }
  }
  return out;
}

/** What is wrong with the bleed of a portal, or with what a plane bleeds as. */
export function bleedIssues(vault: Vault, n: NoteRecord): { key: string; message: string }[] {
  const out: { key: string; message: string }[] = [], voc = vault.environment, def = voc.attributes.get(PLANAR_BLEED);
  const missing = `environment.yaml has no ${PLANAR_BLEED} attribute yet, so this does nothing`;
  if (isPlane(vault, n) && typeof n.data[BLEEDS_AS] === "string" && n.data[BLEEDS_AS].trim()) {
    const v = n.data[BLEEDS_AS].trim(), near = suggestValue(voc, PLANAR_BLEED, v);
    if (!def) out.push({ key: BLEEDS_AS, message: `${BLEEDS_AS}: ${missing}` });
    else if (!knownValue(voc, PLANAR_BLEED, v)) out.push({ key: BLEEDS_AS, message: `${v} isn't a known ${PLANAR_BLEED}${near ? `; did you mean ${near}?` : ""}` });
  }
  if (!isPortal(vault, n)) return out;
  const range = voc.attributes.get(PLANAR_STRENGTH)?.range ?? [0, Infinity];
  let spreads = false;
  for (const [key, v] of Object.entries(n.data)) {
    const base = key.split("@")[0];
    if ((base !== BLEED_RADIUS && base !== BLEED_STRENGTH) || typeof v !== "number") continue;
    if (base === BLEED_RADIUS) { if (v < 0) out.push({ key, message: `${key}: a distance can't be below 0` }); else if (v > 0) spreads = true; }
    else if (v < range[0] || v > range[1]) out.push({ key, message: `${key}: ${PLANAR_STRENGTH} goes from ${range[0]}${Number.isFinite(range[1]) ? ` to ${range[1]}` : " up"}` });
  }
  const say = (message: string) => out.push({ key: BLEED_RADIUS, message: `${BLEED_RADIUS}: ${message}` });
  if (!spreads) { if (n.data[BLEED_STRENGTH] !== undefined && n.data[BLEED_STRENGTH] !== null && n.data[BLEED_STRENGTH] !== 0 && n.data[BLEED_RADIUS] === undefined) out.push({ key: BLEED_STRENGTH, message: `${BLEED_STRENGTH}: not used without a ${BLEED_RADIUS}` }); return out; }
  if (!def) { say(missing); return out; }
  const p = portalAt(vault, n, null), home = planeOf(vault, n, null), planes = p.planes.filter((x) => x !== home);
  if (p.planes.length && !planes.length) say("it stays on one plane, so nothing comes through");
  // the other side needs a value only where there is a map for it
  for (const x of [...planes, ...(home && planes.length && p.far && !p.oneWay ? [home] : [])]) if (bleedValue(vault, x) === undefined) say(`${vault.get(x)!.title} has no ${PLANAR_BLEED} value; add one to environment.yaml, or say which with ${BLEEDS_AS} on its note`);
  return out;
}

/** Values of `planar-bleed` that only planes in `hidden` stand for, and that no other note uses. For what players get. */
export function hiddenBleedValues(vault: Vault, hidden: (n: NoteRecord) => boolean): Set<string> {
  const planes = [...vault.notes.values()].filter((n) => isPlane(vault, n)), of = (list: NoteRecord[]) => new Set(list.flatMap((n) => bleedValue(vault, n.path) ?? []));
  const out = of(planes.filter(hidden)), known = of(planes.filter((n) => !hidden(n)));
  for (const v of known) out.delete(v);
  if (!out.size) return out;
  const keys = [PLANAR_BLEED, ENV_PREFIX + PLANAR_BLEED, "found-in", "not-found-in", "seasonal"], word = (v: string) => new RegExp(`(^|[^\\w-])${v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\w-])`, "i");
  for (const n of vault.notes.values()) {
    if (hidden(n)) continue;
    const said = JSON.stringify(Object.entries(n.data).filter(([k]) => keys.includes(k.split("@")[0])).map(([, v]) => v));
    if (said !== "[]") for (const v of out) if (word(v).test(said)) out.delete(v);
  }
  return out;
}
