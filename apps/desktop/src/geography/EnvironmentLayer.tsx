/**
 * The Map panel's Environment layer (GEOGRAPHY.md §9.2): the map coloured by an attribute, by how much is
 * known, or by how many kinds of things are found, at the date shown. Read off a grid of points, coarse
 * first and then finer, a little at a time so the map stays usable.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import {
  contours, gridFor, LocalityGrid, matchHere, pointIndex, taxonomyDepth, themeLegend, themeValue, type Cursor, type Locality, type Theme, type ThemeKey, type Vault,
} from "@worldbuilder/core";
import { Ico, Popover } from "../FilterBar.tsx";
import { fromLL, toLL, type MapHandle } from "../mapcoords.ts";
import { themeOf, type EnvironmentLayerState } from "./layerState.ts";

const PASSES = [3000, 24000], SLICE_MS = 10;
type Drawn = { grid: LocalityGrid; values: (string | number | undefined)[]; key: ThemeKey; theme: Theme };
const num = (v: number) => (Math.abs(v) >= 100 ? Math.round(v) : Math.round(v * 100) / 100).toLocaleString("en-US");
const said = (theme: Theme, key: ThemeKey, v: string | number | undefined) => v === undefined ? "not known" : theme.kind === "coverage" ? `${Math.round((v as number) * 100)}% known` : theme.kind === "richness" ? `${v} kind${v === 1 ? "" : "s"}` : typeof v === "number" ? `${num(v)}${key.unit ? ` ${key.unit}` : ""}` : v.replace(/-/g, " ");

export function EnvironmentLayer({ vault, version, handle, space, cursor, state, onChange }: {
  vault: Vault; version: number; handle: MapHandle | null; space: string; cursor: Cursor; state: EnvironmentLayerState; onChange: (s: EnvironmentLayerState) => void;
}) {
  const map = handle?.map ?? null, day = cursor === null ? null : Math.floor(cursor), theme = themeOf(vault, state), themeId = JSON.stringify(theme);
  const [drawn, setDrawn] = useState<Drawn | null>(null), [busy, setBusy] = useState(false);
  // grids are kept while only the theme changes; a run for a date that has passed is finished, so playback shows something
  const grids = useRef<{ key: string; grids: LocalityGrid[] }>({ key: "", grids: [] });
  useEffect(() => {
    const box = vault.spaceBounds(space);
    if (!box) { setDrawn(null); return; }
    const key = `${version}|${space}|${day}`;
    if (grids.current.key !== key) grids.current = { key, grids: PASSES.map((n) => new LocalityGrid(vault, space, day, gridFor(box, n))) };
    const gs = grids.current.grids;
    let pass = gs[1].complete ? 1 : 0, at = 0, values: Drawn["values"] = [], timer = 0;
    const step = () => {
      const g = gs[pass], until = performance.now() + SLICE_MS;
      g.run(SLICE_MS);
      while (at < g.done && performance.now() < until + SLICE_MS) { const l = g.cells[at++]!; values.push(state.landOnly && l.surface?.value === "water" ? undefined : themeValue(vault, theme, l)); }
      if (at >= g.cells.length) { setDrawn({ grid: g, values, key: themeLegend(vault, theme, values), theme }); pass++; at = 0; values = []; }
      if (pass < gs.length) timer = window.setTimeout(step, 0); else setBusy(false);
    };
    setBusy(true);
    timer = window.setTimeout(step, 0);
    return () => window.clearTimeout(timer);
  }, [vault, version, space, day, themeId, state.landOnly]);   // eslint-disable-line react-hooks/exhaustive-deps

  // ---- the picture: one pixel for each point of the grid
  const only = drawn?.key.rows?.some((r) => r.value === state.only) ? state.only : null;
  const url = useMemo(() => {
    if (!drawn) return null;
    const { w, h } = drawn.grid.grid, c = document.createElement("canvas"), g = c.getContext("2d")!;
    c.width = w; c.height = h;
    drawn.values.forEach((v, i) => { if (v === undefined || (only && v !== only)) return; g.fillStyle = drawn.key.color(v); g.fillRect(i % w, Math.floor(i / w), 1, 1); });
    return c.toDataURL();
  }, [drawn, only]);
  const lines = useMemo(() => (drawn && state.contours && theme.kind === "attr" && (drawn.key.classes?.length ?? 0) > 1 ? drawn.key.classes!.slice(1).map((k) => ({ at: k.from, lines: contours(drawn.grid.grid, (i) => drawn.values[i] as number | undefined, k.from) })) : []), [drawn, state.contours]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!map || !drawn || !url || !(map as any)._mapPane) return;
    const pane = map.getPane("wbEnvironment") ?? map.createPane("wbEnvironment");
    pane.style.zIndex = "305"; pane.style.pointerEvents = "none";
    const g = drawn.grid.grid, a = toLL(g.origin[0], g.origin[1]), b = toLL(g.origin[0] + g.w * g.cell[0], g.origin[1] + g.h * g.cell[1]);
    const group = L.layerGroup().addTo(map), svg = L.svg({ pane: "wbEnvironment", padding: 0.5 });
    L.imageOverlay(url, L.latLngBounds(a, b), { pane: "wbEnvironment", opacity: state.opacity, interactive: false, className: "env-picture" }).addTo(group);
    for (const l of lines) for (const line of l.lines) L.polyline(line.map((q) => toLL(q[0], q[1])), { renderer: svg, pane: "wbEnvironment", interactive: false, color: "#101418", weight: l.at === 0 ? 1.8 : 0.8, opacity: 0.6, smoothFactor: 1.5 }).addTo(group);
    return () => { try { group.remove(); svg.remove(); } catch { /* the map is gone already */ } };
  }, [map, drawn, url, lines, state.opacity]);

  // ---- what is under the mouse
  const [here, setHere] = useState<string | null>(null);
  useEffect(() => {
    if (!map) return;
    const move = (e: L.LeafletMouseEvent) => {
      if (!drawn) return setHere(null);
      const p = fromLL(e.latlng), i = pointIndex(drawn.grid.grid, p);
      if (i < 0) return setHere(null);
      const l: Locality = vault.locality(space, p, cursor), names = drawn.theme.kind === "richness" ? matchHere(vault, l).slice(0, 4).map((m) => vault.get(m.note)?.title).join(", ") : "";
      setHere(said(drawn.theme, drawn.key, themeValue(vault, drawn.theme, l)) + (names ? `: ${names}…` : ""));
    };
    const out = () => setHere(null);
    map.on("mousemove", move).on("mouseout", out);
    return () => { map.off("mousemove", move).off("mouseout", out); };
  }, [map, vault, version, space, cursor, drawn]);

  const key = drawn?.key;
  return (
    <div className="lg-legend env-legend" data-testid="environment-legend">
      <b>{key?.title ?? "Environment"}{key?.unit ? ` (${key.unit})` : ""}{busy && <span className="muted"> …</span>}</b>
      {key?.rows?.slice(0, 24).map((r) => (
        <button key={r.value} className={"linkish" + (only === r.value ? " on" : only ? " off" : "")} aria-pressed={only === r.value} data-testid="environment-value" title={only === r.value ? "Show every value again" : "Show only this"} onClick={() => onChange({ ...state, only: only === r.value ? null : r.value })}>
          <span className="env-swatch" style={{ background: r.color }} />{r.label} <span className="muted">{r.share < 0.01 ? "<1" : Math.round(r.share * 100)}%</span>
        </button>
      ))}
      {[...(key?.classes ?? [])].reverse().map((c) => <div key={c.from} data-testid="environment-class"><span className="env-swatch" style={{ background: c.color }} />{drawn!.theme.kind === "coverage" ? `${Math.round(c.from * 100)}–${Math.round(c.to * 100)}%` : `${num(c.from)}${c.to > c.from ? ` – ${num(c.to)}` : ""}`}</div>)}
      {key && !key.known && <div className="muted">Nothing on this map gives it.</div>}
      {!drawn && !busy && <div className="muted">This map has no bounds, so it can't be coloured.</div>}
      {key && key.known > 0 && key.known < 0.995 && <div className="muted">{Math.min(99, Math.max(1, Math.round((1 - key.known) * 100)))}% bare: not known{state.landOnly ? " or water" : ""}</div>}
      <div className="lg-here muted" data-testid="environment-here">{here ?? "Point at the map"}</div>
    </div>
  );
}

