/**
 * Multi-map mode (MAP-EDITOR.md §4, §9.2): pane layouts and headers, linked pan and zoom through
 * `spaceTransform`, pointer and selection ghosts, the difference overlay for Compare dates, and the
 * alignment tools (Set extent by two points, dragging a footprint, the mismatch report).
 *
 * App renders each pane's MapView and MapEditor; this module only links them.
 */
import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import L from "leaflet";
import {
  affineLines, affinePolys, affineScale, applyAffine, changedHands, CONFIG_PATH, extentOf, fitTwoPoints, formatArea, hatch, labelPoint,
  mismatches, spaceRelation, spaceTransform, toParentAffine, writeSpaceExtent,
  type Affine, type Box, type ChangedHands, type Cursor, type MapInfo, type Mismatch, type Mutation, type Pt, type Shape, type Vault,
} from "@worldbuilder/core";
import { fromLL, toLL, type MapHandle } from "./mapcoords.ts";

// ---------------------------------------------------------------- state

export type PaneLayout = "single" | "side" | "stacked" | "grid" | "overlay" | "inset";
export const LAYOUTS: [PaneLayout, string, string][] = [
  ["single", "Single", "One map"],
  ["side", "Side by side", "Two maps, split vertically"],
  ["stacked", "Stacked", "Two maps, split horizontally"],
  ["grid", "Grid", "Four maps, 2 × 2"],
  ["overlay", "Overlay", "A second map drawn over the first, with a swipe bar or opacity"],
  ["inset", "Inset", "A small map in a corner that follows the main one"],
];
export const PANE_COUNT: Record<PaneLayout, number> = { single: 0, side: 1, stacked: 1, grid: 3, overlay: 1, inset: 1 };

export interface PaneState {
  id: string;
  mapPath?: string;
  space: string;
  /** Follows the main date, or has its own. */
  own: boolean;
  at: Cursor;
  linked: boolean;
  locked: boolean;
}

export interface PanesState {
  layout: PaneLayout;
  /** The panes besides the main one. */
  panes: PaneState[];
  mainLinked: boolean;
  mainLocked: boolean;
  focused: string;
  blend: "swipe" | "opacity";
  swipe: number;
  opacity: number;
  /** The difference overlay between the main date and a pane's own date (Compare dates). */
  diff: boolean;
  insetCorner: "tl" | "tr" | "bl" | "br";
}

export const MAIN = "main";
export const NO_PANES: PanesState = { layout: "single", panes: [], mainLinked: true, mainLocked: false, focused: MAIN, blend: "swipe", swipe: 0.5, opacity: 0.6, diff: false, insetCorner: "br" };

let paneSeq = 0;
const newPaneId = () => `p${Date.now().toString(36)}${(paneSeq++).toString(36)}`;

/** A new pane for a layout: the main map's parent map if it has one (Varn City → Erathis), else the same map. */
export function defaultPane(vault: Vault, main: { space: string; mapPath?: string }, i: number): PaneState {
  const parent = vault.spaceDef(main.space).parent;
  const pm = parent ? vault.maps(parent)[0] : undefined;
  const pick = i === 0 && pm ? { space: pm.space, mapPath: pm.path } : main;
  return { id: newPaneId(), mapPath: pick.mapPath, space: pick.space, own: false, at: null, linked: true, locked: false };
}

/** The state with a new layout: panes are kept, added or dropped to fit it. */
export function withLayout(vault: Vault, s: PanesState, layout: PaneLayout, main: { space: string; mapPath?: string }): PanesState {
  const n = PANE_COUNT[layout];
  const panes = s.panes.slice(0, n);
  while (panes.length < n) panes.push(defaultPane(vault, main, panes.length));
  // an overlay or an inset is always linked: it means nothing otherwise
  if (layout === "overlay" || layout === "inset") panes[0] = { ...panes[0], linked: true, locked: layout === "inset" ? true : panes[0].locked };
  return { ...s, layout, panes, focused: panes.some((p) => p.id === s.focused) ? s.focused : MAIN, diff: n ? s.diff : false };
}

