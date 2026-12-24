// Layouts as data (DOCKING.md §5.2, §7.2): the built-in arrangements and the repair of a saved layout.
// Pure TypeScript with no React or dockview runtime, so it is unit tested (layouts.test.ts).
import type { SerializedDockview } from "dockview-react";

type SerializedPopoutGroup = NonNullable<SerializedDockview["popoutGroups"]>[number];

export type Dir = "left" | "right" | "above" | "below" | "within";

/**
 * A panel's id is its kind for the first one ("map", "inspector"), and `kind:instance` for the others
 * ("map:p1k2", "inspector:3"). Saved layouts, Reveal and the menus go by id; the registry by kind.
 */
export const kindOf = (id: string) => { const i = id.indexOf(":"); return i < 0 ? id : id.slice(0, i); };

/**
 * The state a panel set while it was opening, if any. `now` is what dockview's `getParameters` says, and it
 * says {} until something updates it, whatever the panel was `opened` with: empty means nothing was set.
 */
export function setWhileOpening(opened: Record<string, unknown> | undefined, now: Record<string, unknown> | undefined): Record<string, unknown> | null {
  if (!now || !Object.keys(now).length) return null;
  return JSON.stringify(now) === JSON.stringify(opened ?? {}) ? null : now;
}

/** One panel of a built-in layout, placed relative to a panel placed before it. */
export interface Slot {
  /** The panel's id: its kind, or `kind:instance` for a second one (see `kindOf`). */
  kind: string;
  /** The panel's own state, from a saved layout. */
  params?: Record<string, unknown>;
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
// Map features and Locality aren't here: they open when the user starts editing or inspecting
const inspectorGroup = (ref: string): Slot[] => [{ kind: "inspector", ref, dir: "right", width: rightW }];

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
  /** Panels a tool brought in (Map features, Locality), which go when the workspace opens again. Missing in docks saved when every layout had them. */
  tools?: string[];
  /** Before Phase 11c: the built-in last chosen from the top bar's workspace switch (since removed). Now `wb.dock.name:<root>`. */
  workspace?: string;
}

type GridNode = SerializedDockview["grid"]["root"];

/**
 * Turn any saved JSON into a dock dockview can load, or null: panels of unknown kinds are dropped
 * (and listed), empty groups and branches go, floating groups are dropped (they are off), and pop-out
 * groups keep only panels placed nowhere else. Required panels missing afterwards are re-added by the
 * renderer, not here.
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
    if (typeof kind === "string" && known.has(kind) && (p as { id?: unknown }).id === id && kindOf(id) === kind) panels[id] = p;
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
  // pop-out windows (§8): one group, or a grid of groups; a panel can't be in two places
  const placed = new Set<string>();
  const collect = (n: GridNode) => { if (n.type === "leaf") for (const v of (n.data as { views: string[] }).views) placed.add(v); else for (const c of n.data as GridNode[]) collect(c); };
  collect(root);
  const popouts: SerializedPopoutGroup[] = [];
  for (const pg of Array.isArray(d.popoutGroups) ? d.popoutGroups : []) {
    if (!pg || typeof pg !== "object") continue;
    const viewsOf = (n: GridNode): string[] => (n.type === "leaf" ? (n.data as { views: string[] }).views : (n.data as GridNode[]).flatMap(viewsOf));
    const unique = (n: GridNode | null): GridNode | null => {
      if (!n) return null;
      const vs = viewsOf(n);
      if (new Set(vs).size !== vs.length || vs.some((v) => placed.has(v))) return null;
      vs.forEach((v) => placed.add(v));
      return n;
    };
    const box = isBox(pg.position) ? pg.position : null;
    if (pg.data) {
      const leaf = unique(walk({ type: "leaf", data: pg.data, size: 0 } as GridNode));
      if (leaf) popouts.push({ data: leaf.data as SerializedPopoutGroup["data"], url: POPOUT_URL, gridReferenceGroup: pg.gridReferenceGroup, position: box });
    } else if (pg.grid && typeof pg.grid === "object" && pg.grid.root) {
      const r = unique(walk(pg.grid.root as GridNode));
      if (r) popouts.push({ grid: { ...pg.grid, root: r } as SerializedPopoutGroup["grid"], url: POPOUT_URL, gridReferenceGroup: pg.gridReferenceGroup, position: box });
    }
  }
  // a panel listed in no group would make dockview throw
  for (const id of Object.keys(panels)) if (!placed.has(id)) { delete panels[id]; }
  const dock: SerializedDockview = { grid: { ...grid, root: root.type === "branch" ? root : ({ type: "branch", data: [root], size: (root as { size?: number }).size ?? grid.height } as GridNode) }, panels };
  if (typeof d.activeGroup === "string") dock.activeGroup = d.activeGroup;
  if (popouts.length) dock.popoutGroups = popouts;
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
 * What a layout looks like, ignoring sizes, window positions and which tab is in front: which panels
 * share a group, in what order, how the groups are split, and what each pop-out window holds. Two docks with the same key are "the same layout".
 */
