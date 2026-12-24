/**
 * Shape checks for the Checks dialog and live validation (MAP-EDITOR.md §8.8): core's `validate`
 * over the features of one space at a date, with results cached per feature and per pair so that
 * after an edit only what changed is checked again. Fixes become mutations here.
 */
import {
  difference, simplifyArea, union, validate, writeShapeFile,
  type CheckFeature, type CheckInput, type Cursor, type MultiPoly, type Mutation, type NoteRecord, type NoteShape, type Shape, type ShapeIssue, type Vault,
} from "@worldbuilder/core";
import { shapeMutations } from "../shapeedit.ts";

const linkTargets = (v: unknown): string[] => (Array.isArray(v) ? v : v === undefined || v === null || v === "" ? [] : [v]).map((x) => String(x).replace(/^\s*\[\[([^\]|#]+).*$/, "$1").trim()).filter(Boolean);

/** The note a region is part of (its first `part-of`). */
export function parentPath(vault: Vault, n: NoteRecord): string | null {
  for (const t of linkTargets(n.data["part-of"])) { const p = vault.resolve(t); if (p && vault.get(p)) return p; }
  return null;
}
/** The notes an overlap with is intended (`disputed-with`). */
export const disputedWith = (vault: Vault, n: NoteRecord): string[] => linkTargets(n.data["disputed-with"]).map((t) => vault.resolve(t)).filter((p): p is string => !!p);

const isLine = (vault: Vault, type: string) => vault.schemas.isA(type, "river") || vault.schemas.isA(type, "route");
const SETTLEMENTS = ["city", "town", "village"];

/** The space's extent, or the box of its shapes. */
export function extentOf(vault: Vault, space: string, shapes: { s: NoteShape }[]): [number, number, number, number] {
  const b = vault.spaceBounds(space);
  if (b) return [b[0][0], b[0][1], b[1][0], b[1][1]];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const { s } of shapes) for (const r of s.shape.kind === "area" ? s.shape.polys.flat() : s.shape.lines) for (const [x, y] of r) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return Number.isFinite(x0) ? [x0, y0, x1, y1] : [0, 0, 1, 1];
}

/** Tolerances from the size of the space: the same checks work on a world and on a floor plan. */
export function tolerances(ext: [number, number, number, number]): CheckInput["tol"] {
  const diag = Math.hypot(ext[2] - ext[0], ext[3] - ext[1]) || 1;
  return { sliver: diag * 1e-3, minArea: (diag * 1e-3) ** 2, dense: diag * 1e-6, gap: diag * 5e-3 };
}

/** The check input for a space at a date. */
export function checkInput(vault: Vault, space: string, cursor: Cursor): CheckInput & { byId: Map<string, { n: NoteRecord; s: NoteShape }> } {
  // what shows through on an echo is checked on its own map; its land still counts here
  const all = vault.shapesIn(space, cursor), items = all.filter((x) => !x.s.echo);
  const byId = new Map(items.map((x) => [x.n.path, x]));
  const land = union(all.filter(({ n, s }) => s.shape.kind === "area" && vault.schemas.isA(n.type, "landmass")).map(({ s }) => (s.shape as { polys: MultiPoly }).polys));
  const features: CheckFeature[] = items.map(({ n, s }) => {
    const r = vault.schemas.editRule(n.type);
    const group = r.exclusive ? `${r.layer}${r.exclusive === "siblings" ? "|" + (parentPath(vault, n) ?? "") : ""}` : undefined;
    return { id: n.path, title: n.title, shape: s.shape, group, disputed: disputedWith(vault, n), line: isLine(vault, n.type) };
  });
  const places = vault.placedAt(space, cursor).filter((x) => !x.place.echo).map(({ n, place }) => ({
    id: n.path, title: n.title, at: [place.x, place.y] as [number, number],
    settlement: SETTLEMENTS.some((t) => vault.schemas.isA(n.type, t)), port: (n.tags ?? []).includes("port"),
  }));
  const ext = extentOf(vault, space, items);
  return { features, places, land: land.length ? land : undefined, units: vault.spaceDef(space).units, bounds: vault.spaceBounds(space) ? ext : undefined, tol: tolerances(ext), byId };
}

// ---- cache: results per feature and per pair, keyed by the shape files' contents

const cache = new Map<string, ShapeIssue[]>();
function sig(vault: Vault, x: { n: NoteRecord; s: NoteShape } | undefined, f: CheckFeature): string {
  const text = x ? vault.fileText(x.s.path) ?? "" : "";
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return `${f.id}#${x?.s.path}#${text.length}#${h >>> 0}#${f.group}#${(f.disputed ?? []).join(",")}`;
}

/**
 * Every shape issue on a space at a date. Pairs are compared only when their boxes are close, and a
 * pair or feature whose files haven't changed reuses its last result.
 */
export function shapeIssues(vault: Vault, space: string, cursor: Cursor, only?: Set<string>): ShapeIssue[] {
  const inp = checkInput(vault, space, cursor);
  const fs = inp.features;
  const sigs = new Map(fs.map((f) => [f.id, sig(vault, inp.byId.get(f.id), f)]));
  const ctx = `${space}|${inp.land ? sig(vault, undefined, { id: "land", title: "", shape: { kind: "area", polys: inp.land } }) + inp.land.length : ""}|${JSON.stringify(inp.tol)}|${inp.units ?? ""}`;
  const out: ShapeIssue[] = [];
  const memo = (key: string, f: () => ShapeIssue[]) => { let r = cache.get(key); if (!r) { r = f(); cache.set(key, r); } return r; };
  for (const f of fs) {
    if (only && !only.has(f.id)) continue;
    out.push(...memo(`s|${ctx}|${sigs.get(f.id)}${f.line ? fs.filter((g) => g.line).map((g) => sigs.get(g.id)).join("|") : ""}`, () => validate({ ...inp, features: f.line ? fs.filter((g) => g.line) : [f], only: new Set([f.id]), what: { singles: true, pairs: false, places: false } })));
  }
  for (let a = 0; a < fs.length; a++) for (let b = a + 1; b < fs.length; b++) {
    const A = fs[a], B = fs[b];
    if (!A.group || A.group !== B.group) continue;
    if (only && !only.has(A.id) && !only.has(B.id)) continue;
    out.push(...memo(`p|${ctx}|${sigs.get(A.id)}|${sigs.get(B.id)}`, () => validate({ ...inp, features: [A, B], what: { pairs: true, singles: false, places: false } })));
  }
  if (!only) out.push(...validate({ ...inp, what: { places: true, pairs: false, singles: false } }));
  if (cache.size > 5000) cache.clear();
  return out;
}

/** A stable id for an issue (dismissing, keys in lists). */
export const shapeIssueId = (i: ShapeIssue) => `${i.kind}|${i.ids.join("|")}|${i.text}`;

/** The fixes an issue offers, as labelled actions. */
export function issueFixes(vault: Vault, space: string, cursor: Cursor, i: ShapeIssue): { label: string; title: string; ms: Mutation[] | string; step: string }[] {
  const title = (p: string) => vault.get(p)?.title ?? p;
  const shapeOf = (p: string) => { const n = vault.get(p); const s = n ? vault.shapeAt(n, cursor) : undefined; return n && s ? { n, s } : null; };
  const write = (p: string, shape: Shape): Mutation[] | string => { const x = shapeOf(p); return x ? shapeMutations(vault, x.n, cursor, shape, space) : `${title(p)} has no shape here`; };
  const polysOf = (p: string) => { const x = shapeOf(p); return x && x.s.shape.kind === "area" ? x.s.shape.polys : null; };
  const out: { label: string; title: string; ms: Mutation[] | string; step: string }[] = [];
  const [a, b] = i.ids;
  if (i.kind === "overlap" && i.area) {
    // give the overlap to one side: the other loses it
    for (const [keep, lose] of [[a, b], [b, a]]) {
      const lp = polysOf(lose);
      out.push({ label: `Give to ${title(keep)}`, title: `${title(lose)} loses the overlap`, step: `Give the overlap of ${title(a)} and ${title(b)} to ${title(keep)}`, ms: lp ? write(lose, { kind: "area", polys: difference(lp, i.area) }) : "no shape" });
    }
    const n = vault.get(a);
    const cur = n ? linkTargets(n.data["disputed-with"]) : [];
    out.push({ label: "Mark as disputed", title: `Add ${title(b)} to ${title(a)}'s disputed-with: the overlap is intended`, step: `Mark ${title(a)} and ${title(b)} as disputed`,
      ms: [{ kind: "setProperty", path: a, key: "disputed-with", value: [...cur.map((t) => `[[${t}]]`), `[[${title(b)}]]`] }] });
  }
  if (i.kind === "sliver" && i.area) {
    for (const to of [a, b]) {
      const tp = polysOf(to);
      out.push({ label: `Give to ${title(to)}`, title: `${title(to)} fills the gap`, step: `Close the gap between ${title(a)} and ${title(b)}`, ms: tp ? write(to, { kind: "area", polys: union([tp, i.area]) }) : "no shape" });
    }
  }
  if ((i.kind === "self-intersection" || i.kind === "tiny" || i.kind === "outside") && i.fixed) {
    const label = i.kind === "self-intersection" ? "Clean up" : i.kind === "tiny" ? "Remove them" : "Clip to the map";
    out.push({ label, title: label, step: `${label}: ${title(a)}`, ms: write(a, i.fixed) });
  }
  if (i.kind === "dense") {
    const p = polysOf(a);
    const inp = checkInput(vault, space, cursor);
    out.push({ label: "Simplify", title: "Remove points that don't change the outline", step: `Simplify ${title(a)}`, ms: p ? write(a, { kind: "area", polys: simplifyArea(p, inp.tol.dense * 4) }) : "no shape" });
  }
  if (i.kind === "line-end" && i.end) {
    const x = shapeOf(a);
    if (x && x.s.shape.kind === "line") {
      const lines = x.s.shape.lines.map((l) => {
        const k = i.end!.which === "start" ? 0 : l.length - 1;
        const p = i.end!.which === "start" ? l[0] : l.at(-1)!;
        return p[0] === i.at[0] && p[1] === i.at[1] ? l.map((q, j) => (j === k ? i.end!.to : q)) : l;
      });
      out.push({ label: "Snap the end", title: "Move the end onto it", step: `Snap the ${i.end.which} of ${title(a)}`, ms: write(a, { kind: "line", lines }) });
    }
  }
  return out;
}

/** Text for writing a shape file in place (the other versions of a feature). */
export const rewrite = (vault: Vault, s: NoteShape, shape: Shape): Mutation => ({ kind: "setText", path: s.path, text: writeShapeFile({ ...s.file, shape }), baseText: vault.fileText(s.path) });