/** Compare dates (§4.6): two panes on the same map, linked, the second on its own date, with the changes shown. */
export function compareDates(vault: Vault, s: PanesState, main: { space: string; mapPath?: string }, at: Cursor): PanesState {
  const p: PaneState = { id: newPaneId(), mapPath: main.mapPath, space: main.space, own: true, at, linked: true, locked: false };
  return { ...s, layout: "side", panes: [p], mainLinked: true, focused: MAIN, diff: true };
}

/** A pane as the link manager sees it. */
export interface PaneInfo { id: string; space: string; title: string; linked: boolean; cursor: Cursor; locked: boolean; info?: MapInfo; zoomOffset?: number }

// ---------------------------------------------------------------- the point bus

/** A tool in one pane asking for a point in another (image calibration, Set extent). */
export interface PointRequest { only?: string; except?: string; space: string; label: string; take: (pt: Pt) => void }
export interface PaneMark { space: string; pt: Pt; label: string; color?: string }

export const paneBus = {
  req: null as PointRequest | null,
  marks: [] as PaneMark[],
  subs: new Set<() => void>(),
  ask(r: PointRequest | null) { this.req = r; this.emit(); },
  mark(m: PaneMark[]) { this.marks = m; this.emit(); },
  emit() { for (const f of this.subs) f(); },
  /** Answers the request with a click in pane `id` (space `space`), when it applies. */
  answer(vault: Vault, id: string, space: string, pt: Pt): boolean {
    const r = this.req;
    if (!r || (r.only && r.only !== id) || (!r.only && r.except === id)) return false;
    const T = spaceTransform(vault, space, r.space);
    if (!T) return false;
    this.req = null;
    r.take(applyAffine(T, pt));
    this.emit();
    return true;
  },
  /** Whether a click in pane `id` would answer the request. */
  wants(vault: Vault, id: string, space: string): boolean {
    const r = this.req;
    return !!r && !(r.only && r.only !== id) && !(!r.only && r.except === id) && !!spaceTransform(vault, space, r.space);
  },
};

export function usePaneBus(): typeof paneBus {
  const [, bump] = useReducer((x: number) => x + 1, 0);
  useEffect(() => { paneBus.subs.add(bump); return () => { paneBus.subs.delete(bump); }; }, []);
  return paneBus;
}

// ---------------------------------------------------------------- linking

/** Other panes in other spaces, with the map from theirs into `id`'s space (cross-pane snapping). */
export function othersOf(vault: Vault, panes: PaneInfo[], id: string) {
  const me = panes.find((p) => p.id === id);
  if (!me || !me.linked) return [];
  const out: { id: string; space: string; title: string; cursor: Cursor; T: Affine }[] = [];
  for (const o of panes) {
    if (o.id === id || !o.linked || o.space === me.space) continue;
    const T = spaceTransform(vault, o.space, me.space);
    if (T) out.push({ id: o.id, space: o.space, title: o.title, cursor: o.cursor, T });
  }
  return out;
}

const PALETTE = ["#f78166", "#3fb950", "#58a6ff", "#d2a8ff", "#ffa657", "#79c0ff", "#ff7b72", "#56d364"];
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/**
 * Link the panes: panning or zooming a linked pane moves the others through the space transform
 * (without echoing back); the pointer is shown as a ghost in each linked pane, in its own units;
 * the selected feature is outlined in panes of other spaces; the difference overlay is drawn.
 */
