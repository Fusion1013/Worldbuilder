// Layouts as data (DOCKING.md §5.2, §7.2): the built-in arrangements and the repair of a saved layout.
// Pure TypeScript with no React or dockview runtime, so it is unit tested (layouts.test.ts).
import type { SerializedDockview } from "dockview-react";

export type Dir = "left" | "right" | "above" | "below" | "within";

/** One panel of a built-in layout, placed relative to a panel placed before it. */
export interface Slot {
  kind: string;
  ref?: string;
  dir?: Dir;
  /** Width in px from the dock's width (columns), or a share of the height (rows). */
  width?: (dockWidth: number) => number;
  height?: number;
}

export interface Builtin {
  id: string;
  title: string;
  /** In order; the first is the anchor, every other one names a `ref` placed before it. */
  slots: Slot[];
  /** Tabs to bring to the front, last one focused. */
  active: string[];
}

const clamp = (lo: number, v: number, hi: number) => Math.max(lo, Math.min(hi, v));
// today's columns: clamp(180px, 18vw, 260px) | 1fr | clamp(300px, 32vw, 460px)
const explorerW = (w: number) => clamp(180, w * 0.18, 260);
const rightW = (w: number) => clamp(300, w * 0.32, 460);

const explorer: Slot = { kind: "explorer", width: explorerW };
const inspectorGroup = (ref: string): Slot[] => [
  { kind: "inspector", ref, dir: "right", width: rightW },
  { kind: "features", ref: "inspector", dir: "within" },
  { kind: "locality", ref: "inspector", dir: "within" },
];

export const BUILTINS: Builtin[] = [
  { id: "map", title: "Map", slots: [explorer, { kind: "map", ref: "explorer", dir: "right" }, ...inspectorGroup("map")], active: ["inspector", "map"] },
  { id: "both", title: "Map + Timeline", slots: [explorer, { kind: "map", ref: "explorer", dir: "right" }, ...inspectorGroup("map"), { kind: "timeline", ref: "map", dir: "below", height: 0.4 }], active: ["inspector", "map"] },
  { id: "timeline", title: "Timeline", slots: [explorer, { kind: "timeline", ref: "explorer", dir: "right" }, ...inspectorGroup("timeline")], active: ["inspector", "timeline"] },
  { id: "write", title: "Write", slots: [explorer, { kind: "text", ref: "explorer", dir: "right" }, { kind: "outline", ref: "text", dir: "right", width: rightW }], active: ["outline", "text"] },
  { id: "calc", title: "Calculators", slots: [explorer, { kind: "calculators", ref: "explorer", dir: "right" }, ...inspectorGroup("calculators")], active: ["inspector", "calculators"] },
];
export const DEFAULT_LAYOUT = BUILTINS[0];
export const builtin = (id: string) => BUILTINS.find((b) => b.id === id);

/** The built-in that matches the View switch's last choice before docking (`wb.view:<root>`), so nobody's workspace jumps. */
export function fromOldView(view: string | null | undefined): { layout: Builtin; reveal?: string } {
  switch (view) {
    case "timeline": return { layout: builtin("timeline")! };
    case "split": return { layout: builtin("both")! };
    case "text": return { layout: builtin("write")! };
    case "calc": return { layout: builtin("calc")! };
    case "table": return { layout: DEFAULT_LAYOUT, reveal: "table" };
    case "graph": return { layout: DEFAULT_LAYOUT, reveal: "graph" };
    default: return { layout: DEFAULT_LAYOUT };
  }
}

/** Where a closed panel was, so Reveal reopens it there. */
export type ClosedPlaces = Record<string, { tabWith: string }>;

/** What is saved per vault under `wb.dock:<root>`. */
export interface SavedDock {
  version: 1;
  dock: SerializedDockview;
  closed: ClosedPlaces;
  /** Before Phase 11c: the built-in last chosen from the workspace switch. Now `wb.dock.name:<root>`. */
  workspace?: string;
}

type GridNode = SerializedDockview["grid"]["root"];

/**
 * Turn any saved JSON into a dock dockview can load, or null: panels of unknown kinds are dropped
 * (and listed), empty groups and branches go, floating and pop-out groups are dropped until
 * Phase 11d. Required panels missing afterwards are re-added by the renderer, not here.
 */
