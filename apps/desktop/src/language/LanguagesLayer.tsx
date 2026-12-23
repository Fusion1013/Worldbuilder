/**
 * The Map panel's Languages layer (LANGUAGES.md §12.1): who speaks what where, at the date shown.
 * Areas are filled by language, by family, or in stripes as wide as each language's share; towns that
 * list their own languages get a ring. The legend names the colours and says what is spoken under the mouse.
 */
import { useEffect, useId, useMemo, useRef, useState } from "react";
import L from "leaflet";
import {
  labelPoint, languageIndex, languageProfile, speechCells, speechFills, speechPoints,
  type Cursor, type LanguageProfile, type SpeechFill, type SpeechMode, type Vault,
} from "@worldbuilder/core";
import { Popover } from "../FilterBar.tsx";
import { fromLL, toLL, type MapHandle } from "../mapcoords.ts";
import { LAYER_ROLES, ROLE_LABELS, type LanguagesLayerState } from "./layerState.ts";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const NS = "http://www.w3.org/2000/svg";
/** Width of one run of stripes, in screen pixels. */
const STRIPES = 26;
const MODES: { id: SpeechMode; label: string; title: string }[] = [
  { id: "dominant", label: "Commonest", title: "Each area in the colour of the language most people there speak" },
  { id: "all", label: "All", title: "Every language, in stripes as wide as its share; bare ground is people nothing is said about" },
  { id: "family", label: "Family", title: "Each area in the colour of the commonest language family" },
];

/** "Aldic 70% · Thessan 20%", then the other roles. */
export function profileText(vault: Vault, p: LanguageProfile): string {
  const name = (path: string) => vault.get(path)?.title ?? path;
  return [
    p.native.map((s) => `${name(s.lang)}${s.share === undefined ? "" : ` ${Math.round(s.weight)}%`}`).join(" · "),
    ...p.roles.map((r) => `${ROLE_LABELS[r.role].toLowerCase()}: ${r.spoken.map((s) => name(s.lang)).join(", ")}`),
  ].filter(Boolean).join(" · ");
}

