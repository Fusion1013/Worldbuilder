/**
 * Writing edited shapes (MAP-EDITOR.md §8.2, §8.3, §8.8): every tool saves through `writeShapes`.
 * It asks once, inline, whether an edit of a feature with dated versions changes the version in
 * force or starts a new one from the edit date; writes every changed feature in one undo step; then
 * offers to link new versions to an event, offers region fixes for places the edit moved into
 * another region, and runs the checks on what changed.
 */
import { affectsEnvironment, changedGround, difference, distributionNotes, envSnapshot, inShape, knockOn, union, watchedAttrs, type MultiPoly, type Mutation, type NoteRecord, type Pt, type Shape } from "@worldbuilder/core";
import { newVersionMutations, shapeMutations } from "../shapeedit.ts";
import { shapeIssueId, shapeIssues } from "./checks.ts";
import type { ToolCtx, VersionChoice } from "./tool.ts";

const dayOf = (c: ToolCtx) => (c.editCursor === null ? null : Math.floor(c.editCursor));

/** The choices made at the current edit date (forgotten when it moves). */
function choices(c: ToolCtx): Map<string, VersionChoice> {
  if (c.session.choiceAt !== c.editCursor) { c.session.versionChoice = new Map(); c.session.choiceAt = c.editCursor; }
  return c.session.versionChoice;
}
export const choiceOf = (c: ToolCtx, path: string) => choices(c).get(path);
export function setChoice(c: ToolCtx, paths: string[], v: VersionChoice) { const m = choices(c); for (const p of paths) m.set(p, v); }

/** The dated shape versions of a note: each `shape@` key and its first day. */
export const datedVersions = (c: ToolCtx, n: NoteRecord) => c.vault.time.noteTime(n).changes.get("shape") ?? [];

/**
 * Does an edit of this feature need the choice? Only features with dated versions, and not when the
 * version in force starts on the edit date (there is nothing else it could mean).
 */
export function needsChoice(c: ToolCtx, n: NoteRecord): boolean {
  const day = dayOf(c);
  if (day === null) return false;
  const dated = datedVersions(c, n);
  if (!dated.length || !c.vault.shapeAt(n, c.editCursor)) return false;
  const key = c.vault.shapeKeyAt(n, c.editCursor);
  const cur = dated.find((d) => d.key === key);
  return !(cur && Math.floor(cur.day) === day);
}

/** "the version since 0562" for the choice. */
export function versionText(c: ToolCtx, n: NoteRecord): string {
  const key = c.vault.shapeKeyAt(n, c.editCursor);
  const d = datedVersions(c, n).find((x) => x.key === key);
  return d ? `the version since ${c.vault.calendars.format(d.day, d.precision === "year" || d.precision === "month" ? d.precision : "year")}` : "its undated shape";
}
export const editDateText = (c: ToolCtx) => (c.editCursor === null ? "" : c.vault.calendars.format(Math.floor(c.editCursor)));
/** The edit date as a property-key date ("1039-08-20"). */
export const editDateKey = (c: ToolCtx, n?: NoteRecord) => (c.editCursor === null ? "" : c.vault.calendars.fc(Math.floor(c.editCursor), "day", n ? c.vault.time.noteTime(n).calendar : undefined));

export interface WriteOpts {
  /** More mutations in the same step (other versions, new notes). */
  extra?: Mutation[];
  /** Said after the label when there are extra mutations. */
  extraLabel?: string;
}

/**
 * Write the new shapes of features as one undo step, at the edit date. Returns false if nothing was
 * written (including when the version choice is still to be made: the edit waits for it).
 */
