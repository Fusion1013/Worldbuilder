// Docking operations over dockview's API: applying a built-in, Reveal, closing with a remembered place.
// Panel ids are their kinds while every kind is open at most once (multi-instance is Phase 11e).
import type { DockviewApi, IDockviewPanel } from "dockview-react";
import { POPOUT_URL, type Box, type Builtin, type ClosedPlaces, type Dir } from "./layouts.ts";
import { PANELS, type Placement } from "./panels.ts";

const titleOf = (kind: string) => PANELS[kind]?.title ?? kind;

function addAt(api: DockviewApi, kind: string, ref: string | undefined, dir: Dir | undefined, inactive = false): IDockviewPanel {
  const position = ref && api.getPanel(ref) ? { referencePanel: ref, direction: dir ?? "within" } : dir && dir !== "within" ? { direction: dir } : undefined;
  return api.addPanel({ id: kind, component: kind, title: titleOf(kind), position: position as any, inactive });
}

/**
 * Arrange the dock as a built-in, keeping every panel that is already open mounted: the wanted ones
 * are first gathered as tabs of one group, then split out in order, which only moves their DOM.
 */
export function applyBuiltin(api: DockviewApi, b: Builtin, onClose: (p: IDockviewPanel) => void) {
  if (api.hasMaximizedGroup()) api.exitMaximizedGroup();
  const want = new Set(b.slots.map((s) => s.kind));
  for (const p of [...api.panels]) if (!want.has(p.id)) { onClose(p); p.api.close(); }
  const anchor = b.slots[0];
  let a = api.getPanel(anchor.kind) ?? addAt(api, anchor.kind, undefined, "left");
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
    if (!p) { addAt(api, s.kind, s.ref, s.dir, true); continue; }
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
function placeFor(api: DockviewApi, kind: string, closed: ClosedPlaces): { ref?: string; dir?: Dir } {
  const here = (id: string) => id !== kind && inGrid(api, id);
  const last = closed[kind];
  if (last && here(last.tabWith)) return { ref: last.tabWith, dir: "within" };
  const tryTabs = (...ids: string[]) => { const id = ids.find(here); return id ? { ref: id, dir: "within" as Dir } : null; };
  const pl: Placement = PANELS[kind]?.defaultPlacement ?? { side: "center" };
  if ("tabWith" in pl) {
    const t = pl.tabWith === "inspector" ? tryTabs("inspector", "outline", "features", "locality") : tryTabs(pl.tabWith, "text", "timeline", "calculators", "table", "graph");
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
  const c = ["map", "text", "timeline", "calculators", "table", "graph"].find(here);
  if (c) return { ref: c, dir: "within" };
  if (here("explorer")) return { ref: "explorer", dir: "right" };
  return { dir: "right" };
}

/** Reveal (DOCKING.md §5.4): bring a panel's tab to the front, opening it where it was if it's closed. */
export function reveal(api: DockviewApi, kind: string, closed: ClosedPlaces, opts: { focus?: boolean } = {}): IDockviewPanel | undefined {
  if (!PANELS[kind]) return undefined;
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
  const min = PANELS[kind].minWidth;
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
    const min = Math.max(0, ...g.panels.map((p) => PANELS[p.id]?.minWidth ?? 0));
    if (min) g.api.setConstraints({ minimumWidth: min });
  }
}

/** The panels a workspace can't do without: the Explorer, and an Inspector unless an Outline stands in. */
export function ensureRequired(api: DockviewApi, closed: ClosedPlaces) {
  if (!api.getPanel("explorer")) reveal(api, "explorer", closed);
  if (!api.getPanel("inspector") && !api.getPanel("outline")) reveal(api, "inspector", closed);
}

// ---- pop-out windows (§8)

/** Open a panel in a window of its own; resolves false if the window couldn't open. */
export function popOut(api: DockviewApi, p: IDockviewPanel, position?: Box): Promise<boolean> {
  if (api.hasMaximizedGroup()) api.exitMaximizedGroup();
  if (!position) {
    // over where it was, but big enough to work in
    const r = p.group.element.getBoundingClientRect(), w = p.group.element.ownerDocument.defaultView ?? window;
    const width = Math.max(640, Math.round(r.width)), height = Math.max(480, Math.round(r.height));
    position = { left: Math.round(w.screenX + r.left + Math.min(0, r.width - width) / 2), top: Math.round(w.screenY + r.top), width, height };
  }
  return api.addPopoutGroup(p, { popoutUrl: POPOUT_URL, position });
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
    const centre = "side" in (PANELS[p.id]?.defaultPlacement ?? {}) && (PANELS[p.id].defaultPlacement as { side: string }).side === "center";
    if (side) p.group.api.setSize({ height: Math.round(api.height * 0.4) });
    else p.group.api.setSize({ width: centre ? Math.round(api.width * 0.5) : Math.max(PANELS[p.id]?.minWidth ?? 0, Math.round(api.width * 0.25)) });
  }
  p.api.setActive();
}

/** Where a panel is: the main window's grid or a pop-out. */
export const isPoppedOut = (p: IDockviewPanel) => p.group.api.location.type === "popout";