export function validateDock(raw: unknown, known: ReadonlySet<string>): { dock: SerializedDockview | null; dropped: string[] } {
  const dropped: string[] = [];
  if (!raw || typeof raw !== "object") return { dock: null, dropped };
  const d = raw as Partial<SerializedDockview>;
  const grid = d.grid;
  if (!grid || typeof grid !== "object" || !grid.root || typeof d.panels !== "object" || !d.panels) return { dock: null, dropped };
  const panels: SerializedDockview["panels"] = {};
  for (const [id, p] of Object.entries(d.panels)) {
    const kind = (p as { contentComponent?: unknown })?.contentComponent;
    if (typeof kind === "string" && known.has(kind) && (p as { id?: unknown }).id === id) panels[id] = p;
    else dropped.push(typeof kind === "string" ? kind : id);
  }
  const walk = (n: GridNode): GridNode | null => {
    if (!n || typeof n !== "object") return null;
    if (n.type === "leaf") {
      const data = n.data as { views?: unknown; activeView?: unknown; id?: unknown };
      const views = Array.isArray(data.views) ? data.views.filter((v): v is string => typeof v === "string" && !!panels[v]) : [];
      if (!views.length) return null;
      const activeView = typeof data.activeView === "string" && views.includes(data.activeView) ? data.activeView : views[0];
      return { ...n, data: { ...(n.data as object), views, activeView } } as GridNode;
    }
    if (n.type === "branch" && Array.isArray(n.data)) {
      const kids = (n.data as GridNode[]).map(walk).filter((x): x is GridNode => !!x);
      return kids.length ? ({ ...n, data: kids } as GridNode) : null;
    }
    return null;
  };
  const root = walk(grid.root);
  if (!root) return { dock: null, dropped };
  // a panel listed in no group would make dockview throw
  const placed = new Set<string>();
  const collect = (n: GridNode) => { if (n.type === "leaf") for (const v of (n.data as { views: string[] }).views) placed.add(v); else for (const c of n.data as GridNode[]) collect(c); };
  collect(root);
  for (const id of Object.keys(panels)) if (!placed.has(id)) { delete panels[id]; }
  const dock: SerializedDockview = { grid: { ...grid, root: root.type === "branch" ? root : ({ type: "branch", data: [root], size: (root as { size?: number }).size ?? grid.height } as GridNode) }, panels };
  if (typeof d.activeGroup === "string") dock.activeGroup = d.activeGroup;
  return { dock, dropped };
}

/** The panel kinds a saved dock holds. */
export function kindsIn(dock: SerializedDockview): string[] {
  return Object.values(dock.panels).map((p) => (p as { contentComponent?: string }).contentComponent ?? "");
}

// ---- named layouts (§7.1, §7.3)

/** A layout saved by the user, under `wb.layouts` (one map of name → layout, shared by every vault). */
export interface NamedLayout {
  version: 1;
  name: string;
  dock: SerializedDockview;
  closed: ClosedPlaces;
  saved?: string;
}
export type LayoutLibrary = Record<string, NamedLayout>;

/** The layout last chosen in a vault (`wb.dock.name:<root>`), and its arrangement then, for the asterisk. */
export interface Chosen {
  kind: "builtin" | "user";
  id: string;
  key: string;
}

/** The name a layout shows: a built-in's title, or the user's name. */
export const chosenName = (c: Chosen | null) => (c ? (c.kind === "builtin" ? builtin(c.id)?.title ?? c.id : c.id) : "Custom");

/** Names the user may not take: the built-ins' titles and ids, and "Default". */
export function nameProblem(raw: string, lib: LayoutLibrary): { name: string; error?: string; exists?: boolean } {
  const name = raw.trim().replace(/\s+/g, " ");
  if (!name) return { name, error: "A layout needs a name." };
  if (name.length > 60) return { name, error: "Keep the name under 60 characters." };
  const low = name.toLowerCase();
  if (low === "default" || BUILTINS.some((b) => b.title.toLowerCase() === low || b.id === low)) return { name, error: `"${name}" is a built-in layout; pick another name.` };
  const same = Object.keys(lib).find((k) => k.toLowerCase() === low);
  return same ? { name: same, exists: true } : { name };
}

/** The user's layouts, alphabetically. */
export const sortedLayouts = (lib: LayoutLibrary) => Object.keys(lib).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));

type Branch = { type: "branch"; data: GridNode[]; size: number };
type Leaf = { type: "leaf"; data: { id: string; views: string[]; activeView?: string }; size: number };

/**
 * What a layout looks like, ignoring sizes and which tab is in front: which panels share a group, in
 * what order, and how the groups are split. Two docks with the same key are "the same layout".
 */
