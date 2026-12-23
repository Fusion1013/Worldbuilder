// Docking operations over dockview's API: applying a built-in, Reveal, closing with a remembered place.
// A panel's id is its kind for the first one and `kind:instance` for the others (`kindOf`).
import type { DockviewApi, DockviewGroupPanel, IDockviewPanel } from "dockview-react";
import { clampBox, POPOUT_URL, type Box, type Builtin, type ClosedPlaces, type Dir } from "./layouts.ts";
import { getScreens, moveWindow, openableBox } from "./popoutWindows.ts";
import { kindOf, PANELS, type Placement } from "./panels.ts";
import type { PaneLayout, PanesState } from "../MapPanes.tsx";

const titleOf = (id: string) => PANELS[kindOf(id)]?.title ?? id;
const kindDef = (id: string) => PANELS[kindOf(id)];

function addAt(api: DockviewApi, id: string, ref: string | undefined, dir: Dir | undefined, inactive = false, params?: Record<string, unknown>): IDockviewPanel {
  const position = ref && api.getPanel(ref) ? { referencePanel: ref, direction: dir ?? "within" } : dir && dir !== "within" ? { direction: dir } : undefined;
  return api.addPanel({ id, component: kindOf(id), title: titleOf(id), position: position as any, inactive, params });
}

/** A fresh id for another panel of a kind: `inspector:2`, `table:3`… */
export function nextId(api: DockviewApi, kind: string): string {
  for (let i = 2; ; i++) if (!api.getPanel(`${kind}:${i}`)) return `${kind}:${i}`;
}

/**
 * Open another panel of a multi kind (§4.1), as a tab beside `near` (or where its kind opens), with its
 * own state. Returns the new panel.
 */
export function newInstance(api: DockviewApi, kind: string, closed: ClosedPlaces, opts: { near?: IDockviewPanel; params?: Record<string, unknown>; id?: string; dir?: Dir } = {}): IDockviewPanel {
  if (api.hasMaximizedGroup()) api.exitMaximizedGroup();
  const id = opts.id ?? nextId(api, kind);
  const at = opts.near ? { ref: opts.near.id, dir: opts.dir ?? "within" as Dir } : placeFor(api, id, closed);
  const p = addAt(api, id, at.ref, at.dir, false, opts.params);
  if (at.dir && at.dir !== "within" && p.group.panels.length === 1) {
    const min = kindDef(id)?.minWidth;
    if (min && (at.dir === "left" || at.dir === "right")) p.group.api.setSize({ width: Math.max(min, Math.round(api.width * 0.25)) });
  }
  return p;
}

/** The open panels of a kind, the first one first. */
export const panelsOf = (api: DockviewApi, kind: string) => api.panels.filter((p) => kindOf(p.id) === kind).sort((a, b) => (a.id === kind ? -1 : b.id === kind ? 1 : 0));

/**
 * Arrange the dock as a built-in, keeping every panel that is already open mounted: the wanted ones
 * are first gathered as tabs of one group, then split out in order, which only moves their DOM.
 */
export function applyBuiltin(api: DockviewApi, b: Builtin, onClose: (p: IDockviewPanel) => void) {
  if (api.hasMaximizedGroup()) api.exitMaximizedGroup();
  const want = new Set(b.slots.map((s) => s.kind));
  for (const p of [...api.panels]) if (!want.has(p.id)) { onClose(p); p.api.close(); }
  const anchor = b.slots[0];
  let a = api.getPanel(anchor.kind) ?? addAt(api, anchor.kind, undefined, "left", false, anchor.params);
  // gather: every wanted panel that exists becomes a tab of the anchor's group
  for (const s of b.slots.slice(1)) {
    const p = api.getPanel(s.kind);
    if (p && p.group !== a.group) p.api.moveTo({ group: a.group, position: "center" });
  }
  a = api.getPanel(anchor.kind)!;
  // split out, each relative to its reference
  for (const s of b.slots.slice(1)) {
    const ref = api.getPanel(s.ref!)!;
    const p = api.getPanel(s.kind);
    if (!p) { addAt(api, s.kind, s.ref, s.dir, true, s.params); continue; }
    if (s.params) p.api.updateParameters(s.params);
    if (s.dir === "within") { if (p.group !== ref.group) p.api.moveTo({ group: ref.group, position: "center" }); }
    else p.api.moveTo({ group: ref.group, position: dirToPos(s.dir!) });
  }
  // sizes: columns in px, rows as a share of the dock's height
  for (const s of b.slots) {
    const p = api.getPanel(s.kind);
    if (!p) continue;
    if (s.width) p.group.api.setSize({ width: Math.round(s.width(api.width)) });
    if (s.height) p.group.api.setSize({ height: Math.round(api.height * s.height) });
  }
  for (const k of b.active) api.getPanel(k)?.api.setActive();
}

const dirToPos = (d: Dir) => (d === "above" ? "top" : d === "below" ? "bottom" : d === "within" ? "center" : d);

