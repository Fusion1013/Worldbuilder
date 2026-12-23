/**
 * Fields (GEOGRAPHY.md §3.3): a number for every point, such as elevation or rainfall. A field note
 * names the attribute and the data: a grayscale image, or a grid painted in the app and kept next to
 * the note as `*.field.json`.
 */
import { stringify } from "yaml";
import type { Mutation } from "../mutations.ts";
import { hash2, inShape, type MultiPoly, type Pt } from "../geometry.ts";
import { echoAt } from "../planes/echo.ts";
import type { Cursor } from "../time.ts";
import type { NoteRecord, VaultPath } from "../types.ts";
import type { Vault } from "../vault.ts";
import { parseBox, type Box } from "../world.ts";
import { NODATA, type GrayImage } from "./png.ts";

export const FIELD_FORMAT = "worldbuilder-field/1";
export const FIELD_FILE = /\.field\.json$/i;
const TOP = NODATA - 1;

export interface FieldGrid {
  /** The corner of the first cell, and the size of a cell, in space units. */
  origin: Pt; cell: Pt;
  w: number; h: number;
  /** Row by row: 0 is `lo`, 65534 is `hi`, 65535 is nothing. */
  data: Uint16Array;
  lo: number; hi: number;
}

// ---------- reading and writing ----------

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function toBase64(row: Uint16Array): string {
  let s = "";
  const n = row.length * 2, at = (i: number) => (i < n ? (i & 1 ? row[i >> 1] >> 8 : row[i >> 1] & 255) : 0);
  for (let i = 0; i < n; i += 3) {
    const v = (at(i) << 16) | (at(i + 1) << 8) | at(i + 2);
    s += B64[v >> 18] + B64[(v >> 12) & 63] + (i + 1 < n ? B64[(v >> 6) & 63] : "=") + (i + 2 < n ? B64[v & 63] : "=");
  }
  return s;
}
function fromBase64(s: string, out: Uint16Array): boolean {
  const n = out.length * 2;
  if (s.length !== Math.ceil(n / 3) * 4) return false;
  let i = 0;
  for (let k = 0; k < s.length; k += 4) {
    const c = [0, 1, 2, 3].map((j) => (s[k + j] === "=" ? 0 : B64.indexOf(s[k + j])));
    if (c.some((x) => x < 0)) return false;
    const v = (c[0] << 18) | (c[1] << 12) | (c[2] << 6) | c[3];
    for (const b of [v >> 16, (v >> 8) & 255, v & 255]) { if (i >= n) break; out[i >> 1] |= i & 1 ? b << 8 : b; i++; }
  }
  return true;
}

const pair = (v: unknown): v is [number, number] => Array.isArray(v) && v.length === 2 && v.every((x) => typeof x === "number" && Number.isFinite(x));

export function parseFieldFile(text: string): { grid?: FieldGrid; error?: string } {
  let d: any;
  try { d = JSON.parse(text); } catch { return { error: "isn't valid JSON" }; }
  if (!d || d.format !== FIELD_FORMAT) return { error: `isn't a field (format should be "${FIELD_FORMAT}")` };
  const cell = typeof d.cell === "number" ? [d.cell, d.cell] : d.cell;
  if (!pair(d.origin) || !pair(cell) || cell[0] <= 0 || cell[1] <= 0) return { error: "needs an origin and a cell size" };
  if (!pair(d.size) || d.size.some((x: number) => !Number.isInteger(x) || x < 1) || d.size[0] * d.size[1] > 4_000_000) return { error: "needs a size in whole cells" };
  if (!pair(d.range) || d.range[0] >= d.range[1]) return { error: "needs a range, [lowest, highest]" };
  if (d.encoding !== "u16-base64" || !Array.isArray(d.rows)) return { error: `needs rows in the encoding "u16-base64"` };
  const [w, h] = d.size, data = new Uint16Array(w * h).fill(NODATA);
  for (let y = 0; y < Math.min(h, d.rows.length); y++) {
    if (d.rows[y] === "" || d.rows[y] === null) continue;   // an empty row
    const row = new Uint16Array(w);
    if (typeof d.rows[y] !== "string" || !fromBase64(d.rows[y], row)) return { error: `row ${y + 1} can't be read` };
    data.set(row, y * w);
  }
  return { grid: { origin: d.origin, cell: cell as Pt, w, h, data, lo: d.range[0], hi: d.range[1] } };
}