export async function writeShapes(c: ToolCtx, shapes: Map<string, Shape>, label: string, o: WriteOpts = {}): Promise<boolean> {
  // a derived shape (shape: children) has no file: it changes when its parts do (MAP-EDITOR.md §8.3)
  for (const p of shapes.keys()) {
    const n = c.vault.get(p);
    if (n && c.vault.shapeAt(n, c.editCursor)?.derived) { c.status(`${n.title}'s shape is made from its parts (shape: children): edit one of them instead`, "error"); return false; }
  }
  // what shows through on an echo (PLANES.md §4.5) is another map's
  for (const p of shapes.keys()) {
    const n = c.vault.get(p);
    if (n && (c.vault.shapeOn(n, c.space, c.editCursor)?.echo || c.vault.placeOn(n, c.space, c.editCursor)?.echo)) { c.status(`${n.title} shows through from another map. "Change it here" on its page makes one for this map`, "error"); return false; }
  }
  const need = [...shapes.keys()].filter((p) => { const n = c.vault.get(p); return !!n && needsChoice(c, n) && !choiceOf(c, p); });
  if (need.length) {
    c.session.pending = { label, shapes, extra: o.extra ?? [], extraLabel: o.extraLabel, need };
    c.refresh();
    c.status(`Choose which version of ${need.map((p) => c.vault.get(p)!.title).join(" and ")} this edit changes (in the options bar)`);
    return false;
  }
  c.session.pending = null;
  const ms: Mutation[] = [];
  const created: string[] = [];
  const before = new Map<string, Shape | null>();
  for (const [path, shape] of shapes) {
    const n = c.vault.get(path);
    if (!n) continue;
    before.set(path, c.vault.shapeAt(n, c.editCursor)?.shape ?? null);
    if (choiceOf(c, path) === "new" && c.editCursor !== null && c.vault.shapeAt(n, c.editCursor)) {
      const v = newVersionMutations(c.vault, n, c.editCursor, { shape, space: c.space });
      if (typeof v === "string") { c.status(v, "error"); return false; }
      ms.push(...v);
      created.push(path);
    } else ms.push(...shapeMutations(c.vault, n, c.editCursor, shape, c.space));
  }
  ms.push(...(o.extra ?? []));
  // live validation reports what this edit introduced, not what was there before
  const only = new Set(shapes.keys());
  const prior = new Set(shapeIssues(c.vault, c.space, c.editCursor, only).map(shapeIssueId));
  const date = editDateText(c);
  const full = label + (o.extra?.length && o.extraLabel ? ` ${o.extraLabel}` : "") + (created.length ? ` · new version${created.length > 1 ? "s" : ""} from ${date}` : "");
  // knock-on effects (§8.7): ranges and places before and after, when the edit moves zones
  const env = envBefore(c, shapes, before);
  const ok = await c.run(full, ms);
  if (!ok) return false;
  if (env) {
    const t0 = performance.now();
    const k = knockOn(env.snap, envSnapshot(c.vault, c.space, c.editCursor, env.o));
    if (k.ranges.length || k.places.length) c.session.envToast = { k, at: Date.now(), open: false, ms: env.ms + performance.now() - t0 };
    else c.session.envToast = null;
  }
  // once made, the new version is the one in force: further edits change it
  if (created.length) { setChoice(c, created, "change"); c.session.eventOffer = { paths: created, date }; }
  c.session.regionOffer = regionOffer(c, shapes, before, created.length > 0);
  c.session.liveIssues = shapeIssues(c.vault, c.space, c.editCursor, only).filter((i) => !prior.has(shapeIssueId(i)));
  c.refresh();
  return true;
}

/** Apply the choice to a waiting edit, and write it. */
export async function resolvePending(c: ToolCtx, v: VersionChoice): Promise<boolean> {
  const p = c.session.pending;
  if (!p) return false;
  setChoice(c, p.need, v);
  c.session.pending = null;
  return writeShapes(c, p.shapes, p.label, { extra: p.extra, extraLabel: p.extraLabel });
}

const areaOf = (s: Shape | null | undefined): MultiPoly => (s && s.kind === "area" ? s.polys : []);

/**
 * Region property sync (§8.3): places that the edit of a region's border moved into another region.
 * Worldbuilder never changes `region` silently: this is an offer.
 */
function regionOffer(c: ToolCtx, shapes: Map<string, Shape>, before: Map<string, Shape | null>, dated: boolean): ToolCtx["session"]["regionOffer"] {
  const moved: MultiPoly[] = [];
  for (const [p, s] of shapes) {
    const n = c.vault.get(p);
    if (!n || !c.vault.schemas.isA(n.type, "region")) continue;
    const a = areaOf(before.get(p)), b = areaOf(s);
    moved.push(difference(a, b), difference(b, a));
  }
  const area = union(moved.filter((m) => m.length));
  if (!area.length) return null;
  const shape: Shape = { kind: "area", polys: area };
  const where = new Map(c.vault.placedAt(c.space, c.editCursor).map(({ n, place }) => [n.path, [place.x, place.y] as Pt]));
  const items = c.vault.regionChecks(c.editCursor)
    .filter((i) => i.inside && where.has(i.note.path) && inShape(where.get(i.note.path)!, shape))
    .map((i) => ({ path: i.note.path, key: dated ? `region@${editDateKey(c, i.note)}` : i.key, region: i.inside! }));
  return items.length ? { items } : null;
}

/** The environment snapshot before an edit, if it moves zones and something has a range. */
function envBefore(c: ToolCtx, shapes: Map<string, Shape>, before: Map<string, Shape | null>) {
  const paths = [...shapes.keys()];
  if (!distributionNotes(c.vault).length || !affectsEnvironment(c.vault, paths, c.editCursor)) return null;
  const t0 = performance.now();
  const ground = changedGround(paths.map((p) => ({ before: areaOf(before.get(p)), after: areaOf(shapes.get(p)) })));
  if (!ground.length) return null;
  const o = { area: ground, attrs: watchedAttrs(c.vault, paths), edited: paths };
  try { return { o, snap: envSnapshot(c.vault, c.space, c.editCursor, o), ms: performance.now() - t0 }; } catch { return null; }
}
