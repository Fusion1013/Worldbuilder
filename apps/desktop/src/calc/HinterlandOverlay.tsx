/**
 * The hinterland on the map (POPULATION.md §5): rings around a settlement (or a "town here?" probe)
 * as circles or grown over the terrain, the walking limits, neighbours whose hinterlands overlap,
 * and suggested satellite villages that become notes through the New note dialog.
 */
import { useEffect, useMemo, useRef } from "react";
import L from "leaflet";
import {
  circleFarmCells, circlePoly, circleRings, contentions, densityByUse, formatHa, landNeeded, populationFor, populationKind, resolveCoefficients,
  ringModeFor, RING_USES, round, settlementsNear, suggestVillages, terrainRings, unitsPerKm, USE_LABELS,
  type Cursor, type Pt, type RingMode, type RingUse, type Vault,
} from "@worldbuilder/core";
import { toLL, fromLL, type MapHandle } from "../mapcoords.ts";
import type { NewNoteRequest } from "../NewNoteDialog.tsx";

export interface HinterlandState {
  on: boolean;
  /** A "town here?" probe; when null, the selected settlement is shown. */
  probe: { space: string; x: number; y: number; population: number } | null;
  mode: RingMode;
  view: "use" | "density";
  walk: boolean;
  neighbours: boolean;
  villages: boolean;
  /** Changes when the map should zoom to the rings. */
  fit?: number;
}
export const HINTERLAND_DEFAULT: HinterlandState = { on: false, probe: null, mode: "auto", view: "use", walk: true, neighbours: true, villages: true };

export const USE_COLORS: Record<RingUse, string> = { core: "#c9a15a", gardens: "#8fb46b", arable: "#d8c26a", pasture: "#6fa27a", woodland: "#3f6e4c" };
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
/** People per km², 0 → 20,000, on a log scale from pale to deep red. */
function densityColor(d: number): string {
  if (!(d > 0)) return "#2b3036";
  const f = Math.min(1, Math.log10(1 + d) / Math.log10(20000));
  const a = [250, 230, 170], b = [170, 30, 40];
  return `rgb(${a.map((x, i) => Math.round(x + (b[i] - x) * f)).join(",")})`;
}

interface Props {
  vault: Vault;
  version: number;
  handle: MapHandle | null;
  space: string;
  cursor: Cursor;
  selected: string | null;
  state: HinterlandState;
  onState: (s: HinterlandState) => void;
  /** Another map tool owns clicks. */
  toolActive: boolean;
  onSelect: (path: string) => void;
  onNewNote: (r: NewNoteRequest) => void;
  onOpenCalc: (path: string) => void;
}