/** One row to a line, so that a painted hill changes a few lines of the file. */
export function writeFieldFile(g: FieldGrid, space: string, field: string): string {
  const rows = Array.from({ length: g.h }, (_, y) => { const r = g.data.subarray(y * g.w, (y + 1) * g.w); return r.every((v) => v === NODATA) ? "" : toBase64(r); });
  const head = { format: FIELD_FORMAT, space, field, origin: g.origin, cell: g.cell, size: [g.w, g.h], range: [g.lo, g.hi], encoding: "u16-base64" };
  return `{\n${Object.entries(head).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(",\n")},\n  "rows": [\n${rows.map((r) => `    ${JSON.stringify(r)}`).join(",\n")}\n  ]\n}\n`;
}

export function emptyGrid(bounds: Box, lo: number, hi: number, across = 160): FieldGrid {
  const [[x0, y0], [x1, y1]] = bounds, W = x1 - x0, H = y1 - y0, cell = Math.max(W, H) / across;
  const w = Math.max(1, Math.round(W / cell)), h = Math.max(1, Math.round(H / cell));
  return { origin: [x0, y0], cell: [W / w, H / h], w, h, data: new Uint16Array(w * h).fill(NODATA), lo, hi };
}
export const gridOfImage = (img: GrayImage, bounds: Box, range: [number, number]): FieldGrid => ({
  origin: bounds[0], cell: [(bounds[1][0] - bounds[0][0]) / img.width, (bounds[1][1] - bounds[0][1]) / img.height], w: img.width, h: img.height, data: img.data, lo: range[0], hi: range[1],
});

export const cellValue = (g: FieldGrid, i: number): number | undefined => (g.data[i] === NODATA ? undefined : g.lo + (g.data[i] / TOP) * (g.hi - g.lo));
export const encodeValue = (g: Pick<FieldGrid, "lo" | "hi">, v: number) => Math.max(0, Math.min(TOP, Math.round(((v - g.lo) / (g.hi - g.lo)) * TOP)));

/** The value at a point, blended between the centres of the cells around it; nothing in an empty cell. */
export function sampleField(g: FieldGrid, p: Pt): number | undefined {
  const x = (p[0] - g.origin[0]) / g.cell[0], y = (p[1] - g.origin[1]) / g.cell[1];
  if (!(x >= 0 && y >= 0 && x <= g.w && y <= g.h)) return undefined;
  const cx = Math.min(g.w - 1, Math.floor(x)), cy = Math.min(g.h - 1, Math.floor(y));
  if (g.data[cy * g.w + cx] === NODATA) return undefined;
  const fx = x - 0.5, fy = y - 0.5, x0 = Math.floor(fx), y0 = Math.floor(fy);
  let sum = 0, weight = 0;
  for (let k = 0; k < 4; k++) {
    const i = x0 + (k & 1), j = y0 + (k >> 1), w = (k & 1 ? fx - x0 : 1 - (fx - x0)) * (k >> 1 ? fy - y0 : 1 - (fy - y0));
    const v = g.data[Math.max(0, Math.min(g.h - 1, j)) * g.w + Math.max(0, Math.min(g.w - 1, i))];
    if (v === NODATA || w <= 0) continue;
    sum += v * w; weight += w;
  }
  return weight > 0 ? g.lo + (sum / weight / TOP) * (g.hi - g.lo) : undefined;
}

// ---------- field notes ----------

export const isField = (vault: Vault, n: NoteRecord) => n.type === "field" || vault.schemas.isA(n.type, "field");
/** The attribute a field note gives. */
export const fieldAttr = (n: NoteRecord): string | undefined => (typeof n.data.field === "string" && n.data.field.trim() ? n.data.field.trim() : undefined);
export const fieldSpace = (vault: Vault, n: NoteRecord): string => (typeof n.data.space === "string" && n.data.space.trim() ? n.data.space.trim() : vault.defaultSpace);
const refOf = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);