/** A panel open in the main window's grid, not in a pop-out. */
const inGrid = (api: DockviewApi, id: string) => { const p = api.getPanel(id); return !!p && p.group.api.location.type === "grid"; };

/** Where a panel goes in the main window: where it was closed, else its kind's default place. Never next to itself. */
function placeFor(api: DockviewApi, self: string, closed: ClosedPlaces): { ref?: string; dir?: Dir } {
  const kind = kindOf(self);
  const here = (id: string) => id !== self && inGrid(api, id);
  const last = closed[self];
  if (last && here(last.tabWith)) return { ref: last.tabWith, dir: "within" };
  const tryTabs = (...ids: string[]) => { const id = ids.find(here); return id ? { ref: id, dir: "within" as Dir } : null; };
  const pl: Placement = kindDef(kind)?.defaultPlacement ?? { side: "center" };
  if ("tabWith" in pl) {
    const t = pl.tabWith === "inspector" ? tryTabs("inspector", "outline", "features", "locality") : tryTabs(pl.tabWith, "text", "timeline", "calculators", "table", "graph", "workbench", "almanac", "languages", "language");
    if (t) return t;
    return pl.tabWith === "inspector" ? { dir: "right" } : centerPlace(api, here);
  }
  switch (pl.side) {
    case "left": return { dir: "left" };
    case "right": return tryTabs("inspector", "outline") ?? { dir: "right" };
    case "bottom": return here("map") ? { ref: "map", dir: "below" } : { dir: "below" };
    case "center": return centerPlace(api, here);
  }
}
function centerPlace(api: DockviewApi, here: (id: string) => boolean): { ref?: string; dir?: Dir } {
  const c = ["map", "text", "timeline", "calculators", "table", "graph", "workbench", "almanac", "languages", "language"].find(here);
  if (c) return { ref: c, dir: "within" };
  if (here("explorer")) return { ref: "explorer", dir: "right" };
  return { dir: "right" };
}

/** Reveal (DOCKING.md §5.4): bring a panel's tab to the front, opening it where it was if it's closed. */
export function reveal(api: DockviewApi, kind: string, closed: ClosedPlaces, opts: { focus?: boolean } = {}): IDockviewPanel | undefined {
  if (!kindDef(kind)) return undefined;
  const p = api.getPanel(kind);
  if (p) {
    if (api.hasMaximizedGroup() && !p.api.isMaximized()) api.exitMaximizedGroup();
    if (!p.api.isVisible || opts.focus) p.api.setActive();
    // in a pop-out: bring its window forward
    if (opts.focus && p.group.api.location.type === "popout") p.group.element.ownerDocument.defaultView?.focus();
    return p;
  }
  if (api.hasMaximizedGroup()) api.exitMaximizedGroup();
  const at = placeFor(api, kind, closed);
  const n = addAt(api, kind, at.ref, at.dir);
  const min = kindDef(kind)!.minWidth;
  if (min && at.dir && at.dir !== "within") n.group.api.setSize({ width: Math.max(min, Math.round(api.width * 0.25)) });
  return n;
}

/** Remember where a panel was before it closes, so Reveal can put it back. */
export function rememberPlace(p: IDockviewPanel, closed: ClosedPlaces) {
  const other = p.group.panels.find((x) => x.id !== p.id);
  if (other) closed[p.id] = { tabWith: other.id };
  else delete closed[p.id];
}

/** Move a panel into a new group on an edge of the whole dock. */
export function moveToEdge(api: DockviewApi, p: IDockviewPanel, side: "left" | "right" | "above" | "below") {
  if (api.hasMaximizedGroup()) api.exitMaximizedGroup();
  const g = api.addGroup({ direction: side });
  p.api.moveTo({ group: g, position: "center" });
}

/** Each group can't shrink below the largest minimum width of its panels (§6.2). */
export function applyConstraints(api: DockviewApi) {
  for (const g of api.groups) {
    const min = Math.max(0, ...g.panels.map((p) => kindDef(p.id)?.minWidth ?? 0));
    if (min) g.api.setConstraints({ minimumWidth: min });
  }
}

/** The panels a workspace can't do without: the Explorer, and an Inspector unless an Outline stands in. */
export function ensureRequired(api: DockviewApi, closed: ClosedPlaces) {
  if (!api.getPanel("explorer")) reveal(api, "explorer", closed);
  if (!panelsOf(api, "inspector").length && !api.getPanel("outline")) reveal(api, "inspector", closed);
}

// ---- pop-out windows (§8)

/**
 * Open a panel, or a whole group, in a window of its own; resolves false if the window couldn't open.
 * `at` is a box on the screen, or a point (where a dragged tab was let go) for the window's top centre.
 */