export function HinterlandOverlay(p: Props) {
  const { vault, handle, space, cursor, state } = p;
  const upk = unitsPerKm(vault.spaceDef(space).units);
  const subjectNote = !state.probe && p.selected ? vault.get(p.selected) : undefined;
  const subject = subjectNote && populationKind(vault, subjectNote) === "settlement" ? subjectNote : undefined;
  const place = subject ? vault.time.placeAt(subject, cursor) : undefined;
  const origin: Pt | null = state.probe && state.probe.space === space ? [state.probe.x, state.probe.y] : place && place.space === space ? [place.x, place.y] : null;

  const result = useMemo(() => {
    if (!state.on || !origin) return null;
    if (state.probe) return landNeeded(resolveCoefficients(vault.population, undefined), state.probe.population);
    return subject ? populationFor(vault, subject, cursor) : null;
  }, [state.on, origin?.[0], origin?.[1], state.probe?.population, subject?.path, cursor, vault, p.version]);   // eslint-disable-line react-hooks/exhaustive-deps

  const grid = useMemo(() => (result && origin && result.feasible && result.population > 0 ? terrainRings(vault, space, cursor, origin, result, vault.population.map) : null),
    [result, space, cursor, vault, p.version]);   // eslint-disable-line react-hooks/exhaustive-deps
  const settings = vault.population.map;
  const mode = grid ? ringModeFor({ ...settings, rings: state.mode === "auto" ? settings.rings : state.mode }, grid.coverage) : "circles";
  const why = state.mode !== "auto" ? `${mode}, chosen here` : settings.rings !== "auto" ? `${mode}, from population.yaml` : `auto: ${mode}, ${round((grid?.coverage ?? 0) * 100)} % of the land described by zones`;

  const conts = useMemo(() => (result && origin && state.neighbours ? contentions(vault, space, cursor, origin, result, subject?.path) : []),
    [result, state.neighbours, space, cursor, vault, p.version]);   // eslint-disable-line react-hooks/exhaustive-deps
  const plan = useMemo(() => {
    if (!result || !origin || !state.villages || !result.feasible || result.mode !== "with-farmers") return null;
    const farm = mode === "terrain" && grid ? grid.cells.filter((c) => c.use === "arable" || c.use === "pasture") : circleFarmCells(result, origin, upk, Math.max(0.25, result.rings.at(-1)!.outerKm / 60) * upk);
    const outer = (mode === "terrain" && grid ? Math.max(...grid.uses.map((u) => u.reachKm)) : result.rings.at(-1)!.outerKm) * upk;
    const existing = settlementsNear(vault, space, cursor, origin, outer, subject?.path).map((e) => ({ note: e.note, at: e.at }));
    return suggestVillages(farm, origin, result.rural.value, { walk: settings.walkKm * upk, spacing: settings.spacingKm * upk, existing });
  }, [result, grid, mode, state.villages, space, cursor, vault, p.version]);   // eslint-disable-line react-hooks/exhaustive-deps

  // ---- layers
  const groupRef = useRef<L.LayerGroup | null>(null);
  useEffect(() => {
    if (!handle) return;
    const map = handle.map;
    const pane = map.getPane("wbHinterland") ?? map.createPane("wbHinterland");
    pane.style.zIndex = "420"; pane.style.pointerEvents = "none";
    // labels in their own pane above: in the same pane the rings' renderer is added after them and covers them
    const lp = map.getPane("wbHinterlandLabels") ?? map.createPane("wbHinterlandLabels");
    lp.style.zIndex = "430"; lp.style.pointerEvents = "none";
    const g = L.layerGroup().addTo(map);
    groupRef.current = g;
    return () => { g.remove(); groupRef.current = null; };
  }, [handle]);

  const density = result ? densityByUse(result) : null;
  useEffect(() => {
    const g = groupRef.current;
    if (!g || !handle) return;
    g.clearLayers();
    if (!state.on || !result || !origin || !result.feasible) return;
    const colorOf = (u: RingUse) => (state.view === "density" ? densityColor(density![u]) : USE_COLORS[u]);
    const ll = (q: Pt) => toLL(q[0], q[1]);
    const polyLL = (mp: ReturnType<typeof circlePoly>) => mp.map((pp) => pp.map((ring) => ring.map(ll)));
    const rings = circleRings(result, upk);
    if (mode === "terrain" && grid) {
      // the filled grid as one image: each cell in its use's colour, stronger the more of it is used
      const cv = document.createElement("canvas");
      cv.width = grid.nx; cv.height = grid.ny;
      const ctx = cv.getContext("2d")!;
      const img = ctx.createImageData(grid.nx, grid.ny);
      const cols = RING_USES.map((u) => { const c = colorOf(u); return c.startsWith("#") ? rgb(c) : c.slice(4, -1).split(",").map(Number); });
      for (let k = 0; k < grid.use.length; k++) {
        const u = grid.use[k];
        if (!u) continue;
        const c = cols[u - 1];
        img.data[k * 4] = c[0]; img.data[k * 4 + 1] = c[1]; img.data[k * 4 + 2] = c[2];
        img.data[k * 4 + 3] = Math.round(70 + 120 * Math.min(1, grid.fill[k]));
      }
      ctx.putImageData(img, 0, 0);
      const b = L.latLngBounds(toLL(grid.x0, grid.y0 + grid.ny * grid.cell), toLL(grid.x0 + grid.nx * grid.cell, grid.y0));
      L.imageOverlay(cv.toDataURL(), b, { pane: "wbHinterland", className: "hinterland-raster", interactive: false }).addTo(g);
      // the built-up core as a solid disc, too small for the grid to show well
      L.polygon(polyLL(circlePoly(origin, rings[0].outer)), { pane: "wbHinterland", interactive: false, color: "#000", weight: 0.6, fillColor: colorOf("core"), fillOpacity: 0.9 }).addTo(g);
    } else {
      for (const ring of [...rings].reverse()) {
        L.polygon(polyLL(circlePoly(origin, ring.outer)), { pane: "wbHinterland", interactive: false, color: "#0009", weight: 0.8, fillColor: colorOf(ring.use), fillOpacity: ring.use === "core" ? 0.9 : 0.42 }).addTo(g);
      }
      for (const ring of rings.slice(2)) {
        const a = -Math.PI / 4, at = toLL(origin[0] + Math.cos(a) * ring.outer, origin[1] + Math.sin(a) * ring.outer);
        L.marker(at, { pane: "wbHinterlandLabels", interactive: false, icon: L.divIcon({ className: "hinterland-label", html: `${ring.label} · ${formatHa(ring.ha)} · ${round(ring.outerKm, 1)} km`, iconSize: undefined as any }) }).addTo(g);
      }
    }
    if (state.walk) {
      for (const [km, label] of [[settings.walkKm, "walk to the fields"], [settings.marketKm, "half a day to market"]] as const) {
        L.polygon(polyLL(circlePoly(origin, km * upk, 96)), { pane: "wbHinterland", interactive: false, color: "#fff", weight: 1.2, opacity: 0.8, dashArray: "5 5", fill: false }).addTo(g);
        L.marker(toLL(origin[0], origin[1] - km * upk), { pane: "wbHinterlandLabels", interactive: false, icon: L.divIcon({ className: "hinterland-label walk", html: `${km} km · ${label}`, iconSize: undefined as any }) }).addTo(g);
      }
    }
    for (const c of conts) L.polygon(polyLL(c.polys), { pane: "wbHinterland", interactive: false, color: "#ff6b6b", weight: 1.5, dashArray: "3 4", fillColor: "#ff6b6b", fillOpacity: 0.25 }).addTo(g);
    for (const v of plan?.villages ?? []) {
      L.marker(toLL(v.x, v.y), { icon: L.divIcon({ className: "ghost-village", html: "◌", iconSize: [18, 18] }), keyboard: false, zIndexOffset: 500 })
        .bindTooltip(`Suggested village · about ${v.population.toLocaleString("en-US")} people · ${formatHa(v.farmHa)} of farmland. Click to make it a note.`, { className: "wb-tip" })
        .on("click", () => p.onNewNote({ space, x: round(v.x, 2), y: round(v.y, 2), type: "village", folder: "Places", props: { population: v.population }, what: "a satellite village" }))
        .addTo(g);
    }
  }, [state.on, state.view, state.walk, result, grid, mode, conts, plan, handle, space, upk]);   // eslint-disable-line react-hooks/exhaustive-deps

  // ---- zoom to the rings when asked
  useEffect(() => {
    if (!handle || !state.on || !origin || !result?.feasible || state.fit === undefined) return;
    const R = (mode === "terrain" && grid ? Math.max(...grid.uses.map((u) => u.reachKm), result.rings.at(-1)!.outerKm) : Math.max(result.rings.at(-1)!.outerKm, settings.marketKm)) * upk * 1.15;
    handle.map.fitBounds(L.latLngBounds(toLL(origin[0] - R, origin[1] + R), toLL(origin[0] + R, origin[1] - R)), { animate: false });
  }, [state.fit, handle]);   // eslint-disable-line react-hooks/exhaustive-deps

  // ---- clicks: near a settlement shows its rings; anywhere else asks "a town here?"
  const live = useRef(p); live.current = p;
  useEffect(() => {
    if (!handle) return;
    const map = handle.map;
    const click = (e: L.LeafletMouseEvent) => {
      const q = live.current;
      if (!q.state.on || q.toolActive) return;
      const target = e.originalEvent.target as HTMLElement;
      if (target?.closest?.(".ghost-village, .map-editor-ui, .hinterland-card")) return;
      if (target?.closest?.(".leaflet-marker-icon") && !target.closest(".hinterland-label")) { if (q.state.probe) q.onState({ ...q.state, probe: null }); return; }   // a marker selects its note as usual
      const [x, y] = fromLL(e.latlng);
      const px = map.latLngToContainerPoint(e.latlng);
      const near = q.vault.placedAt(q.space, q.cursor).find(({ n, place }) => populationKind(q.vault, n) === "settlement" && map.latLngToContainerPoint(toLL(place.x, place.y)).distanceTo(px) < 14);
      if (near) { q.onState({ ...q.state, probe: null }); q.onSelect(near.n.path); return; }
      q.onState({ ...q.state, probe: { space: q.space, x: round(x, 2), y: round(y, 2), population: q.state.probe?.population ?? 2500 } });
    };
    // preclick: fires before any layer's own click, so a click inside a region's area still probes
    map.on("preclick", click);
    return () => { map.off("preclick", click); };
  }, [handle]);

  if (!state.on) return null;
  const set = (s: Partial<HinterlandState>) => p.onState({ ...state, ...s });
  const title = state.probe ? "A town here?" : subject ? subject.title : null;
  const shortHa = mode === "terrain" && grid ? grid.shortHa : 0;
  const sizeType = (n: number) => (n >= 8000 ? "city" : n >= 1000 ? "town" : "village");

  return (
    <div className="map-editor-ui hinterland-card" data-testid="hinterland-card" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
      <div className="hc-head">
        <b>🌾 {title ?? "Hinterland"}</b>
        <button className="subtle mini" onClick={() => set({ on: false, probe: null })} aria-label="Close the hinterland">✕</button>
      </div>
      {!origin && <div className="muted">Select a settlement on this map, or click anywhere to ask what a town there would need.</div>}
      {state.probe && (
        <label className="hc-row">People
          <input type="number" min={0} step={500} value={state.probe.population} data-testid="probe-population" onChange={(e) => set({ probe: { ...state.probe!, population: Math.max(0, Number(e.target.value) || 0) } })} />
        </label>
      )}
      {origin && result && <>
        <div className="hc-row muted">{result.population.toLocaleString("en-US")} people · {result.modeWhy.replace(/^auto: /, "")}</div>
        <div className="seg small" role="group" aria-label="Ring mode">
          {(["auto", "circles", "terrain"] as const).map((m) => <button key={m} className={state.mode === m ? "on" : ""} onClick={() => set({ mode: m })} data-testid={`rings-${m}`}>{m === "auto" ? "Auto" : m === "circles" ? "Circles" : "Terrain"}</button>)}
        </div>
        <div className="hc-why muted" data-testid="rings-mode">{why}{mode === "terrain" && grid ? ` · ${round(grid.ms)} ms` : ""}</div>
        <div className="seg small" role="group" aria-label="Show">
          <button className={state.view === "use" ? "on" : ""} onClick={() => set({ view: "use" })}>Land use</button>
          <button className={state.view === "density" ? "on" : ""} onClick={() => set({ view: "density" })} data-testid="view-density">Density</button>
        </div>
        {!result.feasible ? <div className="hint">These farms can't feed anyone as set. Open the calculator to see why.</div> : (
          <table className="hc-legend" data-testid="hinterland-legend">
            <tbody>
              {RING_USES.map((u) => {
                const fill = grid?.uses.find((x) => x.use === u);
                const reach = mode === "terrain" && fill ? fill.reachKm : result.rings.find((r) => r.use === u)!.outerKm;
                return (
                  <tr key={u}>
                    <td><span className="dot" style={{ background: state.view === "density" ? densityColor(density![u]) : USE_COLORS[u] }} />{USE_LABELS[u]}</td>
                    <td>{state.view === "density" ? `${Math.round(density![u]).toLocaleString("en-US")}/km²` : formatHa(result.uses[u].value)}</td>
                    <td className="muted">{mode === "terrain" ? "to " : ""}{round(reach, reach < 2 ? 2 : 1)} km</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {grid?.atSea && <div className="hint" data-testid="hinterland-at-sea">This point is on water: a settlement here has no land of its own to farm.</div>}
        {shortHa > 0 && !grid?.atSea && <div className="hint" data-testid="hinterland-short">{formatHa(shortHa)} short within {round(grid!.radiusKm)} km: the land here can't carry this many people without imports or better yields.</div>}
        <div className="hc-toggles">
          <label><input type="checkbox" checked={state.walk} onChange={(e) => set({ walk: e.target.checked })} /> Walking limits</label>
          <label><input type="checkbox" checked={state.neighbours} onChange={(e) => set({ neighbours: e.target.checked })} /> Neighbours</label>
          <label><input type="checkbox" checked={state.villages} onChange={(e) => set({ villages: e.target.checked })} /> Villages</label>
        </div>
        {conts.length > 0 && <div className="hc-list" data-testid="hinterland-contention">
          {conts.slice(0, 4).map((c) => <div key={c.note}><span className="dot" style={{ background: "#ff6b6b" }} /><button className="linkish" onClick={() => p.onSelect(c.note)}>{c.title}</button> <span className="muted">overlaps by {formatHa(c.overlapHa)}</span></div>)}
        </div>}
        {plan && (plan.villages.length > 0 || plan.existing.length > 0) && <div className="hc-list" data-testid="hinterland-villages">
          <div className="muted">Farmers: about {plan.nearTown.population.toLocaleString("en-US")} live within walking distance{plan.villages.length ? `; ${plan.villages.length} suggested village${plan.villages.length > 1 ? "s" : ""} (◌) for the rest` : ""}{plan.existing.length ? `; ${plan.existing.map((e) => vault.get(e.note)?.title).join(", ")} already here` : ""}.</div>
          {plan.villages.slice(0, 5).map((v, i) => (
            <div key={i}>◌ about {v.population.toLocaleString("en-US")} people <button className="subtle mini" data-testid={i === 0 ? "keep-village" : undefined}
              onClick={() => p.onNewNote({ space, x: round(v.x, 2), y: round(v.y, 2), type: "village", folder: "Places", props: { population: v.population }, what: "a satellite village" })}>Keep</button></div>
          ))}
          {plan.villages.length > 5 && <div className="muted">and {plan.villages.length - 5} more on the map</div>}
        </div>}
        <div className="hc-actions">
          {subject && <button onClick={() => p.onOpenCalc(subject.path)}>Open in calculator</button>}
          {state.probe && <button className="primary" onClick={() => p.onNewNote({ space, x: state.probe!.x, y: state.probe!.y, type: sizeType(state.probe!.population), folder: "Places", props: { population: state.probe!.population }, what: "the settlement you probed" })} data-testid="keep-probe">Keep as a new {sizeType(state.probe.population)}</button>}
          {state.probe && <button onClick={() => set({ probe: null })}>Clear</button>}
          <button onClick={() => set({ fit: Date.now() })}>Zoom to it</button>
        </div>
      </>}
    </div>
  );
}
