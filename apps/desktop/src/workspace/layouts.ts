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
  /** The built-in last chosen from the workspace switch. */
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