export function usePaneLinks(vault: Vault, version: number, panes: PaneInfo[], handles: Map<string, MapHandle>, o: {
  selected: string | null;
  diff: { space: string; t1: Cursor; t2: Cursor } | null;
}) {
  const ref = useRef({ panes, vault });
  ref.current = { panes, vault };
  const [zoomTick, bumpZoom] = useReducer((x: number) => x + 1, 0);
  const bus = usePaneBus();
  const key = panes.map((p) => `${p.id}:${p.space}:${p.linked ? 1 : 0}:${p.zoomOffset ?? 0}`).join("|") + "|" + [...handles.keys()].join(",");

  // pan and zoom, and the pointer ghost
  useEffect(() => {
    const live = [...handles].filter(([, h]) => (h.map as any)._mapPane);
    if (live.length < 2) return;
    const applying = new Set<string>();
    const infoOf = (id: string) => ref.current.panes.find((p) => p.id === id);
    const sync = (src: string) => {
      const a = infoOf(src), hs = handles.get(src);
      if (!a || !a.linked || !hs) return;
      const c = fromLL(hs.map.getCenter()), z = hs.map.getZoom();
      for (const [id, h] of handles) {
        const b = infoOf(id);
        if (id === src || !b || !b.linked || !(h.map as any)._mapPane) continue;
        const T = spaceTransform(ref.current.vault, a.space, b.space);
        if (!T) continue;
        const q = applyAffine(T, c);
        const zz = z - Math.log2(affineScale(T)) + (b.zoomOffset ?? 0) - (a.zoomOffset ?? 0);
        applying.add(id);
        // a world pane linked to a city pane may need to zoom past its usual limit to show the same ground
        if (zz > h.map.getMaxZoom() && zz <= 18) h.map.setMaxZoom(Math.ceil(zz));
        if (zz < h.map.getMinZoom() && zz >= -24) h.map.setMinZoom(Math.floor(zz));
        const snap = h.map.options.zoomSnap;
        h.map.options.zoomSnap = 0;   // the same ground in both: a fractional zoom
        try { h.map.setView(toLL(q[0], q[1]), zz, { animate: false }); } finally { h.map.options.zoomSnap = snap; applying.delete(id); }
      }
    };
    const offs: (() => void)[] = [];
    // ghosts: a crosshair and a readout in each pane's own units
    const ghosts = new Map<string, HTMLDivElement>();
    for (const [id, h] of live) {
      const g = document.createElement("div");
      g.className = "pane-ghost";
      g.dataset.testid = "pane-ghost";
      g.innerHTML = `<div class="gx"></div><div class="gy"></div><span></span>`;
      g.style.display = "none";
      h.container.appendChild(g);
      ghosts.set(id, g);
      const onMove = () => { if (!applying.has(id)) sync(id); };
      h.map.on("move", onMove);
      h.map.on("zoomend", onMove);
      const onZoom = () => bumpZoom();
      h.map.on("zoomend", onZoom);
      const pointer = (e: MouseEvent) => {
        const a = infoOf(id);
        if (!a) return;
        const r = h.container.getBoundingClientRect();
        const p = fromLL(h.map.containerPointToLatLng(L.point(e.clientX - r.left, e.clientY - r.top)));
        for (const [jd, gh] of ghosts) {
          const b = infoOf(jd), hj = handles.get(jd);
          if (jd === id || !b || !hj || !a.linked || !b.linked) { gh.style.display = "none"; continue; }
          const T = spaceTransform(ref.current.vault, a.space, b.space);
          if (!T) { gh.style.display = "none"; continue; }
          const q = applyAffine(T, p);
          const px = hj.map.latLngToContainerPoint(toLL(q[0], q[1]));
          const z = hj.map.getZoom(), dp = z >= 3 ? 2 : z >= 0 ? 1 : 0;
          const units = ref.current.vault.spaceDef(b.space).units ?? "";
          gh.style.display = "";
          gh.style.transform = `translate(${px.x}px, ${px.y}px)`;
          gh.querySelector("span")!.textContent = `${q[0].toFixed(dp)}, ${q[1].toFixed(dp)}${units ? " " + units : ""}`;
        }
        ghosts.get(id)!.style.display = "none";
      };
      const leave = () => { for (const gh of ghosts.values()) gh.style.display = "none"; };
      h.container.addEventListener("mousemove", pointer);
      h.container.addEventListener("mouseleave", leave);
      offs.push(() => {
        h.map.off("move", onMove); h.map.off("zoomend", onMove); h.map.off("zoomend", onZoom);
        h.container.removeEventListener("mousemove", pointer); h.container.removeEventListener("mouseleave", leave);
        g.remove();
      });
    }
    // a new or newly linked pane starts where the main one is
    const first = live.find(([id]) => id === MAIN) ?? live[0];
    if (first) sync(first[0]);
    return () => { for (const f of offs) f(); };
  }, [key, handles]);   // eslint-disable-line react-hooks/exhaustive-deps

  // selection ghost, marks and the difference overlay
  const groups = useRef(new Map<string, { g: L.LayerGroup; h: MapHandle }>());
  const diffs = useMemo<ChangedHands[]>(() => {
    if (!o.diff) return [];
    // pieces smaller than a pixel-ish of the whole map are rounding, not history
    const b = vault.spaceBounds(o.diff.space);
    const min = b ? (Math.hypot(b[1][0] - b[0][0], b[1][1] - b[0][1]) * 1e-3) ** 2 : 0;
    return changedHands(vault, o.diff.space, o.diff.t1, o.diff.t2, min);
  }, [vault, version, o.diff?.space, o.diff?.t1, o.diff?.t2]);   // eslint-disable-line react-hooks/exhaustive-deps
  const hatchCache = useRef(new Map<string, Pt[][][]>());
  useEffect(() => {
    // one layer group per live pane
    for (const [id, x] of groups.current) if (handles.get(id) !== x.h) { x.g.remove(); groups.current.delete(id); }
    for (const [id, h] of handles) {
      if (!(h.map as any)._mapPane || groups.current.has(id)) continue;
      groups.current.set(id, { g: L.layerGroup().addTo(h.map), h });
    }
    const n = o.selected ? vault.get(o.selected) : undefined;
    for (const [id, { g, h }] of groups.current) {
      g.clearLayers();
      const me = panes.find((p) => p.id === id);
      if (!me) continue;
      const R = h.renderer;
      const ll = (pts: Pt[]) => pts.map((q) => toLL(q[0], q[1]));
      // the selection, from another space
      if (n && panes.length > 1) {
        const s = vault.shapeAt(n, me.cursor);
        if (s && s.space !== me.space) {
          const T = spaceTransform(vault, s.space, me.space);
          if (T) drawShape(g, R, s.shape, T, ll);
        }
        const pl = vault.time.placeAt(n, me.cursor);
        if (pl && pl.space !== me.space) {
          const T = spaceTransform(vault, pl.space, me.space);
          if (T) { const q = applyAffine(T, [pl.x, pl.y]); L.circleMarker(toLL(q[0], q[1]), { renderer: R, radius: 12, color: "#ffd166", weight: 2.5, dashArray: "4 3", fill: false, interactive: false }).addTo(g); }
        }
      }
      // picked points (Set extent), shown in every pane that can place them
      for (const m of bus.marks) {
        const T = spaceTransform(vault, m.space, me.space);
        if (!T) continue;
        const q = applyAffine(T, m.pt);
        L.circleMarker(toLL(q[0], q[1]), { renderer: R, radius: 7, color: m.color ?? "#ffd166", weight: 2.5, fillColor: "#111", fillOpacity: 0.6, interactive: false }).addTo(g);
        L.marker(toLL(q[0], q[1]), { interactive: false, icon: L.divIcon({ className: "pane-mark-label", html: esc(m.label), iconSize: undefined as any }) }).addTo(g);
      }
      // what changed hands between the two dates, hatched in the gaining feature's colour
      if (o.diff && me.space === o.diff.space && diffs.length) {
        const z = h.map.getZoom(), spacing = 9 / 2 ** z;
        const toIdx = new Map<string, number>();
        diffs.forEach((d, i) => {
          if (!toIdx.has(d.to)) toIdx.set(d.to, toIdx.size);
          const color = PALETTE[toIdx.get(d.to)! % PALETTE.length];
          const hk = `${version}|${i}|${d.from}|${d.to}|${z.toFixed(2)}`;
          let strips = hatchCache.current.get(hk);
          if (!strips) { strips = hatch(d.polys, spacing, spacing / 3); if (hatchCache.current.size > 60) hatchCache.current.clear(); hatchCache.current.set(hk, strips); }
          L.polygon(d.polys.map((pp) => pp.map(ll)), { renderer: R, interactive: false, color, weight: 2, fillColor: color, fillOpacity: 0.12 }).addTo(g);
          if (strips.length) L.polygon(strips.map((pp) => pp.map(ll)), { renderer: R, interactive: false, stroke: false, fillColor: color, fillOpacity: 0.75 }).addTo(g);
          const lp = labelPoint({ kind: "area", polys: d.polys });
          if (lp) L.marker(toLL(lp[0], lp[1]), { interactive: false, icon: L.divIcon({ className: "pane-diff-label", html: `${esc(d.fromTitle)} → ${esc(d.toTitle)}, ${esc(formatArea(d.area, vault.spaceDef(me.space).units ?? ""))}`, iconSize: undefined as any }) })
            .addTo(g);
        });
      }
    }
  }, [vault, version, panes, handles, o.selected, diffs, o.diff, bus.marks, zoomTick]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { for (const x of groups.current.values()) x.g.remove(); groups.current.clear(); }, []);
  return diffs;
}