export interface FieldEntry { n: NoteRecord; attr: string; grid: FieldGrid; path: VaultPath; secret: boolean; area: number }
export interface FieldState { path?: VaultPath; grid?: FieldGrid; error?: string; warning?: string; /** Its picture is still being read. */ pending?: boolean; painted?: boolean }

interface Cache { version: number; notes: NoteRecord[]; byKey: Map<string, FieldEntry[]>; attrs: Set<string> }
const caches = new WeakMap<Vault, Cache>();
function cacheOf(vault: Vault): Cache {
  let c = caches.get(vault);
  if (!c || c.version !== vault.version) {
    const notes = [...vault.notes.values()].filter((n) => isField(vault, n));
    c = { version: vault.version, notes, byKey: new Map(), attrs: new Set(notes.flatMap((n) => fieldAttr(n) ?? [])) };
    caches.set(vault, c);
  }
  return c;
}
export const fieldNotes = (vault: Vault): NoteRecord[] => cacheOf(vault).notes;

/** A field note's data in force at t. */
export function fieldState(vault: Vault, n: NoteRecord, t: Cursor): FieldState {
  const ref = refOf(vault.time.valueAt(n, "data", t) ?? n.data.data);
  if (!ref) return { error: "has no data yet: a grayscale image, or a field to paint" };
  const path = vault.resolveAsset(ref);
  if (!path) return { error: `there is no file ${ref.replace(/^!?\[\[|\]\]$/g, "")}` };
  if (FIELD_FILE.test(path)) { const r = vault.fieldFile(path); return { path, painted: true, grid: r.grid, ...(r.error && { error: `${path} ${r.error}` }) }; }
  const img = vault.fieldImage(path);
  if (!img) return { path, pending: true };
  if (img.error !== undefined) return { path, error: `${path} ${img.error}` };
  const range = pair(n.data.range) ? n.data.range : undefined;
  if (!range || range[0] === range[1]) return { path, error: "needs a range: what black and white stand for, like range: [-2000, 6200]" };
  const bounds = parseBox(n.data.bounds) ?? vault.spaceBounds(fieldSpace(vault, n));
  if (!bounds) return { path, error: "needs bounds: the corners of the picture on the map" };
  return { path, grid: gridOfImage(img.image!, bounds, range), ...(img.image!.bits < 16 && { warning: `${path} has ${img.image!.bits} bits a pixel, so its values come in ${2 ** img.image!.bits} steps; 16 bits is smoother` }) };
}

/** The fields of a space at t, smallest first: a detailed one lies over a rough one of the whole world. */
export function fieldEntries(vault: Vault, space: string, t: Cursor): FieldEntry[] {
  const c = cacheOf(vault);
  if (!c.notes.length) return [];
  const key = `${space}\u0000${t}`;
  let out = c.byKey.get(key);
  if (!out) {
    const echo = echoAt(vault, space, t);
    out = c.notes.flatMap((n) => {
      const attr = fieldAttr(n), s = fieldSpace(vault, n);
      if (!attr || vault.environment.attributes.get(attr)?.type !== "number" || (s !== space && !(echo?.of === s && echo.shows(n))) || (t !== null && !vault.time.exists(n, t))) return [];
      const { grid, path } = fieldState(vault, n, t);
      return grid ? [{ n, attr, grid, path: path!, secret: vault.isSecret(n), area: Math.abs(grid.w * grid.cell[0] * grid.h * grid.cell[1]) }] : [];
    }).sort((a, b) => a.area - b.area || a.n.title.localeCompare(b.n.title));
    if (c.byKey.size > 32) c.byKey.clear();
    c.byKey.set(key, out);
  }
  return out;
}

/** What is wrong with a field note. */
export function fieldIssues(vault: Vault, n: NoteRecord): { key: string; message: string }[] {
  if (!isField(vault, n)) return [];
  const attr = fieldAttr(n), out: { key: string; message: string }[] = [];
  if (!attr) out.push({ key: "field", message: "field: say which attribute this gives, like elevation" });
  else {
    const def = vault.environment.attributes.get(attr);
    if (!def) out.push({ key: "field", message: `field: ${attr} isn't an attribute in environment.yaml` });
    else if (def.type !== "number") out.push({ key: "field", message: `field: ${attr} has named values, and a field gives numbers` });
  }
  const s = fieldState(vault, n, null);
  if (s.error) out.push({ key: "data", message: `data: ${s.error}` });
  if (s.warning) out.push({ key: "data", message: `data: ${s.warning}` });
  return out;
}