/** The map bar's switch and options. */
export function EnvironmentControl({ vault, version, state, onChange, onEdit }: { vault: Vault; version: number; state: EnvironmentLayerState; onChange: (s: EnvironmentLayerState) => void; onEdit?: () => void }) {
  void version;
  const set = (x: Partial<EnvironmentLayerState>) => onChange({ ...state, ...x }), theme = themeOf(vault, state), attrs = [...vault.environment.attributes.values()];
  const value = theme.kind === "attr" ? `a:${theme.attr}` : theme.kind, depth = theme.kind === "attr" ? taxonomyDepth(vault, theme.attr) : 1, isNumber = theme.kind === "attr" && vault.environment.attributes.get(theme.attr)?.type === "number";
  return (
    <div className="links-ctl">
      <label className="toggle" title="Colour the map by biome, climate, height… at the date shown"><input type="checkbox" checked={state.on} onChange={(e) => set({ on: e.target.checked })} data-testid="environment-on" /> <Ico i="🌿" l="Environment" /></label>
      <Popover label="" title="Environment options">
        <label className="pick-row">Show <select value={value} aria-label="What the colours show" data-testid="environment-theme" onChange={(e) => { const v = e.target.value; set({ on: true, only: null, theme: v.startsWith("a:") ? { kind: "attr", attr: v.slice(2) } : { kind: v as "coverage" | "richness" } }); }}>
          <optgroup label="Attributes">{attrs.map((a) => <option key={a.name} value={`a:${a.name}`}>{a.name}{a.secret ? " (GM)" : ""}</option>)}</optgroup>
          <optgroup label="The whole"><option value="coverage">how much is known</option><option value="richness">how many kinds are found</option></optgroup>
        </select></label>
        {depth > 1 && theme.kind === "attr" && <label className="pick-row">Tell apart <select value={theme.level ?? ""} aria-label="Detail" data-testid="environment-level" onChange={(e) => set({ only: null, theme: { kind: "attr", attr: theme.attr, ...(e.target.value !== "" && { level: Number(e.target.value) }) } })}>
          <option value="">every value</option>
          {Array.from({ length: depth - 1 }, (_, i) => <option key={i} value={i}>{i === 0 ? "only the main groups" : `${i + 1} levels`}</option>)}
        </select></label>}
        {isNumber && <label className="pick-row"><input type="checkbox" checked={state.contours} onChange={(e) => set({ contours: e.target.checked })} /> Contour lines</label>}
        <label className="pick-row"><input type="checkbox" checked={state.landOnly} onChange={(e) => set({ landOnly: e.target.checked })} /> Land only</label>
        <label className="pick-row">Strength <input type="range" min={0.2} max={1} step={0.05} value={state.opacity} aria-label="Strength" onChange={(e) => set({ opacity: Number(e.target.value) })} /></label>
        {onEdit && <button className="linkish" onClick={onEdit}>Attributes and rules…</button>}
      </Popover>
    </div>
  );
}