function drawShape(g: L.LayerGroup, R: L.Renderer, s: Shape, T: Affine, ll: (pts: Pt[]) => L.LatLng[]) {
  const o = { renderer: R, interactive: false, color: "#ffd166", weight: 2.5, dashArray: "6 4" };
  if (s.kind === "area") L.polygon(affinePolys(T, s.polys).map((pp) => pp.map(ll)), { ...o, fill: false }).addTo(g);
  else for (const l of affineLines(T, s.lines)) L.polyline(ll(l), o).addTo(g);
}

// ---------------------------------------------------------------- alignment

/** The pane showing `space`'s parent, if any. */
export const parentPaneOf = (vault: Vault, panes: PaneInfo[], me: PaneInfo) => {
  const parent = vault.spaceDef(me.space).parent;
  return parent ? panes.find((p) => p.id !== me.id && p.space === parent) : undefined;
};

/** The mutation that writes a space's extent (and its bounds, if config has none yet). */
export function extentMutation(vault: Vault, space: string, extent: Box): Mutation | string {
  const bounds = vault.spaceBounds(space);
  if (!bounds) return `${space} has no bounds: give its map note bounds first`;
  const prev = vault.fileText(CONFIG_PATH);
  return { kind: "setText", path: CONFIG_PATH, text: writeSpaceExtent(prev, space, extent, vault.spaceDef(space).bounds ? undefined : bounds), baseText: prev };
}

