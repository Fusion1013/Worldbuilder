/** What has been written about each nation, by type and by century (WORKBENCH.md §5.4). */
import { bbox, inShape, shapeArea } from "../geometry.ts";
import { linkTarget } from "../linking.ts";
import type { Mutation } from "../mutations.ts";
import type { NoteRecord, VaultPath } from "../types.ts";
import type { Vault } from "../vault.ts";
import { isFilled } from "./expected.ts";
import { folderFor } from "./guess.ts";
import { inWorkbench } from "./settings.ts";

/** How a note was placed: it is the column, its properties lead there, it lies inside the border, or only its folder says so. */
export type PlacedBy = "self" | "property" | "border" | "folder";
export interface Member { column: VaultPath; how: PlacedBy }

/** Links followed from a note to its nation at most: a person, their guild, its city, its nation. */
const STEPS = 5;

/** The type whose notes are the columns: the one chosen, else nation if there are any, else region. */
export function columnType(vault: Vault): string {
  const chosen = vault.workbench.coverage.columns;
  if (chosen) return chosen;
  return [...vault.notes.values()].some((n) => vault.schemas.isA(n.type, "nation") && inWorkbench(vault, n)) ? "nation" : "region";
}

const nameIn = (v: string) => (/\[\[([^\]|#^]+)/.exec(v)?.[1] ?? v).replace(/\\$/, "").trim();
const isUnder = (path: string, folder: string) => path.startsWith(folder + "/");

/** The columns, and a function that says which of them a note belongs to. Work it out once per change of the vault. */
export function membership(vault: Vault, type = columnType(vault)): { columns: NoteRecord[]; of: (n: NoteRecord) => Member[] } {
  const now = vault.present(), via = vault.workbench.coverage.via;
  const columns = [...vault.notes.values()].filter((n) => vault.schemas.isA(n.type, type) && inWorkbench(vault, n)).sort((a, b) => a.title.localeCompare(b.title));
  const isColumn = new Set(columns.map((n) => n.path));
  // smallest first, so an enclave belongs to itself; nations that have fallen come after those that stand
  const bordered = columns.map((n) => ({ n, s: vault.shapeAt(n, now) })).filter((x) => x.s?.shape.kind === "area")
    .map((x) => ({ path: x.n.path, space: x.s!.space, shape: x.s!.shape, box: bbox(x.s!.shape), area: shapeArea(x.s!.shape), gone: !vault.time.exists(x.n, now) }))
    .sort((a, b) => Number(a.gone) - Number(b.gone) || a.area - b.area);
  const homes = new Map<string, VaultPath[]>();
  for (const c of columns) homes.set(c.folder, [...(homes.get(c.folder) ?? []), c.path]);

  /** Notes a property links to: what holds at the present date, or its last value when the world has no date. */
  const linked = (n: NoteRecord, key: string): NoteRecord[] => {
    const v = vault.time.valueAt(n, key, now) ?? (now === null ? vault.time.noteTime(n).changes.get(key)?.at(-1)?.value : undefined);
    return [v].flat().filter((x): x is string => typeof x === "string" && !!x.trim()).map((x) => vault.get(vault.resolveLoose(nameIn(x)) ?? "")).filter((x): x is NoteRecord => !!x);
  };
  const follow = (n: NoteRecord, steps: number, seen: Set<VaultPath>): VaultPath[] => {
    for (const key of via) {
      const found = new Set<VaultPath>();
      for (const to of linked(n, key)) {
        if (isColumn.has(to.path)) found.add(to.path);
        else if (steps > 1 && !seen.has(to.path)) for (const p of follow(to, steps - 1, new Set([...seen, to.path]))) found.add(p);
      }
      if (found.size) return [...found];
    }
    return [];
  };
  const of = (n: NoteRecord): Member[] => {
    if (isColumn.has(n.path)) return [{ column: n.path, how: "self" }];
    const led = follow(n, STEPS, new Set([n.path]));
    if (led.length) return led.map((column) => ({ column, how: "property" }));
    const at = bordered.length ? vault.locationOf(n, now) : undefined;
    if (at) for (const c of bordered) {
      const p = vault.pointIn(c.space, at.space, at.p), b = c.box;
      // the box first: most notes are nowhere near most nations
      if (p && p[0] >= b[0] && p[1] >= b[1] && p[0] <= b[2] && p[1] <= b[3] && inShape(p, c.shape)) return [{ column: c.path, how: "border" }];
    }
    // the innermost folder that holds a column note; one that several share says nothing, nor does the vault's root
    for (let f = n.folder; f; f = f.split("/").slice(0, -1).join("/")) {
      const here = homes.get(f);
      if (here) return here.length === 1 ? [{ column: here[0], how: "folder" }] : [];
    }
    return [];
  };
  return { columns, of };
}

/** Which columns a note belongs to: the first rule that finds any wins. */
export const memberOf = (vault: Vault, n: NoteRecord): Member[] => membership(vault).of(n);

/** The row that counts a type: its own, else that of the nearest type it extends. */
export function rowOf(vault: Vault, type: string): string | undefined {
  const { rows, leaveOut } = vault.workbench.coverage;
  for (let t: string | undefined = type, k = 0; t && k < 20; t = vault.schemas.byType.get(t)?.extends, k++) {
    if (rows.includes(t)) return t;
    if (leaveOut.includes(t)) return undefined;
  }
  return undefined;
}

export interface Cell { notes: { note: NoteRecord; how: PlacedBy | "none" }[]; byFolder: number }
/** `cells` is keyed by column path; `""` holds what belongs to no column. A column with nothing has no entry. */
export interface CoverageRow<K> { key: K; cells: Map<VaultPath, Cell> }
export interface Coverage {
  type: string;
  columns: NoteRecord[];
  rows: CoverageRow<string>[];
  /** Dated notes by the first year of their century, oldest first; centuries without any are missing. */
  history: CoverageRow<number>[];
}

/** Notes that are about the game or the app, not about the world. */
const NOT_HISTORY = ["session", "map", "board", "relationship"];

export function coverage(vault: Vault, scope?: (n: NoteRecord) => boolean): Coverage {
  const type = columnType(vault), { columns, of } = membership(vault, type);
  const rows = new Map(vault.workbench.coverage.rows.filter((t) => vault.schemas.has(t) && !vault.schemas.isA(t, type)).map((t) => [t, new Map<VaultPath, Cell>()]));
  const centuries = new Map<number, Map<VaultPath, Cell>>();
  const cal = vault.calendars.default;
  const add = (cells: Map<VaultPath, Cell>, note: NoteRecord, ms: Member[]) => {
    for (const m of ms.length ? ms : [{ column: "", how: "none" as const }]) {
      let c = cells.get(m.column);
      if (!c) cells.set(m.column, (c = { notes: [], byFolder: 0 }));
      c.notes.push({ note, how: m.how });
      if (m.how === "folder") c.byFolder++;
    }
  };
  for (const n of vault.notes.values()) {
    if (!inWorkbench(vault, n) || (scope && !scope(n))) continue;
    const row = rows.get(rowOf(vault, n.type) ?? "");
    const start = NOT_HISTORY.some((t) => vault.schemas.isA(n.type, t)) ? undefined : vault.time.noteTime(n).start;
    if (!row && !start) continue;
    const ms = of(n);
    if (row) add(row, n, ms);
    if (start) {
      const century = Math.floor(cal.fromWorld(start.from).year / 100) * 100;
      if (!centuries.has(century)) centuries.set(century, new Map());
      add(centuries.get(century)!, n, ms);
    }
  }
  for (const cells of rows.values()) for (const c of cells.values()) c.notes.sort((a, b) => a.note.title.localeCompare(b.note.title));
  const day = (n: NoteRecord) => vault.time.noteTime(n).start!.from;
  for (const cells of centuries.values()) for (const c of cells.values()) c.notes.sort((a, b) => day(a.note) - day(b.note));
  return {
    type, columns, rows: [...rows].map(([key, cells]) => ({ key, cells })),
    history: [...centuries].sort((a, b) => a[0] - b[0]).map(([key, cells]) => ({ key, cells })),
  };
}

/** The property a note of this type can name its column with: the first of `via` that may link to one. */
function columnFields(vault: Vault, type: string, column: string): { name: string; many: boolean }[] {
  const out: { name: string; many: boolean }[] = [];
  for (const name of vault.workbench.coverage.via) {
    const f = vault.schemas.field(type, name);
    if ((f?.type === "link" || f?.type === "links") && f.target?.some((t) => vault.schemas.isA(column, t))) out.push({ name, many: f.type === "links" });
  }
  return out;
}

export interface Placing { note: NoteRecord; column: VaultPath; key: string; value: string | string[]; /** On the map, but outside the column's border: Checks would ask about it. */ outside: boolean }

/**
 * What writing folder guesses as properties would do. `cannot` are the notes left alone: their type has no
 * property for it, or the note already says something there.
 */
export function placings(vault: Vault, notes: NoteRecord[]): { set: Placing[]; cannot: NoteRecord[] } {
  const { of } = membership(vault), now = vault.present();
  const set: Placing[] = [], cannot: NoteRecord[] = [];
  for (const note of notes) {
    const m = of(note)[0];
    if (m?.how !== "folder") continue;
    const col = vault.get(m.column)!;
    const taken = (key: string) => Object.keys(note.data).some((k) => (k === key || k.startsWith(key + "@")) && isFilled(vault, note.data[k]));
    const f = columnFields(vault, note.type, col.type).find((x) => !taken(x.name));
    if (!f) { cannot.push(note); continue; }
    const link = `[[${linkTarget(vault, m.column)}]]`;
    set.push({ note, column: m.column, key: f.name, value: f.many ? [link] : link, outside: vault.shapeAt(col, now)?.shape.kind === "area" && !!vault.locationOf(note, now) });
  }
  return { set, cannot };
}

export const placeMutations = (set: Placing[]): Mutation[] => set.map((p) => ({ kind: "setProperty", path: p.note.path, key: p.key, value: p.value }));

/** A new note of a type for a column: the property that names it, and a folder of the column's own when it has one. */
export function newMember(vault: Vault, type: string, column: VaultPath): { props: Record<string, unknown>; folder: string } {
  const col = vault.get(column)!, { columns } = membership(vault);
  const f = columnFields(vault, type, col.type)[0];
  const link = `[[${linkTarget(vault, column)}]]`;
  const props = f ? { [f.name]: f.many ? [link] : link } : {};
  const alone = (c: NoteRecord) => !!c.folder && columns.filter((x) => x.folder === c.folder).length === 1;
  if (!alone(col)) {
    // never a folder that would say the note is another nation's
    const folder = folderFor(vault, type, [column]);
    return { props, folder: columns.some((c) => alone(c) && (folder === c.folder || isUnder(folder, c.folder))) ? col.folder : folder };
  }
  // where this nation keeps them, else the folder name the others use: "People"
  const count = (c: NoteRecord, into: Map<string, number>) => {
    for (const n of vault.notes.values()) {
      if (n.type !== type || !inWorkbench(vault, n) || !(n.folder === c.folder || isUnder(n.folder, c.folder))) continue;
      const rest = n.folder.slice(c.folder.length);
      into.set(rest, (into.get(rest) ?? 0) + 1);
    }
  };
  const most = (m: Map<string, number>) => [...m].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)[0]?.[0];
  const own = new Map<string, number>(), others = new Map<string, number>();
  count(col, own);
  if (!own.size) for (const c of columns) if (c !== col && alone(c)) count(c, others);
  return { props, folder: col.folder + (most(own) ?? most(others) ?? "") };
}