export function arrangementKey(dock: SerializedDockview): string {
  const k = (n: GridNode, horizontal: boolean): string => {
    if (n.type === "leaf") return "[" + (n as Leaf).data.views.join(",") + "]";
    const kids = (n as Branch).data;
    if (kids.length === 1) return k(kids[0], !horizontal);
    return "(" + kids.map((c) => k(c, !horizontal)).join(horizontal ? "|" : "/") + ")";
  };
  const grid = k(dock.grid.root, dock.grid.orientation !== "VERTICAL");
  // each pop-out window counts too, in a stable order
  const pops = (dock.popoutGroups ?? []).map((pg) => (pg.data ? "[" + (pg.data as { views: string[] }).views.join(",") + "]" : pg.grid ? k(pg.grid.root as GridNode, pg.grid.orientation !== "VERTICAL") : "")).filter(Boolean).sort();
  return pops.length ? grid + " +" + pops.join(" +") : grid;
}

/** The panels that come and go with a tool: opening one as a tab doesn't change the layout. */
export const TOOL_PANELS: readonly string[] = ["features", "locality"];

/** Are two arrangements (see `arrangementKey`) the same layout, tabs that come with a tool aside? */
export function sameArrangement(a: string, b: string): boolean {
  const bare = (k: string) => k.replace(/\[([^\]]*)\]/g, (_, v: string) => "[" + v.split(",").filter((x) => !TOOL_PANELS.includes(x)).join(",") + "]");
  return a === b || bare(a) === bare(b);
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
  // each panel's own state goes with it (a locked Inspector's note, a table's columns)
  for (const [k, s] of slots) {
    const params = (dock.panels[k] as { params?: unknown } | undefined)?.params;
    if (params && typeof params === "object" && Object.keys(params).length) s.params = params as Record<string, unknown>;
  }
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
    for (const [k, c] of Object.entries(f.closed as Record<string, { tabWith?: unknown }>)) if (known.has(kindOf(k)) && typeof c?.tabWith === "string" && known.has(kindOf(c.tabWith))) closed[k] = { tabWith: c.tabWith };
  const name = typeof f.name === "string" && f.name.trim() ? f.name.trim().slice(0, 60) : "Imported layout";
  return { layout: { version: 1, name, dock: v.dock, closed }, dropped: [...new Set(v.dropped)] };
}

// ---- pop-out windows (§8.2)

/** The blank same-origin page a pop-out window loads; the main window fills it (`public/popout.html`). */
export const POPOUT_URL = "/popout.html";

/** A window's place on the screens, in CSS pixels of the virtual desktop. */
export interface Box { left: number; top: number; width: number; height: number }
const isBox = (b: unknown): b is Box => !!b && typeof b === "object" && ["left", "top", "width", "height"].every((k) => Number.isFinite((b as Record<string, unknown>)[k]));

/**
 * Put a saved pop-out back on a screen that's there now (a layout saved on two screens opening on one):
 * kept where it was if the middle of its title bar is on a screen, shrunk to fit that screen; otherwise
 * centred on the first (primary) screen. With no screens known, it's left as it is.
 */
export function clampBox(b: Box, screens: Box[]): Box {
  if (!screens.length) return b;
  const w = Math.max(320, b.width), h = Math.max(240, b.height);
  const px = b.left + w / 2, py = b.top + 15;
  const on = screens.find((s) => px >= s.left && px < s.left + s.width && py >= s.top && py < s.top + s.height);
  const s = on ?? screens[0];
  const W = Math.min(w, s.width), H = Math.min(h, s.height);
  if (on) return { left: clamp(s.left, b.left, s.left + s.width - W), top: clamp(s.top, b.top, s.top + s.height - H), width: W, height: H };
  return { left: s.left + Math.round((s.width - W) / 2), top: s.top + Math.round((s.height - H) / 2), width: W, height: H };
}

/** Every pop-out of a dock clamped to the screens. */
export function clampPopouts(dock: SerializedDockview, screens: Box[], fit: (b: Box) => Box = (b) => b): SerializedDockview {
  if (!dock.popoutGroups?.length) return dock;
  return { ...dock, popoutGroups: dock.popoutGroups.map((pg) => (pg.position ? { ...pg, position: fit(clampBox(pg.position, screens)) } : pg)) };
}

/** The panels each pop-out of a dock holds, for a layout applied by moves (`dockToBuiltin` covers the grid). */
export function popoutPanels(dock: SerializedDockview): { views: string[]; position: Box | null }[] {
  const views = (n: GridNode): string[] => (n.type === "leaf" ? (n as Leaf).data.views : (n as Branch).data.flatMap(views));
  return (dock.popoutGroups ?? []).map((pg) => ({
    views: pg.data ? (pg.data as { views: string[] }).views : pg.grid ? views(pg.grid.root as GridNode) : [],
    position: pg.position ?? null,
  })).filter((p) => p.views.length);
}