/** Start Set extent by two points: two clicks in the child pane, each followed by its match in the parent pane. */
export function startTwoPoints(vault: Vault, child: PaneInfo, parent: PaneInfo, run: (label: string, ms: Mutation[]) => Promise<boolean>, status: (t: string, kind?: "error") => void) {
  const cs: Pt[] = [], ps: Pt[] = [];
  const marks = () => paneBus.mark([...cs.map((p, i) => ({ space: child.space, pt: p, label: `${i + 1}` })), ...ps.map((p, i) => ({ space: parent.space, pt: p, label: `${i + 1}′`, color: "#58a6ff" }))]);
  const step = () => {
    const k = cs.length + ps.length;
    if (k === 4) {
      paneBus.mark([]);
      const fit = fitTwoPoints([cs[0], cs[1]], [ps[0], ps[1]], toParentAffine(vault, child.space));
      if ("error" in fit) { status(fit.error, "error"); return; }
      const bounds = vault.spaceBounds(child.space);
      if (!bounds) { status(`${child.space} has no bounds: give its map note bounds first`, "error"); return; }
      const m = extentMutation(vault, child.space, extentOf(fit, bounds));
      if (typeof m === "string") { status(m, "error"); return; }
      void run(`Set the extent of ${child.space} in ${parent.space} (two points)`, [m]);
      return;
    }
    const inChild = k % 2 === 0;
    const label = inChild ? `Click point ${cs.length + 1} of 2 on ${child.title}` : `…now click the same spot on ${parent.title}`;
    status(label);
    paneBus.ask({ only: inChild ? child.id : parent.id, space: inChild ? child.space : parent.space, label, take: (pt) => { (inChild ? cs : ps).push(pt); marks(); step(); } });
  };
  step();
}

/**
 * Drag a child map's footprint over its parent (overlay or side by side): drag inside to move it,
 * drag its corner to scale it (the shape is kept). The extent is written when the drag ends.
 */