export async function popOut(api: DockviewApi, item: IDockviewPanel | DockviewGroupPanel, at?: Box | { x: number; y: number }): Promise<boolean> {
  if (api.hasMaximizedGroup()) api.exitMaximizedGroup();
  let position = at && "width" in at ? at : undefined;
  const point = at && "x" in at ? at : undefined;
  if (!position) {
    // as big as it was, but big enough to work in: over where it was, or under the pointer
    const el = "panels" in item ? item.element : item.group.element;
    const r = el.getBoundingClientRect(), w = el.ownerDocument.defaultView ?? window;
    const width = Math.max(640, Math.round(r.width)), height = Math.max(480, Math.round(r.height));
    position = point
      ? { left: Math.round(point.x - width / 2), top: Math.round(point.y - 12), width, height }
      : { left: Math.round(w.screenX + r.left + Math.min(0, r.width - width) / 2), top: Math.round(w.screenY + r.top), width, height };
  }
  // on a screen that's there, and at a place the webview can open a window at (see openableBox)
  const want = clampBox(position, await getScreens());
  const open = openableBox(want);
  const first = "panels" in item ? item.panels[0] : item;
  const ok = await api.addPopoutGroup(item, { popoutUrl: POPOUT_URL, position: open });
  const w = first?.group.element.ownerDocument.defaultView;
  if (ok && w && w !== window && (open.left !== want.left || open.top !== want.top)) await moveWindow(w, want.left, want.top);
  return ok;
}

/** Move a panel from a pop-out back into the main window, where it would open. */
export function dockBack(api: DockviewApi, p: IDockviewPanel, closed: ClosedPlaces) {
  const at = placeFor(api, p.id, closed);
  const ref = at.ref ? api.getPanel(at.ref) : undefined;
  const within = !!ref && (!at.dir || at.dir === "within");
  if (ref) p.api.moveTo({ group: ref.group, position: within ? "center" : dirToPos(at.dir!) });
  else p.api.moveTo({ group: api.addGroup({ direction: at.dir && at.dir !== "within" ? at.dir : "right" }), position: "center" });
  // a group of its own: the space it had, not what the neighbours left (the centre takes half the window)
  if (!within && p.group.panels.length === 1) {
    const side = at.dir === "above" || at.dir === "below";
    const pl = kindDef(p.id)?.defaultPlacement;
    const centre = !!pl && "side" in pl && pl.side === "center";
    if (side) p.group.api.setSize({ height: Math.round(api.height * 0.4) });
    else p.group.api.setSize({ width: centre ? Math.round(api.width * 0.5) : Math.max(kindDef(p.id)?.minWidth ?? 0, Math.round(api.width * 0.25)) });
  }
  p.api.setActive();
}

/** Where a panel is: the main window's grid or a pop-out. */
export const isPoppedOut = (p: IDockviewPanel) => p.group.api.location.type === "popout";

// ---- docked map panes (§9)

/** What `syncMapPanels` needs from the workspace. */
export interface MapPanesHost {
  panes: PanesState;
  setPanes(p: PanesState): void;
  adoptPanes(ids: string[]): void;
}

/** Side by side, stacked and grid put each extra pane in a Map panel of its own; overlay and inset draw inside the main Map. */
export const isDockedLayout = (l: PaneLayout) => l === "side" || l === "stacked" || l === "grid";
/** The Map panel showing a pane, and the pane a Map panel shows. */
export const mapPanelId = (paneId: string) => "map:" + paneId;
export const paneIdOf = (panelId: string) => (panelId.startsWith("map:") ? panelId.slice(4) : null);

/**
 * Keep one Map panel per extra pane while the main Map is open and the layout is a docked one: add the
 * missing ones where the layout puts them (side by side: to the right; stacked: below; grid: 2 × 2), and
 * close those whose pane is gone. With `adopt`, Map panels with no pane (from a restored or applied
 * layout) get a pane instead of being closed.
 */
export function syncMapPanels(api: DockviewApi, w: MapPanesHost, adopt: boolean) {
  const panels = api.panels.filter((p) => paneIdOf(p.id));
  const have = new Set(w.panes.panes.map((p) => p.id));
  if (adopt) {
    const orphans = panels.map((p) => paneIdOf(p.id)!).filter((id) => !have.has(id));
    if (orphans.length) { w.adoptPanes(orphans); return; }
  }
  const on = !!api.getPanel("map") && isDockedLayout(w.panes.layout);
  const want = on ? w.panes.panes.map((p) => p.id) : [];
  for (const p of panels) if (!want.includes(paneIdOf(p.id)!)) p.api.close();
  want.forEach((id, i) => {
    if (api.getPanel(mapPanelId(id))) return;
    const prev = i ? mapPanelId(want[i - 1]) : "map";
    const l = w.panes.layout;
    const [ref, direction] = l === "stacked" ? [prev, "below"]
      : l === "grid" ? (i === 0 ? ["map", "right"] : i === 1 ? ["map", "below"] : i === 2 ? [mapPanelId(want[0]), "below"] : [prev, "right"])
      : [prev, "right"];
    const at = api.getPanel(ref) ? ref : "map";
    api.addPanel({ id: mapPanelId(id), component: "map", title: "Map", position: { referencePanel: at, direction: direction as "right" | "below" }, inactive: true });
  });
}