// ---------- painting ----------

export type FieldOp = "raise" | "lower" | "set" | "smooth" | "noise" | "erase";
export const FIELD_OPS: readonly FieldOp[] = ["raise", "lower", "set", "smooth", "noise", "erase"];
/** `amount`: how much to raise, lower or roughen by, or the value to set. `mask`: paint only inside it. */
export interface FieldBrush { op: FieldOp; radius: number; amount: number; /** Where raising starts in an empty cell. */ base?: number; mask?: MultiPoly }

/** The field after one stroke. The edge of the brush fades out. Undefined: nothing changed. */
export function paintField(g: FieldGrid, stroke: Pt[], b: FieldBrush): FieldGrid | undefined {
  if (!stroke.length) return undefined;
  const r = Math.max(b.radius, Math.max(...g.cell) * 0.51), xs = stroke.map((p) => p[0]), ys = stroke.map((p) => p[1]);
  const ix = (x: number) => (x - g.origin[0]) / g.cell[0] - 0.5, iy = (y: number) => (y - g.origin[1]) / g.cell[1] - 0.5;
  const i0 = Math.max(0, Math.floor(ix(Math.min(...xs) - r))), i1 = Math.min(g.w - 1, Math.ceil(ix(Math.max(...xs) + r)));
  const j0 = Math.max(0, Math.floor(iy(Math.min(...ys) - r))), j1 = Math.min(g.h - 1, Math.ceil(iy(Math.max(...ys) + r)));
  const base = b.base ?? Math.max(g.lo, Math.min(g.hi, 0)), next = new Map<number, number | undefined>();
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const p: Pt = [g.origin[0] + (i + 0.5) * g.cell[0], g.origin[1] + (j + 0.5) * g.cell[1]];
    let d = Infinity;
    for (let k = 0; k < stroke.length; k++) {
      const a = stroke[Math.max(0, k - 1)], q = stroke[k], dx = q[0] - a[0], dy = q[1] - a[1], l = dx * dx + dy * dy;
      const f = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l)) : 0;
      d = Math.min(d, Math.hypot(p[0] - a[0] - f * dx, p[1] - a[1] - f * dy));
    }
    if (d > r || (b.mask && !inShape(p, { kind: "area", polys: b.mask }))) continue;
    const k = j * g.w + i, old = cellValue(g, k), u = 1 - d / r, soft = u * u * (3 - 2 * u);
    if (b.op === "erase") { if (old !== undefined) next.set(k, undefined); continue; }
    if (b.op === "set") { next.set(k, old === undefined ? b.amount : old + (b.amount - old) * Math.min(1, soft * 2)); continue; }
    if (b.op === "smooth") {
      if (old === undefined) continue;
      let sum = 0, n = 0;
      for (let y = Math.max(0, j - 2); y <= Math.min(g.h - 1, j + 2); y++) for (let x = Math.max(0, i - 2); x <= Math.min(g.w - 1, i + 2); x++) { const v = cellValue(g, y * g.w + x); if (v !== undefined) { sum += v; n++; } }
      next.set(k, old + (sum / n - old) * soft);
      continue;
    }
    const by = b.op === "noise" ? (hash2(i, j, 7) * 2 - 1) * b.amount : b.op === "lower" ? -b.amount : b.amount;
    if (b.op === "noise" && old === undefined) continue;
    next.set(k, (old ?? base) + by * soft);
  }
  if (!next.size) return undefined;
  // a value past the ends of the range widens it, with room to go on
  let lo = g.lo, hi = g.hi;
  for (const v of next.values()) { if (v === undefined) continue; if (v < lo) lo = v; if (v > hi) hi = v; }
  const span = g.hi - g.lo;
  if (lo < g.lo) lo = Math.floor(lo - span * 0.25);
  if (hi > g.hi) hi = Math.ceil(hi + span * 0.25);
  const out: FieldGrid = { ...g, lo, hi, data: g.data.slice() };
  if (lo !== g.lo || hi !== g.hi) for (let k = 0; k < out.data.length; k++) { const v = cellValue(g, k); if (v !== undefined) out.data[k] = encodeValue(out, v); }
  let changed = lo !== g.lo || hi !== g.hi;
  for (const [k, v] of next) { const e = v === undefined ? NODATA : encodeValue(out, v); if (out.data[k] !== e) { out.data[k] = e; changed = true; } }
  return changed ? out : undefined;
}