export function useFootprint(vault: Vault, version: number, on: { child: string; parentPane: string } | null, handles: Map<string, MapHandle>, write: (space: string, extent: Box) => void) {
  const h = on ? handles.get(on.parentPane) : undefined;
  useEffect(() => {
    if (!on || !h || !(h.map as any)._mapPane) return;
    const T = spaceTransform(vault, on.child, vault.spaceDef(on.child).parent ?? "");
    const b = vault.spaceBounds(on.child);
    if (!T || !b) return;
    let ext = extentOf(T, b, 9);
    const box = (e: Box) => L.latLngBounds(toLL(e[0][0], e[0][1]), toLL(e[1][0], e[1][1]));
    const rect = L.rectangle(box(ext), { renderer: h.renderer, color: "#ffd166", weight: 2.5, fillColor: "#ffd166", fillOpacity: 0.1, interactive: false }).addTo(h.map);
    const corner = L.circleMarker(toLL(ext[1][0], ext[1][1]), { renderer: h.renderer, radius: 7, color: "#ffd166", fillColor: "#111", fillOpacity: 1, weight: 2.5, interactive: false }).addTo(h.map);
    const draw = () => { rect.setBounds(box(ext)); corner.setLatLng(toLL(ext[1][0], ext[1][1])); };
    let drag: { kind: "move" | "scale"; start: Pt; orig: Box } | null = null;
    const ptOf = (e: PointerEvent): Pt => { const r = h.container.getBoundingClientRect(); return fromLL(h.map.containerPointToLatLng(L.point(e.clientX - r.left, e.clientY - r.top))); };
    const down = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const p = ptOf(e);
      const cpx = h.map.latLngToContainerPoint(toLL(ext[1][0], ext[1][1])), r = h.container.getBoundingClientRect();
      const nearCorner = Math.hypot(cpx.x - (e.clientX - r.left), cpx.y - (e.clientY - r.top)) <= 10;
      const inside = p[0] >= ext[0][0] && p[0] <= ext[1][0] && p[1] >= ext[0][1] && p[1] <= ext[1][1];
      if (!nearCorner && !inside) return;
      drag = { kind: nearCorner ? "scale" : "move", start: p, orig: ext };
      h.map.dragging.disable();
      e.stopPropagation(); e.preventDefault();
    };
    const move = (e: PointerEvent) => {
      if (!drag) return;
      const p = ptOf(e), o = drag.orig;
      if (drag.kind === "move") {
        const dx = p[0] - drag.start[0], dy = p[1] - drag.start[1];
        ext = [[o[0][0] + dx, o[0][1] + dy], [o[1][0] + dx, o[1][1] + dy]];
      } else {
        // keep the shape: scale about the opposite corner by the larger of the two ratios
        const w = o[1][0] - o[0][0], ht = o[1][1] - o[0][1];
        const k = Math.max(1e-6, Math.max((p[0] - o[0][0]) / w, (p[1] - o[0][1]) / ht));
        ext = [o[0], [o[0][0] + w * k, o[0][1] + ht * k]];
      }
      draw();
    };
    const up = () => {
      if (!drag) return;
      drag = null;
      h.map.dragging.enable();
      const r = (v: number) => Math.round(v * 1e4) / 1e4;
      write(on.child, [[r(ext[0][0]), r(ext[0][1])], [r(ext[1][0]), r(ext[1][1])]]);
    };
    h.container.addEventListener("pointerdown", down, true);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    return () => {
      h.container.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      rect.remove(); corner.remove();
      h.map.dragging.enable();
    };
  }, [on?.child, on?.parentPane, h, vault, version]);   // eslint-disable-line react-hooks/exhaustive-deps
}

/** Fix a mismatch: move the place, or the end of the line. */
export function mismatchFix(vault: Vault, m: Mismatch, cursor: Cursor, rewrite: (path: string, shape: Shape) => Mutation | null): Mutation[] | null {
  const n = vault.get(m.note);
  if (!n || !m.fix) return null;
  const r = (v: number) => Math.round(v * 1e4) / 1e4;
  if (m.fix.coords) return [{ kind: "setProperty", path: n.path, key: "coords", value: [r(m.fix.coords[0]), r(m.fix.coords[1])] }];
  if (m.fix.end) {
    const s = vault.shapeAt(n, cursor);
    if (!s || s.shape.kind !== "line") return null;
    const e = m.fix.end;
    const lines = s.shape.lines.map((l, i) => (i !== e.line ? l : e.which === "start" ? [[r(e.to[0]), r(e.to[1])] as Pt, ...l.slice(1)] : [...l.slice(0, -1), [r(e.to[0]), r(e.to[1])] as Pt]));
    const ms = rewrite(n.path, { kind: "line", lines });
    return ms ? [ms] : null;
  }
  return null;
}

// ---------------------------------------------------------------- UI