export function arrangementKey(dock: SerializedDockview): string {
  const k = (n: GridNode, horizontal: boolean): string => {
    if (n.type === "leaf") return "[" + (n as Leaf).data.views.join(",") + "]";
    const kids = (n as Branch).data;
    if (kids.length === 1) return k(kids[0], !horizontal);
    return "(" + kids.map((c) => k(c, !horizontal)).join(horizontal ? "|" : "/") + ")";
  };
  return k(dock.grid.root, dock.grid.orientation !== "VERTICAL");
}

/**
 * A saved dock as placement steps for `applyBuiltin`, which moves panels that are open instead of
 * recreating them, so the map isn't remounted. Each branch's children are split out first, then each
 * child is split in turn. Sizes become px scaled to the dock's width (columns) or a share of its
 * height (rows); the last child of a branch takes what's left.
 */
export function dockToBuiltin(dock: SerializedDockview, id: string, title: string): Builtin {
  const W = dock.grid.width || 1, H = dock.grid.height || 1;
  const order: string[] = [];
  const slots = new Map<string, Slot>();
  const first = (n: GridNode): string => (n.type === "leaf" ? (n as Leaf).data.views[0] : first((n as Branch).data[0]));
  const put = (s: Slot) => { const old = slots.get(s.kind); if (old) Object.assign(old, { ...s, ref: old.ref ?? s.ref, dir: old.dir ?? s.dir }); else { slots.set(s.kind, s); order.push(s.kind); } };
  const size = (kind: string, horizontal: boolean, px: number) => {
    const s = slots.get(kind)!;
    if (horizontal) s.width = (w) => (px * w) / W; else s.height = px / H;
  };
  const active: string[] = [];
  let focused: string | undefined;
  const walk = (n: GridNode, horizontal: boolean) => {
    if (n.type === "leaf") {
      const { views, activeView, id: gid } = (n as Leaf).data;
      for (const v of views.slice(1)) put({ kind: v, ref: views[0], dir: "within" });
      const a = activeView && views.includes(activeView) ? activeView : views[0];
      if (views.length > 1) active.push(a);
      if (gid === dock.activeGroup) focused = a;
      return;
    }
    const kids = (n as Branch).data;
    const reps = kids.map(first);
    for (let i = 1; i < kids.length; i++) put({ kind: reps[i], ref: reps[i - 1], dir: horizontal ? "right" : "below" });
    for (let i = 0; i < kids.length - 1; i++) { const px = kids[i].size; if (typeof px === "number") size(reps[i], horizontal, px); }
    kids.forEach((c) => walk(c, !horizontal));
  };
  put({ kind: first(dock.grid.root) });
  walk(dock.grid.root, dock.grid.orientation !== "VERTICAL");
  if (focused) active.push(focused);
  return { id, title, slots: order.map((k) => slots.get(k)!), active };
}

/** A layout as a `.wblayout.json` file. */
export const LAYOUT_FORMAT = "worldbuilder-layout";
export function layoutFile(l: NamedLayout): string {
  return JSON.stringify({ format: LAYOUT_FORMAT, version: 1, name: l.name, dock: l.dock, closed: l.closed }, null, 2);
}

/** Read a `.wblayout.json` file: panels this version doesn't know are left out and listed. */
export function parseLayoutFile(text: string, known: ReadonlySet<string>): { layout?: NamedLayout; dropped: string[]; error?: string } {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return { dropped: [], error: "That file isn't JSON." }; }
  const f = raw as { format?: unknown; version?: unknown; name?: unknown; dock?: unknown; closed?: unknown };
  if (!f || typeof f !== "object" || f.format !== LAYOUT_FORMAT) return { dropped: [], error: "That file isn't a Worldbuilder layout." };
  if (typeof f.version !== "number" || f.version > 1) return { dropped: [], error: "That layout was saved by a newer version of Worldbuilder." };
  const v = validateDock(f.dock, known);
  if (!v.dock) return { dropped: v.dropped, error: "That layout has no panels this version can show." };
  const closed: ClosedPlaces = {};
  if (f.closed && typeof f.closed === "object")
    for (const [k, c] of Object.entries(f.closed as Record<string, { tabWith?: unknown }>)) if (known.has(k) && typeof c?.tabWith === "string" && known.has(c.tabWith)) closed[k] = { tabWith: c.tabWith };
  const name = typeof f.name === "string" && f.name.trim() ? f.name.trim().slice(0, 60) : "Imported layout";
  return { layout: { version: 1, name, dock: v.dock, closed }, dropped: [...new Set(v.dropped)] };
}