const fileStem = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "field";
function freeFile(vault: Vault, folder: string, stem: string): string {
  let f = `${stem}.field.json`;
  for (let i = 2; vault.resolveAsset(f) || vault.fileText(folder + f) !== null; i++) f = `${stem}-${i}.field.json`;
  return f;
}
const folderOf = (p: VaultPath) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/") + 1) : "");

/** Write a painted field back: the version in force at t. */
export function fieldWrite(vault: Vault, n: NoteRecord, t: Cursor, g: FieldGrid): Mutation[] {
  const s = fieldState(vault, n, t);
  if (!s.path || !s.painted) return [];
  return [{ kind: "setText", path: s.path, text: writeFieldFile(g, fieldSpace(vault, n), fieldAttr(n) ?? ""), baseText: vault.fileText(s.path) }];
}

/** A new field to paint for an attribute: its note and its empty grid, over the whole space. */
export function newField(vault: Vault, space: string, attr: string, o: { title?: string; folder?: string; range?: [number, number]; secret?: boolean } = {}): { ms: Mutation[]; path: VaultPath } | { error: string } {
  const def = vault.environment.attributes.get(attr), bounds = vault.spaceBounds(space);
  if (def?.type !== "number") return { error: `${attr} isn't a number in environment.yaml, so it can't be painted as a field` };
  if (!bounds) return { error: "This map has no bounds yet: give the map note bounds first" };
  const range = o.range ?? def.range ?? ({ elevation: [-1000, 4000], rainfall: [0, 4000], temperature: [-40, 40] } as Record<string, [number, number]>)[attr] ?? [0, 100];
  const map = vault.maps(space)[0]?.title, title = o.title ?? `${attr[0].toUpperCase()}${attr.slice(1)}${map ? ` of ${map}` : ""}`.replace(/[\\/:*?"<>|#^[\]]/g, " ");
  const folder = o.folder ?? "Geography/", path = `${folder}${title}.md`;
  if ([...vault.notes.keys()].some((k) => k.toLowerCase() === path.toLowerCase())) return { error: `There is already a note ${path}` };
  const file = freeFile(vault, folder, fileStem(title));
  const data = { type: "field", space, field: attr, data: `[[${file}]]`, ...((o.secret || def.secret) && { secret: true }) };
  return { path, ms: [
    { kind: "create", path: folder + file, text: writeFieldFile(emptyGrid(bounds, range[0], range[1]), space, attr) },
    { kind: "create", path, text: `---\n${stringify(data, { lineWidth: 0 })}---\n# ${title}\n` },
  ] };
}

/** Turn an image field into one that can be painted: the same values on a grid of at most `across` cells. The picture stays. */
export function paintableCopy(vault: Vault, n: NoteRecord, across = 320): Mutation[] | string {
  const key = "data", s = fieldState(vault, n, null);
  if (s.painted) return "This field can be painted already";
  if (!s.grid) return s.error ?? "The picture is still being read";
  const g = s.grid, end: Pt = [g.origin[0] + g.w * g.cell[0], g.origin[1] + g.h * g.cell[1]];
  const out = emptyGrid([g.origin, end], Math.min(g.lo, g.hi), Math.max(g.lo, g.hi), Math.min(across, Math.max(g.w, g.h)));
  for (let j = 0; j < out.h; j++) for (let i = 0; i < out.w; i++) {
    const v = sampleField(g, [out.origin[0] + (i + 0.5) * out.cell[0], out.origin[1] + (j + 0.5) * out.cell[1]]);
    if (v !== undefined) out.data[j * out.w + i] = encodeValue(out, v);
  }
  const folder = folderOf(n.path), file = freeFile(vault, folder, fileStem(n.title));
  return [
    { kind: "create", path: folder + file, text: writeFieldFile(out, fieldSpace(vault, n), fieldAttr(n) ?? "") },
    { kind: "setProperty", path: n.path, key, value: `[[${file}]]` },
  ];
}