/** The header of an extra pane: map, date, link, lock, alignment and close. */
export function PaneHeader(p: {
  vault: Vault; pane: PaneState; maps: MapInfo[]; spaces: string[]; mainCursor: Cursor; editCursor: Cursor; editMode: boolean; title: string;
  onChange: (x: PaneState) => void; onClose?: () => void; focused: boolean; children?: React.ReactNode; compact?: boolean;
}) {
  const { vault, pane } = p;
  const [dateText, setDateText] = useState("");
  const fmt = (t: Cursor) => (t === null ? "timeless" : vault.calendars.format(Math.floor(t)));
  useEffect(() => setDateText(pane.own ? fmt(pane.at) : ""), [pane.own, pane.at]);   // eslint-disable-line react-hooks/exhaustive-deps
  const commitDate = () => {
    const v = dateText.trim();
    if (!v || v === fmt(pane.at)) return;
    if (/^timeless$/i.test(v)) { p.onChange({ ...pane, at: null }); return; }
    const r = vault.calendars.parse(v);
    if ("error" in r) { setDateText(fmt(pane.at)); return; }
    p.onChange({ ...pane, at: r.from });
  };
  const cursor = pane.own ? pane.at : p.mainCursor;
  const differs = p.editMode && pane.own && cursor !== p.editCursor;
  return (
    <div className={"pane-header" + (p.focused ? " focused" : "") + (p.compact ? " compact" : "")} data-testid="pane-header">
      <select value={pane.mapPath ?? "space:" + pane.space} aria-label="Map in this pane" data-testid="pane-map"
        onChange={(e) => { const v = e.target.value; if (v.startsWith("space:")) p.onChange({ ...pane, space: v.slice(6), mapPath: undefined }); else { const m = p.maps.find((x) => x.path === v); if (m) p.onChange({ ...pane, space: m.space, mapPath: m.path }); } }}>
        {p.spaces.map((s) => {
          const ms = p.maps.filter((m) => m.space === s);
          const units = vault.spaceDef(s).units;
          return <optgroup key={s} label={`${s}${units ? ` (${units})` : ""}`}>{ms.map((m) => <option key={m.path} value={m.path}>{m.title}</option>)}{!ms.length && <option value={"space:" + s}>{s}</option>}</optgroup>;
        })}
      </select>
      {!p.compact && <>
        <select value={pane.own ? "own" : "main"} aria-label="Date of this pane" data-testid="pane-date-mode"
          onChange={(e) => p.onChange({ ...pane, own: e.target.value === "own", at: e.target.value === "own" ? (pane.own ? pane.at : p.mainCursor) : pane.at })}>
          <option value="main">Main date</option>
          <option value="own">Own date</option>
        </select>
        {pane.own && <input className="pane-date" value={dateText} aria-label="Pane date" data-testid="pane-date" onChange={(e) => setDateText(e.target.value)}
          onBlur={commitDate} onKeyDown={(e) => { if (e.key === "Enter") commitDate(); }} />}
        {differs && <span className="badge warn" title={`Edits here change the versions in force on ${fmt(cursor)}, not the edit date (${fmt(p.editCursor)})`} data-testid="pane-date-differs">different date</span>}
      </>}
      <button className={"icon" + (pane.linked ? " on" : "")} aria-pressed={pane.linked} data-testid="pane-link" onClick={() => p.onChange({ ...pane, linked: !pane.linked })}
        title={pane.linked ? "Linked: pans and zooms with the other linked panes" : "Not linked"}>🔗</button>
      <button className={"icon" + (pane.locked ? " on" : "")} aria-pressed={pane.locked} data-testid="pane-lock" onClick={() => p.onChange({ ...pane, locked: !pane.locked })}
        title={pane.locked ? "Locked: a reference only, tools ignore it" : "Lock: make this pane a reference that tools ignore"}>🔒</button>
      {p.children}
      {p.onClose && <button className="icon" onClick={p.onClose} title="Close this pane" data-testid="pane-close">×</button>}
    </div>
  );
}

