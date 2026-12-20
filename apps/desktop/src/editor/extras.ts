/**
 * Quick creation (MAP-EDITOR.md §8.4): rapid placement (click, click, click to make numbered markers
 * of one type), Duplicate (Ctrl+D: a new note with a copy of the shape, offset a little) and F2 to
 * rename a note nothing links to yet.
 */
import { newNoteText, type Mutation, type NoteRecord, type Shape, type Vault } from "@worldbuilder/core";
import { newFeatureMutations } from "../shapeedit.ts";
import { BAD_NAME } from "../util.ts";
import { bboxOf, translate } from "./geom.ts";
import { snapPoint } from "./layers.ts";
import { folderFor } from "./sketches.ts";
import type { ToolCtx, ToolImpl } from "./tool.ts";

const SHAPE_BASES = ["region", "zone", "river", "route", "landmass", "water-body"];
const folderOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
const join = (f: string, n: string) => (f ? `${f}/${n}` : n);
const exists = (vault: Vault, path: string) => [...vault.notes.keys()].some((k) => k.toLowerCase() === path.toLowerCase()) || vault.fileText(path) !== null;

/** Types the Place tool can make: places that are markers, not areas. */
export function placeTypes(vault: Vault): string[] {
  return vault.schemas.types().filter((t) => vault.schemas.isA(t, "place") && !SHAPE_BASES.some((b) => vault.schemas.isA(t, b)) && t !== "map").sort();
}
export const typeName = (vault: Vault, t: string) => { const n = vault.schemas.resolve(t)?.name ?? t; return n.charAt(0).toUpperCase() + n.slice(1); };

/** "Village 4": the first free number for a base name in a folder. */
export function nextNumbered(vault: Vault, folder: string, base: string): string {
  for (let k = 1; ; k++) if (!exists(vault, join(folder, `${base} ${k}.md`))) return `${base} ${k}`;
}

// ---------------------------------------------------------------- the Place tool (T)

export const placeTool: ToolImpl = {
  down() { return false; },   // a drag pans; a click places
  move(e, c) { snapPoint(c, e.pt, { ctrl: e.ctrl, extra: ["markers", "lines", "coast"] }); c.session.hover = e.pt; c.refresh(); },
  click(e, c) {
    const t = c.tool;
    if (t.kind !== "place") return true;
    const at = snapPoint(c, e.pt, { ctrl: e.ctrl, extra: ["markers", "lines", "coast"] }).pt;
    const folder = folderFor(c.vault, t.type);
    const base = c.session.placeBase.trim() || typeName(c.vault, t.type);
    if (BAD_NAME.test(base)) { c.status("Names can't contain \\ / : * ? \" < > | # ^ [ ]", "error"); return true; }
    const name = nextNumbered(c.vault, folder, base);
    const r = (x: number) => Math.round(x * 1000) / 1000;
    const props: Record<string, unknown> = { type: t.type, ...(c.space !== c.vault.defaultSpace ? { space: c.space } : {}), coords: [r(at[0]), r(at[1])] };
    const path = join(folder, `${name}.md`);
    void c.run(`Place ${name}`, [{ kind: "create", path, text: newNoteText(props, `# ${name}\n`) }]).then((ok) => {
      if (ok) { c.select(path); c.status(`Placed ${name}. Keep clicking for more; F2 renames the selected one.`); }
    });
    c.session.snapHit = null;
    return true;
  },
  hint: (c) => {
    const t = c.tool;
    if (t.kind !== "place") return "";
    const base = c.session.placeBase.trim() || typeName(c.vault, t.type);
    return `Click to place ${base} ${nextNumbered(c.vault, folderFor(c.vault, t.type), base).split(" ").pop()}, then the next · F2 renames the selected one · Esc stops · Ctrl: no snapping`;
  },
  overlay(c, d) {
    const h = c.session.snapHit ?? (c.session.hover ? { pt: c.session.hover } : null);
    if (h) d.dot(h.pt, { radius: 6, color: "#ffd166", weight: 2, fillColor: "#1b1f24", fillOpacity: 0.8 });
  },
};

// ---------------------------------------------------------------- Duplicate (Ctrl+D)

/** A new note of the same type and parent with a copy of the shape, offset by about 3 % of its size. */
export async function duplicateFeature(c: ToolCtx, path: string): Promise<string | null> {
  const n = c.vault.get(path);
  const s = n ? c.vault.shapeAt(n, c.editCursor) : undefined;
  if (!n || !s || s.space !== c.space) { c.status("Select a feature with a shape on this map to duplicate it (Ctrl+D)", "error"); return null; }
  const [x0, y0, x1, y1] = bboxOf(s.shape);
  const off = Math.max((x1 - x0) * 0.03, 24 / c.scale());
  const shape: Shape = translate(s.shape, off, off);
  const folder = folderOf(n.path);
  let k = 2;
  while (exists(c.vault, join(folder, `${n.title} ${k}.md`))) k++;
  const finalName = `${n.title} ${k}`;
  const props: Record<string, unknown> = {};
  for (const k of ["part-of", "biome", "climate"]) if (typeof n.data[k] === "string" || Array.isArray(n.data[k])) props[k] = n.data[k];
  const ms = newFeatureMutations(c.vault, { folder, name: finalName, type: n.type, space: c.space, shape, props });
  if (typeof ms === "string") { c.status(ms, "error"); return null; }
  const np = join(folder, `${finalName}.md`);
  if (!(await c.run(`Duplicate ${n.title} as ${finalName}`, ms))) return null;
  c.select(np);
  c.setTool({ kind: "edit-shape", path: np });
  c.status(`${finalName}: a copy of ${n.title}, ready to reshape. It isn't taken from its neighbours until you paint it.`);
  return np;
}

// ---------------------------------------------------------------- rename (F2)

/**
 * Rename a note that nothing links to yet (a freshly placed marker): the file moves and its heading
 * follows. Notes with links are left to Obsidian, which updates the links.
 */
export function renameMutations(vault: Vault, n: NoteRecord, name: string): Mutation[] | string {
  const clean = name.trim();
  if (!clean) return "Give it a name.";
  if (BAD_NAME.test(clean)) return "Names can't contain \\ / : * ? \" < > | # ^ [ ]";
  if (clean === n.title) return [];
  const links = vault.backlinks(n.path).length;
  if (links) return `${n.title} has ${links} link${links === 1 ? "" : "s"} to it: rename it in Obsidian, which updates them.`;
  const path = join(folderOf(n.path), `${clean}.md`);
  if (exists(vault, path)) return `There's already a note ${path}.`;
  const text = n.text;
  const body = text.replace(new RegExp(`^# ${n.title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`, "m"), `# ${clean}`);
  return [{ kind: "create", path, text: body }, { kind: "trash", path: n.path }];
}

