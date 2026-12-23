/** Cells of a map's grid as places (GEOGRAPHY.md §9.10): what each hex holds, a hex key, and a note for a hex. */
import { cellLabel, gridCell, type CellGrid, type Pt } from "../geometry.ts";
import { cellRing } from "../edit/lines.ts";
import { resolveLocality, type Locality } from "../locality.ts";
import type { Mutation } from "../mutations.ts";
import { newNoteText } from "../mutations.ts";
import type { Cursor } from "../time.ts";
import type { NoteRecord, VaultPath } from "../types.ts";
import type { Vault } from "../vault.ts";
import { matchHere } from "../where.ts";
import type { Box, MapInfo } from "../world.ts";
import { describePlace } from "./describe.ts";

export interface MapGrid { kind: CellGrid; size: number }
export interface GridCell { col: number; row: number; center: Pt; label: string }

export const gridOfMap = (m: MapInfo | undefined): MapGrid | undefined => (m && m.grid !== "none" && m.gridSize ? { kind: m.grid, size: m.gridSize } : undefined);
/** The grid of a space: that of its first map with one. */
export const gridOf = (vault: Vault, space: string): MapGrid | undefined => vault.maps(space).map(gridOfMap).find((g) => !!g);
export function cellAt(g: MapGrid, p: Pt): GridCell { const c = gridCell(g.kind, g.size, p); return { ...c, label: cellLabel(c) }; }
/** A cell's name as written: YAML and queries read 0412 as the number 412. */
export const cellName = (v: unknown): string => (typeof v === "number" ? String(v).padStart(4, "0") : String(v).trim());

export function cellCenter(g: MapGrid, col: number, row: number): Pt {
  if (g.kind === "square") return [(col + 0.5) * g.size, (row + 0.5) * g.size];
  const r = g.size / Math.sqrt(3), W = Math.sqrt(3) * r;
  return g.kind === "hex-flat" ? [1.5 * r * col, W * (row + (col & 1) / 2)] : [W * (col + (row & 1) / 2), 1.5 * r * row];
}
/** The cell with this name. */
export function cellOf(g: MapGrid, name: string): GridCell | undefined {
  for (let i = 1; i < name.length; i++) {
    const col = Number(name.slice(0, i)), row = Number(name.slice(i));
    if (Number.isInteger(col) && Number.isInteger(row) && cellLabel({ col, row }) === name) return { col, row, center: cellCenter(g, col, row), label: name };
  }
  return undefined;
}

export interface CellInfo extends GridCell {
  /** The locality at its centre. */
  l: Locality;
  /** The commonest value of each attribute over the cell, with its share; the mean of numbers. */
  attrs: Map<string, { value: string | number; share: number }>;
  water: number;
  notes: VaultPath[];
  /** The note about this cell. */
  own?: VaultPath;
}

/** Points spread over a cell: its centre and a ring halfway out. */
const spots = (g: MapGrid, c: Pt): Pt[] => [c, ...cellRing(g.kind, g.size * 0.55, c)];

/** Notes that are about a cell of this space (`cell: "0412"`). */
export function cellNotes(vault: Vault, space: string): Map<string, NoteRecord> {
  const out = new Map<string, NoteRecord>();
  for (const n of vault.notes.values()) if (n.data.cell !== undefined && n.data.cell !== null && n.data.cell !== "" && (typeof n.data.space === "string" ? n.data.space.trim() : vault.defaultSpace) === space) out.set(cellName(n.data.cell), n);
  return out;
}

/** The secret attributes are left to the caller's vault: a player vault has none. */
export function cellInfo(vault: Vault, space: string, g: MapGrid, c: GridCell, t: Cursor, own = cellNotes(vault, space)): CellInfo {
  const ls = spots(g, c.center).map((p) => resolveLocality(vault, space, p, t)), attrs: CellInfo["attrs"] = new Map();
  for (const [name, def] of vault.environment.attributes) {
    const vals = ls.flatMap((l) => { const v = l.attrs.get(name)?.value; return v === undefined ? [] : [Array.isArray(v) ? v[0] : v]; });
    if (!vals.length) continue;
    if (def.type === "number") { const ns = vals.filter((v): v is number => typeof v === "number"); if (ns.length) attrs.set(name, { value: ns.reduce((a, b) => a + b, 0) / ns.length, share: ns.length / ls.length }); continue; }
    const n = new Map<string, number>();
    for (const v of vals) n.set(String(v), (n.get(String(v)) ?? 0) + 1);
    const [value, k] = [...n].reduce((a, b) => (b[1] > a[1] ? b : a));
    attrs.set(name, { value, share: k / ls.length });
  }
  const notes = vault.placedAt(space, t).filter(({ place }) => cellAt(g, [place.x, place.y]).label === c.label).map(({ n }) => n.path);
  return { ...c, l: ls[0], attrs, water: ls.filter((l) => l.surface?.value === "water").length / ls.length, notes, own: own.get(c.label)?.path };
}