/** Alignment for a pane whose parent space is in another pane: Set extent, Drag footprint, Mismatches. */
export function AlignMenu(p: {
  vault: Vault; version: number; me: PaneInfo; parent: PaneInfo; cursor: Cursor;
  run: (label: string, ms: Mutation[]) => Promise<boolean>; status: (t: string, kind?: "error") => void;
  footprint: boolean; onFootprint: (on: boolean) => void; onShow: (m: Mismatch) => void;
  rewrite: (path: string, shape: Shape) => Mutation | null;
}) {
  const [open, setOpen] = useState<"menu" | "mismatches" | null>(null);
  const tol = useMemo(() => {
    const b = p.vault.spaceBounds(p.parent.space);
    return b ? Math.max(b[1][0] - b[0][0], b[1][1] - b[0][1]) * 1e-4 : 0.01;
  }, [p.vault, p.version, p.parent.space]);   // eslint-disable-line react-hooks/exhaustive-deps
  const list = useMemo(() => (open === "mismatches" ? mismatches(p.vault, p.parent.space, p.me.space, p.cursor, tol) : []), [open, p.vault, p.version, p.parent.space, p.me.space, p.cursor, tol]);   // eslint-disable-line react-hooks/exhaustive-deps
  const rel = spaceRelation(p.vault, p.me.space, p.parent.space);
  return (
    <span className="align-menu">
      <button onClick={() => setOpen(open ? null : "menu")} data-testid="pane-align" title={`Line ${p.me.title} up with ${p.parent.title}`}>Align ▾</button>
      {open === "menu" && (
        <div className="align-pop" role="menu">
          <button role="menuitem" data-testid="align-two-points" onClick={() => { setOpen(null); startTwoPoints(p.vault, p.me, p.parent, p.run, p.status); }}>Set extent by two points…</button>
          <button role="menuitem" data-testid="align-footprint" disabled={rel !== "transform"} title={rel !== "transform" ? "Needs an extent first: set it by two points" : undefined}
            onClick={() => { setOpen(null); p.onFootprint(!p.footprint); }}>{p.footprint ? "Stop dragging the footprint" : `Drag the footprint on ${p.parent.title}`}</button>
          <button role="menuitem" data-testid="align-mismatches" disabled={rel !== "transform"} onClick={() => setOpen("mismatches")}>Mismatch report</button>
          {rel === "anchor" && <div className="muted small">{p.me.space} has only an anchor in {p.parent.space}, so the panes can't pan together. Set its extent to link them.</div>}
        </div>
      )}
      {open === "mismatches" && (
        <div className="align-pop wide" data-testid="mismatch-report">
          <div className="pop-head"><b>Mismatches</b> {p.me.title} ↔ {p.parent.title}<span className="spacer" /><button className="icon" onClick={() => setOpen(null)}>×</button></div>
          {!list.length && <div className="muted" data-testid="mismatch-none">No mismatches: the anchor is inside the extent, and lines meet at the map's edge.</div>}
          {list.map((m, i) => {
            const fix = mismatchFix(p.vault, m, p.cursor, p.rewrite);
            return (
              <div key={i} className="mismatch-row" data-testid="mismatch-row">
                <span>{m.text}</span>
                <button onClick={() => p.onShow(m)}>Show</button>
                {fix && <button onClick={() => void p.run(m.kind === "anchor-outside" ? `Move ${p.vault.get(m.note)?.title} into the ${p.me.space} extent` : `Meet ${p.vault.get(m.note)?.title} with ${p.vault.get(m.other ?? "")?.title ?? "the parent map"}`, fix)}>Fix</button>}
              </div>
            );
          })}
        </div>
      )}
    </span>
  );
}

/** The swipe or opacity control of an overlay. */
export function OverlayBlend(p: { state: PanesState; onChange: (s: PanesState) => void }) {
  const s = p.state;
  return (
    <span className="overlay-blend" data-testid="overlay-blend">
      <div className="seg" role="group" aria-label="Overlay">
        <button className={s.blend === "swipe" ? "on" : ""} onClick={() => p.onChange({ ...s, blend: "swipe" })}>Swipe</button>
        <button className={s.blend === "opacity" ? "on" : ""} onClick={() => p.onChange({ ...s, blend: "opacity" })}>Opacity</button>
      </div>
      <input type="range" min={0} max={1} step={0.01} value={s.blend === "swipe" ? s.swipe : s.opacity} aria-label={s.blend === "swipe" ? "Swipe position" : "Overlay opacity"} data-testid="overlay-range"
        onChange={(e) => p.onChange({ ...s, [s.blend === "swipe" ? "swipe" : "opacity"]: Number(e.target.value) })} />
    </span>
  );
}

