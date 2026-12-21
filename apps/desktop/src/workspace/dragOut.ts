// Dragging a tab, or a group's header, past the edge of its window (DOCKING.md §6.1, §8.2). Inside a
// window dockview docks it itself (pointer drags, `dndStrategy: "pointer"`). It can't see other windows,
// so when the pointer is let go outside the window the drag started in, this takes over:
//   - over another window of the app: docked there, as a tab of the group under the pointer;
//     over the main window but no group, where it would open (Dock back);
//   - outside every window: popped out into a window of its own, under the pointer.
// Pop-outs share this JavaScript context, so one listener on every window sees every drag.
import type { DockviewApi, DockviewGroupPanel, IDockviewPanel } from "dockview-react";
import { dockBack, popOut } from "./dock.ts";
import type { ClosedPlaces } from "./layouts.ts";
import { appWindows, winOff, winOn } from "./windows.ts";

type Pt = { x: number; y: number };
type Dragged = { panel: IDockviewPanel } | { group: DockviewGroupPanel };

/**
 * Where each window's content sits on the screen, learnt from the pointer moving over it (screen minus
 * client coordinates is exact, whatever the frame), with the window's own screen place then, so a window
 * moved since is followed.
 */
const origins = new WeakMap<Window, { dx: number; dy: number; sx: number; sy: number }>();

function contentOrigin(w: Window): Pt {
  const o = origins.get(w);
  if (o) return { x: o.dx + w.screenX - o.sx, y: o.dy + w.screenY - o.sy };
  // never under the pointer: guess a title bar on top and even borders
  const b = Math.max(0, (w.outerWidth - w.innerWidth) / 2);
  return { x: w.screenX + b, y: w.screenY + Math.max(0, w.outerHeight - w.innerHeight - b) };
}

/** Is a point on the screen over a window, its title bar included? Returns the point in its client coordinates. */
function over(w: Window, p: Pt): Pt | null {
  try {
    if (w.closed) return null;
    const o = contentOrigin(w);
    const x = p.x - o.x, y = p.y - o.y;
    const bar = Math.max(32, w.outerHeight - w.innerHeight);
    return x >= 0 && x < w.innerWidth && y >= -bar && y < w.innerHeight ? { x, y } : null;
  } catch {
    return null;   // a window going away
  }
}

const panelsOf = (d: Dragged) => ("panel" in d ? [d.panel] : [...d.group.panels]);
const alive = (api: DockviewApi, d: Dragged) => ("panel" in d ? !!api.getPanel(d.panel.id) : api.groups.includes(d.group));

/** Dock what was dragged into another window, at a point in its client coordinates. */
function dockInto(api: DockviewApi, d: Dragged, target: Window, at: Pt, closed: ClosedPlaces) {
  if (api.hasMaximizedGroup()) api.exitMaximizedGroup();
  const el = at.y >= 0 ? target.document.elementFromPoint(at.x, at.y) : null;
  const under = el ? api.groups.find((g) => g.element.ownerDocument === target.document && g.element.contains(el)) : undefined;
  // over the main window but no group (its title bar, top bar or status bar): where it would open
  const group = under ?? (target === window ? undefined : api.groups.find((g) => g.element.ownerDocument === target.document));
  if (group) {
    if ("panel" in d) d.panel.api.moveTo({ group, position: "center" });
    else d.group.api.moveTo({ group, position: "center" });
  } else panelsOf(d).forEach((p) => dockBack(api, p, closed));
  panelsOf(d)[0]?.api.setActive();
  target.focus();
}

/**
 * Watch tab and group drags for being let go outside their window. Returns a function that stops.
 * A pop-out that can't open is reported by the dock (onDidOpenPopoutWindowFail).
 */
export function watchDragOut(api: DockviewApi, closed: () => ClosedPlaces): () => void {
  let drag: Dragged | null = null;
  // the pointer is captured, so the window goes on hearing it once it's outside, wherever it's let go
  const begin = (d: Dragged, ev: Event) => {
    drag = d;
    if (!("pointerId" in ev)) return;
    const doc = (ev.target as Node | null)?.ownerDocument;
    try { doc?.documentElement.setPointerCapture((ev as PointerEvent).pointerId); } catch { /* not down any more */ }
  };
  const subs = [
    api.onWillDragPanel((e) => begin({ panel: e.panel }, e.nativeEvent)),
    api.onWillDragGroup((e) => begin({ group: e.group }, e.nativeEvent)),
  ];
  const learn = (e: PointerEvent) => {
    const w = e.view;
    if (w) origins.set(w, { dx: e.screenX - e.clientX, dy: e.screenY - e.clientY, sx: w.screenX, sy: w.screenY });
  };
  const key = (e: KeyboardEvent) => { if (e.key === "Escape") drag = null; };
  const cancel = () => { drag = null; };
  const up = (e: PointerEvent) => {
    learn(e);
    const d = drag;
    drag = null;
    const from = e.view;
    if (!d || !from) return;
    const p = { x: e.screenX, y: e.screenY };
    // let go over its own window: dockview has it
    if (over(from, p)) return;
    // after dockview's own pointerup, which only cancels the drag here
    setTimeout(() => {
      if (!alive(api, d)) return;
      // pop-outs first: they're usually in front of the main window
      for (const w of [...appWindows()].reverse()) {
        if (w === from) continue;
        const at = over(w, p);
        if (at) { dockInto(api, d, w, at, closed()); return; }
      }
      void popOut(api, "panel" in d ? d.panel : d.group, p);
    }, 0);
  };
  winOn("pointermove", learn, true);
  winOn("pointerup", up, true);
  winOn("pointercancel", cancel, true);
  winOn("keydown", key, true);
  return () => {
    subs.forEach((s) => s.dispose());
    winOff("pointermove", learn, true);
    winOff("pointerup", up, true);
    winOff("pointercancel", cancel, true);
    winOff("keydown", key, true);
  };
}