export function LanguagesLayer({ vault, version, handle, space, cursor, state, onChange, onOpenPane }: {
  vault: Vault; version: number; handle: MapHandle | null; space: string; cursor: Cursor; state: LanguagesLayerState;
  onChange: (s: LanguagesLayerState) => void; onOpenPane: () => void;
}) {
  const map = handle?.map ?? null;
  const id = "lang" + useId().replace(/[^a-z0-9]/gi, "");
  const { mode, role } = state;
  const only = state.only && languageIndex(vault).byPath.has(state.only) ? state.only : undefined;

  // these stay the same objects between two dated changes, so playback doesn't redraw every frame
  const cells = speechCells(vault, space, cursor, role), points = speechPoints(vault, space, cursor, role);
  const fills = useMemo(() => speechFills(vault, cells, mode, only), [vault, version, cells, mode, only]);   // eslint-disable-line react-hooks/exhaustive-deps
  const rings = useMemo(() => points.flatMap((p) => { const f = speechFills(vault, [{ polys: [], langs: p.langs }], only ? "all" : mode, only)[0]; return f ? [{ ...p, bands: f.bands }] : []; }), [vault, version, points, mode, only]);   // eslint-disable-line react-hooks/exhaustive-deps

  const [zoom, setZoom] = useState(0);
  useEffect(() => {
    if (!map) return;
    const f = () => setZoom(map.getZoom());
    f();
    map.on("zoomend", f);
    return () => { map.off("zoomend", f); };
  }, [map]);

  // ---- areas: under markers and lines, over the map's own fills
  const layer = useRef<{ group: L.LayerGroup; svg: L.SVG; top: L.LayerGroup } | null>(null);
  useEffect(() => {
    if (!map) return;
    const pane = (name: string, z: number) => { const el = map.getPane(name) ?? map.createPane(name); el.style.zIndex = String(z); el.style.pointerEvents = "none"; return name; };
    const svg = L.svg({ pane: pane("wbLangAreas", 310), padding: 0.5 });
    pane("wbLangMarks", 445);
    layer.current = { group: L.layerGroup().addTo(map), svg, top: L.layerGroup().addTo(map) };
    return () => {
      const l = layer.current;
      layer.current = null;
      try { l?.group.remove(); l?.top.remove(); svg.remove(); } catch { /* the map is gone already */ }
    };
  }, [map]);

  useEffect(() => {
    const l = layer.current;
    if (!l || !map) return;
    l.group.clearLayers();
    const defs = document.createElementNS(NS, "defs");
    fills.forEach((f, i) => {
      const striped = !only && mode === "all" && (f.bands.length > 1 || f.bands[0].weight < 99.5);
      if (striped) defs.append(stripes(`${id}-${i}`, f));
      L.polygon(f.polys.map((poly) => poly.map((r) => r.map((q) => toLL(q[0], q[1])))), {
        renderer: l.svg, pane: "wbLangAreas", interactive: false, color: f.color, weight: 1.5, opacity: 0.95,
        fillColor: striped ? `url(#${id}-${i})` : f.color, fillOpacity: only ? 0.12 + 0.6 * (f.bands[0].weight / 100) : striped ? 0.75 : 0.65,
      }).addTo(l.group);
    });
    if (defs.childNodes.length) map.getPane("wbLangAreas")?.querySelector("svg")?.append(defs);
    return () => defs.remove();
  }, [map, fills, mode, only, id]);

  // ---- names and town rings
  useEffect(() => {
    const l = layer.current;
    if (!l || !map) return;
    l.top.clearLayers();
    if (state.labels) for (const f of fills) {
      const at = labelPoint({ kind: "area", polys: f.polys });
      if (!at) continue;
      const text = (only || mode !== "all" ? [f.note] : f.bands.slice(0, 3).map((b) => b.note)).map((n) => vault.get(n)?.title ?? n).join(" · ");
      if (widest(f.polys) * 2 ** map.getZoom() < text.length * 6.5) continue;   // it wouldn't fit in its area
      L.marker(toLL(at[0], at[1]), { pane: "wbLangMarks", interactive: false, keyboard: false, icon: L.divIcon({ className: "lg-label", html: `<span>${esc(text)}</span>`, iconSize: [0, 0] }) }).addTo(l.top);
    }
    if (state.towns) for (const r of rings) {
      let from = 0;
      const parts = r.bands.map((b) => { const s = `${b.color} ${from}% ${from + b.weight}%`; from += b.weight; return s; });
      const m = L.marker(toLL(r.at[0], r.at[1]), { pane: "wbLangMarks", interactive: false, keyboard: false, icon: L.divIcon({ className: "lg-ring", html: "", iconSize: [26, 26] }) }).addTo(l.top);
      const el = m.getElement();
      if (el) { el.style.background = `conic-gradient(${[...parts, `#0006 ${from}% 100%`].join(", ")})`; el.dataset.testid = "language-ring"; el.dataset.note = r.note; }
    }
  }, [map, fills, rings, state.labels, state.towns, mode, only, zoom, vault]);

  // ---- what is spoken under the mouse
  const [here, setHere] = useState<string | null>(null);
  const mouse = useRef<{ map: L.Map; space: string; at: L.LatLng } | null>(null);
  useEffect(() => {
    if (!map) return;
    let timer: number | undefined;
    const tell = () => { const m = mouse.current; setHere(m && m.map === map && m.space === space ? profileText(vault, languageProfile(vault, vault.locality(space, fromLL(m.at), cursor))) : null); };
    const move = (e: L.LeafletMouseEvent) => {
      mouse.current = { map, space, at: e.latlng };
      timer ??= window.setTimeout(() => { timer = undefined; tell(); }, 80);
    };
    const out = () => { mouse.current = null; setHere(null); };
    timer = window.setTimeout(() => { timer = undefined; tell(); }, 80);   // the date or the map changed under it
    map.on("mousemove", move).on("mouseout", out);
    return () => { map.off("mousemove", move).off("mouseout", out); window.clearTimeout(timer); };
  }, [map, vault, version, space, cursor]);

  // ---- legend: everything on this map in this role, whatever is singled out
  const { byPath, familyColors } = languageIndex(vault);
  const legend = useMemo(() => {
    const w = new Map<string, number>(), family = mode === "family" && !only;
    const add = (langs: { lang: string; weight: number }[]) => { for (const x of langs) { const k = family ? byPath.get(x.lang)?.family ?? x.lang : x.lang; w.set(k, Math.max(w.get(k) ?? 0, x.weight)); } };
    for (const c of cells) add(c.langs);
    if (state.towns) for (const p of points) add(p.langs);
    return [...w].sort((a, b) => b[1] - a[1]).map(([path]) => ({ path, color: (family ? familyColors.get(path) : byPath.get(path)?.color) ?? "#888", family }));
  }, [cells, points, mode, only, state.towns, byPath, familyColors]);
  return (
    <div className="lg-legend" data-testid="language-legend">
      <b>{role === "native" ? "Languages" : `${ROLE_LABELS[role]} languages`}</b>
      {legend.length === 0 && <div className="muted">None on this map at this date.</div>}
      {legend.map((x) => {
        const inner = <><span className="dot" style={{ background: x.color }} />{vault.get(x.path)?.title ?? x.path}</>;
        return x.family ? <div key={x.path}>{inner}</div>
          : <button key={x.path} className={"linkish" + (only === x.path ? " on" : only ? " off" : "")} aria-pressed={only === x.path} title={only === x.path ? "Show every language again" : "Show only this language"} onClick={() => onChange({ ...state, only: only === x.path ? null : x.path })}>{inner}</button>;
      })}
      {only && !legend.some((x) => x.path === only) && <button className="linkish on" title="Show every language again" onClick={() => onChange({ ...state, only: null })}>{vault.get(only)!.title}: not here now ×</button>}
      <div className="lg-here muted" data-testid="language-here">{here === null ? "Point at the map" : here || "Nothing known here"}</div>
      <button className="linkish small" onClick={onOpenPane}>All languages…</button>
    </div>
  );
}

const widest = (polys: SpeechFill["polys"]) => Math.max(0, ...polys.map((p) => { const xs = (p[0] ?? []).map((q) => q[0]); return Math.max(...xs) - Math.min(...xs); }));

/** Diagonal stripes, one band per language, as wide as its share. */
function stripes(id: string, f: SpeechFill): SVGPatternElement {
  const p = document.createElementNS(NS, "pattern");
  for (const [k, v] of Object.entries({ id, width: STRIPES, height: STRIPES, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" })) p.setAttribute(k, String(v));
  let x = 0;
  for (const b of f.bands) {
    const r = document.createElementNS(NS, "rect"), w = (b.weight / 100) * STRIPES;
    for (const [k, v] of Object.entries({ x, y: 0, width: w, height: STRIPES, fill: b.color })) r.setAttribute(k, String(v));
    p.append(r);
    x += w;
  }
  return p;
}

/** The map bar's switch and options. */
export function LanguagesControl({ vault, version, state, onChange }: { vault: Vault; version: number; state: LanguagesLayerState; onChange: (s: LanguagesLayerState) => void }) {
  void version;
  const set = (x: Partial<LanguagesLayerState>) => onChange({ ...state, ...x });
  const langs = [...languageIndex(vault).byPath.values()];
  return (
    <div className="links-ctl">
      <label className="toggle" title="Show which languages are spoken where, at the date shown"><input type="checkbox" checked={state.on} onChange={(e) => set({ on: e.target.checked })} data-testid="languages-on" /> Languages</label>
      <Popover label="" title="Language options">
        <div className="seg" role="group" aria-label="What the colours show">
          {MODES.map((m) => <button key={m.id} className={!state.only && state.mode === m.id ? "on" : ""} title={m.title} data-testid={`languages-${m.id}`} onClick={() => set({ mode: m.id, only: null, on: true })}>{m.label}</button>)}
        </div>
        <label className="pick-row">Used as <select value={state.role} aria-label="Used as" data-testid="languages-role" onChange={(e) => set({ role: e.target.value as LanguagesLayerState["role"], on: true })}>
          {LAYER_ROLES.filter((r) => r !== "secret" || !vault.player).map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
        </select></label>
        <label className="pick-row">Only <select value={state.only ?? ""} aria-label="Only one language" data-testid="languages-only" onChange={(e) => set({ only: e.target.value || null, on: true })}>
          <option value="">every language</option>
          {langs.map((l) => <option key={l.note.path} value={l.note.path}>{l.note.title}</option>)}
        </select></label>
        <label className="pick-row"><input type="checkbox" checked={state.labels} onChange={(e) => set({ labels: e.target.checked })} /> Names on areas</label>
        <label className="pick-row" title="Towns get a ring in the colours of the languages they list, or their region does"><input type="checkbox" checked={state.towns} onChange={(e) => set({ towns: e.target.checked })} /> Rings round towns</label>
      </Popover>
    </div>
  );
}