/** The cells whose centre lies in the box, row by row. */
export function cellsIn(g: MapGrid, box: Box): GridCell[] {
  const [[x0, y0], [x1, y1]] = box, seen = new Map<string, GridCell>(), step = g.size / 2.5;
  for (let y = y0; y <= y1; y += step) for (let x = x0; x <= x1; x += step) {
    const c = cellAt(g, [x, y]), k = `${c.col},${c.row}`;
    if (!seen.has(k) && c.center[0] >= x0 && c.center[0] <= x1 && c.center[1] >= y0 && c.center[1] <= y1) seen.set(k, c);
  }
  return [...seen.values()].sort((a, b) => a.col - b.col || a.row - b.row);
}

const COLUMNS = ["terrain", "biome", "climate", "elevation"];
export interface HexKey { head: string[]; rows: string[][] }
/** A table of cells for a hex crawl: what each is like, what is in it and what lives there. Give it a player vault for players. */
export function hexKey(vault: Vault, space: string, g: MapGrid, box: Box, t: Cursor, o: { life?: boolean; water?: boolean } = {}): HexKey {
  const voc = vault.environment, attrs = COLUMNS.filter((a) => voc.attributes.has(a)), title = (p: VaultPath) => vault.get(p)?.title ?? p, own = cellNotes(vault, space);
  const rows = cellsIn(g, box).flatMap((c) => {
    const i = cellInfo(vault, space, g, c, t, own);
    if (i.water > 0.5 && !o.water && !i.notes.length && !i.own) return [];
    const cells = attrs.map((a) => { const v = i.attrs.get(a), unit = voc.attributes.get(a)!.unit; return v === undefined ? "" : typeof v.value === "number" ? `${Math.round(v.value)}${unit ? ` ${unit}` : ""}` : v.value; });
    const things = [...new Set([...(i.own ? [i.own] : []), ...i.notes])].map(title).join(", ");
    return [[c.label, i.water > 0.5 ? "water" : "land", ...cells, i.l.regions[0] ? title(i.l.regions[0].note) : "", things, ...(o.life ? [matchHere(vault, i.l).slice(0, 6).map((m) => title(m.note)).join(", ")] : [])]];
  });
  return { head: ["Hex", "Surface", ...attrs.map((a) => a[0].toUpperCase() + a.slice(1)), "Region", "Here", ...(o.life ? ["Found here"] : [])], rows };
}
export function hexKeyMarkdown(k: HexKey): string {
  const cell = (s: string) => s.replace(/\|/g, "\\|"), row = (r: string[]) => `| ${r.map(cell).join(" | ")} |`;
  return [row(k.head), row(k.head.map(() => "---")), ...k.rows.map(row)].join("\n") + "\n";
}
export function hexKeyCsv(k: HexKey): string {
  const q = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  return [k.head, ...k.rows].map((r) => r.map(q).join(",")).join("\n") + "\n";
}

/** A note about a cell, with what the place is like. */
export function cellNote(vault: Vault, space: string, i: CellInfo, folder = "Geography/"): { ms: Mutation[]; path: VaultPath } | { error: string } {
  const title = `Hex ${i.label}`, path = `${folder}${title}.md`;
  if ([...vault.notes.keys()].some((k) => k.toLowerCase() === path.toLowerCase())) return { error: `There is already a note ${path}` };
  const round = (x: number) => Math.round(x * 100) / 100, region = i.l.regions.find((r) => !r.via && !r.secret);
  const data = { type: vault.schemas.types().includes("hex") ? "hex" : "place", space, cell: i.label, coords: [round(i.center[0]), round(i.center[1])], ...(region && { region: `[[${vault.get(region.note)!.title}]]` }) };
  return { path, ms: [{ kind: "create", path, text: newNoteText(data, `# ${title}\n\n${describePlace(vault, i.l)}\n`) }] };
}
