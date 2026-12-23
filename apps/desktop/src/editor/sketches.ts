/**
 * Sketches (MAP-EDITOR.md §8.6): draw first, decide later. With the *Sketches* layer active, the
 * brush, lasso, wand and line brush make sketches in the map's `<map>.sketch.geojson` instead of
 * painting a feature. *Assign* turns one into the shape of a new or existing note, in one step.
 */
import {
  nextSketchId, nextSketchLabel, SKETCH_KEY, union, writeSketches,
  type Mutation, type NoteRecord, type Shape, type Sketch, type SketchFile, type Vault,
} from "@worldbuilder/core";
import { freeName, newFeatureMutations, shapeMutations } from "../shapeedit.ts";
import type { ToolCtx } from "./tool.ts";

/** The active "feature" that means: draw a sketch. */
export const SKETCH_ACTIVE = "#sketches";
export const sketching = (c: ToolCtx) => c.active === SKETCH_ACTIVE;

const slug = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9.]+/g, "-").replace(/^-+|-+$/g, "") || "map";
const folderOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
const join = (f: string, n: string) => (f ? `${f}/${n}` : n);

/** Write a map's sketches: the sidecar (created and linked from the map note if it is new). */
export function sketchFileMutations(vault: Vault, mapPath: string, file: SketchFile): Mutation[] {
  const cur = vault.sketchesFor(mapPath);
  const text = writeSketches(file);
  if (cur.path) return [{ kind: "setText", path: cur.path, text, baseText: vault.fileText(cur.path) }];
  const map = vault.get(mapPath)!;
  const folder = folderOf(mapPath);
  const name = freeName(vault, folder, `${slug(map.title)}.sketch`, ".geojson");
  return [
    { kind: "create", path: join(folder, name), text },
    { kind: "setProperty", path: mapPath, key: SKETCH_KEY, value: `[[${name}]]` },
  ];
}

/** Add a sketch to the map (one undo step). */
export async function addSketch(c: ToolCtx, shape: Shape, label?: string): Promise<boolean> {
  const mapPath = c.info?.path;
  if (!mapPath) { c.status("Sketches belong to a map note: open a map first", "error"); return false; }
  const { file } = c.vault.sketchesFor(mapPath);
  const sk: Sketch = { id: nextSketchId(file), label: label ?? nextSketchLabel(file), shape };
  const next: SketchFile = { space: file.space ?? c.space, sketches: [...file.sketches, sk] };
  const ok = await c.run(`Add ${sk.label}`, sketchFileMutations(c.vault, mapPath, next));
  if (ok) c.status(`${sk.label} sketched. Assign it to a note in the Features panel when you know what it is.`);
  return ok;
}

/** Change a sketch's label or intended type, or delete it (null). */
export function editSketchMutations(vault: Vault, mapPath: string, id: string, change: Partial<Pick<Sketch, "label" | "type">> | null): Mutation[] {
  const { file } = vault.sketchesFor(mapPath);
  const sketches = change === null ? file.sketches.filter((s) => s.id !== id) : file.sketches.map((s) => (s.id === id ? { ...s, ...change, type: change.type === "" ? undefined : change.type ?? s.type } : s));
  for (const s of sketches) if (s.type === undefined) delete s.type;
  return sketchFileMutations(vault, mapPath, { ...file, sketches });
}

export type AssignTarget = { kind: "new"; name: string; type: string; folder: string } | { kind: "existing"; path: string };

/**
 * Assign a sketch (§8.6): it becomes the shape of a new note (created from scratch, with its own
 * shape file) or is added to an existing note's shape at the edit date; the sketch is removed. One
 * undo step. Returns the mutations and the step's label, or an error.
 */
export function assignMutations(vault: Vault, o: { mapPath: string; id: string; space: string; cursor: import("@worldbuilder/core").Cursor; to: AssignTarget }): { ms: Mutation[]; label: string } | string {
  const { file } = vault.sketchesFor(o.mapPath);
  const sk = file.sketches.find((s) => s.id === o.id);
  if (!sk) return "That sketch is gone.";
  const rest = editSketchMutations(vault, o.mapPath, o.id, null);
  if (o.to.kind === "new") {
    const made = newFeatureMutations(vault, { folder: o.to.folder, name: o.to.name, type: o.to.type, space: o.space, shape: sk.shape });
    if (typeof made === "string") return made;
    return { ms: [...made, ...rest], label: `Assign ${sk.label} to a new ${o.to.type}, ${o.to.name.trim()}` };
  }
  const n: NoteRecord | undefined = vault.get(o.to.path);
  if (!n) return "That note is gone.";
  const cur = vault.shapeAt(n, o.cursor);
  if (vault.shapeOn(n, o.space, o.cursor)?.echo || vault.placeOn(n, o.space, o.cursor)?.echo) return `${n.title} shows through from another map. "Change it here" on its page makes one for this map.`;
  if (cur?.derived) return `${n.title}'s shape is made from its parts (shape: children): assign the sketch to one of them.`;
  let shape = sk.shape;
  if (cur && cur.space === o.space && cur.shape.kind === "area" && shape.kind === "area") shape = { kind: "area", polys: union([cur.shape.polys, shape.polys]) };
  else if (cur && cur.space === o.space && cur.shape.kind === "line" && shape.kind === "line") shape = { kind: "line", lines: [...cur.shape.lines, ...shape.lines] };
  else if (cur && cur.shape.kind !== shape.kind) return `${n.title} is ${cur.shape.kind === "area" ? "an area" : "a line"}, and the sketch is ${shape.kind === "area" ? "an area" : "a line"}.`;
  return { ms: [...shapeMutations(vault, n, o.cursor, shape, o.space), ...rest], label: `Assign ${sk.label} to ${n.title}${cur ? " (added to its shape)" : ""}` };
}

/** The folder for a new note of a type: where its kind of note already lives, else Places. */
export function folderFor(vault: Vault, type: string): string {
  const counts = new Map<string, number>();
  for (const n of vault.notes.values()) if (n.type === type) { const f = folderOf(n.path); counts.set(f, (counts.get(f) ?? 0) + 1); }
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "Places";
}
