/**
 * The Map panel's Languages layer (LANGUAGES.md §12.1): who speaks what where, at the date shown.
 * Areas are filled by language, by family, or in stripes as wide as each language's share; towns that
 * list their own languages get a ring. The legend names the colours and says what is spoken under the mouse.
 */
import { useEffect, useId, useMemo, useRef, useState } from "react";
import L from "leaflet";
import {
  arc, atlasAreas, isoglosses, labelPoint, languageArcs, languageIndex, languageProfile, speechCells, speechFills, speechPoints, themeKey, themeLabel, themeValues,
  type AtlasTheme, type AtlasValue, type Cursor, type LanguageProfile, type SpeechFill, type SpeechMode, type Vault,
} from "@worldbuilder/core";
import { Ico, Popover } from "../FilterBar.tsx";
import { fromLL, toLL, type MapHandle } from "../mapcoords.ts";
import { AtlasOptions } from "./AtlasControls.tsx";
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

const UNKNOWN = "#7a7f86", LINES = ["#ffffff", "#ffd166", "#8fd3ff", "#ff9e9e", "#b6f09c", "#e0b3ff"];
/** The same object as long as it says the same, so that nothing is redrawn while the date moves. */
function useSame<T>(x: T): T { const last = useRef<{ key: string; x: T } | null>(null), key = JSON.stringify(x); if (last.current?.key !== key) last.current = { key, x }; return last.current.x; }
/** A theme about a language that is gone shows nothing. */
/** Nor does one players get nothing for: they don't have the languages' words and sounds. */
const live = (vault: Vault, t: AtlasTheme) => (!vault.player || t.kind === "follow") && (t.kind !== "follow" || languageIndex(vault).byPath.has(t.of)) && (t.kind !== "change" || languageIndex(vault).byPath.has(t.lang));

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
  const theme = state.theme && live(vault, state.theme) ? state.theme : undefined, day = cursor === null ? null : Math.floor(cursor);
  const only = !theme && state.only && languageIndex(vault).byPath.has(state.only) ? state.only : undefined;

  // these stay the same objects between two dated changes, so playback doesn't redraw every frame
  const cells = speechCells(vault, space, cursor, role), points = speechPoints(vault, space, cursor, role);
  const fills = useMemo(() => speechFills(vault, cells, mode, only), [vault, version, cells, mode, only]);   // eslint-disable-line react-hooks/exhaustive-deps
  const common = useMemo(() => (theme || state.lines.length ? speechFills(vault, cells, "dominant") : []), [vault, version, cells, !!theme || state.lines.length > 0]);   // eslint-disable-line react-hooks/exhaustive-deps
  const lines = state.lines.filter((x) => live(vault, x));
  const values = useSame(useMemo(() => (theme ? [...themeValues(vault, theme, day)] : null), [vault, version, theme, day]));
  const lineValues = useSame(useMemo(() => lines.map((x) => [...themeValues(vault, x, day)]), [vault, version, state.lines, day]));   // eslint-disable-line react-hooks/exhaustive-deps
  const byLang = useMemo(() => (values ? new Map<string, AtlasValue>(values) : null), [values]);
  const areas = useMemo(() => (byLang ? atlasAreas(common, byLang) : null), [common, byLang]);
  const isos = useMemo(() => isoglosses(common, lineValues.map((x) => new Map(x))), [common, lineValues]);
  const arcs = useSame(useMemo(() => (state.arcs === "none" ? [] : languageArcs(vault, space, day, state.arcs)), [vault, version, space, day, state.arcs]));
  const rings = useMemo(() => points.flatMap((p) => { const f = speechFills(vault, [{ polys: [], langs: p.langs }], only ? "all" : theme && mode === "family" ? "dominant" : mode, only)[0]; return f ? [{ ...p, bands: f.bands }] : []; }), [vault, version, points, mode, only, !!theme]);   // eslint-disable-line react-hooks/exhaustive-deps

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
    if (areas) for (const a of areas) L.polygon(a.polys.map((poly) => poly.map((r) => r.map((q) => toLL(q[0], q[1])))), { renderer: l.svg, pane: "wbLangAreas", interactive: false, color: a.value?.color ?? UNKNOWN, weight: 1, opacity: 0.8, fillColor: a.value?.color ?? UNKNOWN, fillOpacity: a.value ? 0.65 : 0.25 }).addTo(l.group);
    else fills.forEach((f, i) => {
      const striped = !only && mode === "all" && (f.bands.length > 1 || f.bands[0].weight < 99.5);
      if (striped) defs.append(stripes(`${id}-${i}`, f));
      L.polygon(f.polys.map((poly) => poly.map((r) => r.map((q) => toLL(q[0], q[1])))), {
        renderer: l.svg, pane: "wbLangAreas", interactive: false, color: f.color, weight: 1.5, opacity: 0.95,
        fillColor: striped ? `url(#${id}-${i})` : f.color, fillOpacity: only ? 0.12 + 0.6 * (f.bands[0].weight / 100) : striped ? 0.75 : 0.65,
      }).addTo(l.group);
    });
    if (defs.childNodes.length) map.getPane("wbLangAreas")?.querySelector("svg")?.append(defs);
    return () => defs.remove();
  }, [map, fills, areas, mode, only, id]);

  // ---- lines where things change, and arrows between languages
  useEffect(() => {
    const l = layer.current;
    if (!l || !map) return;
    const g = L.layerGroup().addTo(map), draw = (pts: L.LatLng[] | L.LatLng[][], o: L.PolylineOptions) => L.polyline(pts, { renderer: l.svg, pane: "wbLangAreas", interactive: false, ...o }).addTo(g);
    for (const b of isos) {
      const pts = b.lines.map((x) => x.map((q) => toLL(q[0], q[1]))), width = 1.5 + 2 * b.themes.length;
      draw(pts, { color: "#000", weight: width + 3, opacity: 0.55 });
      // several at once: dashes of each colour in turn, on a line as wide as they are many
      b.themes.forEach((k, i) => draw(pts, { color: LINES[k % LINES.length], weight: width, opacity: 1, lineCap: "butt", ...(b.themes.length > 1 && { dashArray: `10 ${10 * (b.themes.length - 1)}`, dashOffset: String(-10 * i) }) }));
    }
    for (const a of arcs) {
      const pts = arc({ x: a.a[0], y: a.a[1] }, { x: a.b[0], y: a.b[1] }), end = pts[pts.length - 1], near = pts[pts.length - 3], mid = pts[pts.length >> 1], w = a.words ? Math.min(7, 1.5 + Math.sqrt(a.words)) : a.dialect ? 2 : 3, color = languageIndex(vault).byPath.get(a.from)?.color ?? "#fff", ll = pts.map((q) => toLL(q.x, q.y));
      draw(ll, { color: "#000", weight: w + 3, opacity: 0.5 });
      draw(ll, { color, weight: w, opacity: 1, ...(a.dialect && { dashArray: "7 6" }) });
      const put = (x: number, y: number, cls: string, html: string) => L.marker(toLL(x, y), { pane: "wbLangMarks", interactive: false, keyboard: false, icon: L.divIcon({ className: cls, html, iconSize: [0, 0] }) }).addTo(g);
      put(end.x, end.y, "lg-arrow", `<span style="color:${esc(color)};transform:translate(-50%,-50%) rotate(${(Math.atan2(end.y - near.y, end.x - near.x) * 180) / Math.PI}deg)">➤</span>`);
      const name = (p: string) => esc(vault.get(p)?.title ?? p);
      put(mid.x, mid.y, "lg-label lg-arc", `<span>${name(a.from)} → ${name(a.to)}${a.words ? `: ${a.words} word${a.words === 1 ? "" : "s"}` : ""}</span>`);
    }
    return () => { try { g.remove(); } catch { /* the map is gone already */ } };
  }, [map, isos, arcs, vault]);

  // ---- names and town rings
  useEffect(() => {
    const l = layer.current;
    if (!l || !map) return;
    l.top.clearLayers();
    if (state.labels && areas) for (const a of areas) for (const poly of a.polys) {
      const at = a.value && labelPoint({ kind: "area", polys: [poly] });
      if (at && widest([poly]) * 2 ** map.getZoom() >= a.value!.label.length * 6.5) L.marker(toLL(at[0], at[1]), { pane: "wbLangMarks", interactive: false, keyboard: false, icon: L.divIcon({ className: "lg-label", html: `<span>${esc(a.value!.label)}</span>`, iconSize: [0, 0] }) }).addTo(l.top);
    }
    if (state.labels && !areas) for (const f of fills) {
      const at = labelPoint({ kind: "area", polys: f.polys });
      if (!at) continue;
      const text = (only || mode !== "all" ? [f.note] : f.bands.slice(0, 3).map((b) => b.note)).map((n) => vault.get(n)?.title ?? n).join(" · ");
      if (widest(f.polys) * 2 ** map.getZoom() < text.length * 6.5) continue;   // it wouldn't fit in its area
      L.marker(toLL(at[0], at[1]), { pane: "wbLangMarks", interactive: false, keyboard: false, icon: L.divIcon({ className: "lg-label", html: `<span>${esc(text)}</span>`, iconSize: [0, 0] }) }).addTo(l.top);
    }
    if (state.towns) for (const r of rings) {
      let from = 0;
      const parts = r.bands.map((b) => { const s = `${byLang ? byLang.get(b.note)?.color ?? UNKNOWN : b.color} ${from}% ${from + b.weight}%`; from += b.weight; return s; });
      const m = L.marker(toLL(r.at[0], r.at[1]), { pane: "wbLangMarks", interactive: false, keyboard: false, icon: L.divIcon({ className: "lg-ring", html: "", iconSize: [26, 26] }) }).addTo(l.top);
      const el = m.getElement();
      if (el) { el.style.background = `conic-gradient(${[...parts, `#0006 ${from}% 100%`].join(", ")})`; el.dataset.testid = "language-ring"; el.dataset.note = r.note; }
    }
  }, [map, fills, areas, byLang, rings, state.labels, state.towns, mode, only, zoom, vault]);

  // ---- what is spoken under the mouse
  const [here, setHere] = useState<string | null>(null);
  const mouse = useRef<{ map: L.Map; space: string; at: L.LatLng } | null>(null);
  useEffect(() => {
    if (!map) return;
    let timer: number | undefined;
    const tell = () => {
      const m = mouse.current;
      if (!m || m.map !== map || m.space !== space) return setHere(null);
      const p = languageProfile(vault, vault.locality(space, fromLL(m.at), cursor)), v = byLang && p.native.length ? byLang.get(p.native[0].lang)?.label ?? "not known" : "";
      setHere([v, profileText(vault, p)].filter(Boolean).join(" · "));
    };
    const move = (e: L.LeafletMouseEvent) => {
      mouse.current = { map, space, at: e.latlng };
      timer ??= window.setTimeout(() => { timer = undefined; tell(); }, 80);
    };
    const out = () => { mouse.current = null; setHere(null); };
    timer = window.setTimeout(() => { timer = undefined; tell(); }, 80);   // the date or the map changed under it
    map.on("mousemove", move).on("mouseout", out);
    return () => { map.off("mousemove", move).off("mouseout", out); window.clearTimeout(timer); };
  }, [map, vault, version, space, cursor, byLang]);

  // ---- legend: everything on this map in this role, whatever is singled out
  const { byPath, familyColors } = languageIndex(vault);
  const legend = useMemo(() => {
    const w = new Map<string, number>(), family = mode === "family" && !only && !theme;
    const add = (langs: { lang: string; weight: number }[]) => { for (const x of langs) { const k = family ? byPath.get(x.lang)?.family ?? x.lang : x.lang; w.set(k, Math.max(w.get(k) ?? 0, x.weight)); } };
    for (const c of cells) add(c.langs);
    if (state.towns) for (const p of points) add(p.langs);
    return [...w].sort((a, b) => b[1] - a[1]).map(([path]) => ({ path, color: (family ? familyColors.get(path) : byPath.get(path)?.color) ?? "#888", family }));
  }, [cells, points, mode, only, !!theme, state.towns, byPath, familyColors]);
  // with a theme: each value and the languages that have it
  const told = useMemo(() => {
    if (!byLang) return null;
    const by = new Map<string, { value?: AtlasValue; langs: string[] }>();
    for (const x of legend) { const v = byLang.get(x.path), k = v?.key ?? ""; (by.get(k) ?? by.set(k, { value: v, langs: [] }).get(k)!).langs.push(vault.get(x.path)?.title ?? x.path); }
    return [...by.values()].sort((a, b) => Number(!a.value) - Number(!b.value) || (b.value?.percent ?? 0) - (a.value?.percent ?? 0) || (a.value?.root ?? "").localeCompare(b.value?.root ?? ""));
  }, [byLang, legend, vault]);
  return (
    <div className="lg-legend" data-testid="language-legend">
      <b>{theme ? themeLabel(vault, theme) : role === "native" ? "Languages" : `${ROLE_LABELS[role]} languages`}</b>
      {told?.map((x) => <div key={x.value?.key ?? ""} data-testid="atlas-value"><span className="dot" style={{ background: x.value?.color ?? UNKNOWN }} />{x.value?.label ?? "not known"}{x.value?.borrowed && " (borrowed)"} <span className="muted">{x.langs.join(", ")}</span></div>)}
      {legend.length === 0 && <div className="muted">None on this map at this date.</div>}
      {!told && legend.map((x) => {
        const inner = <><span className="dot" style={{ background: x.color }} />{vault.get(x.path)?.title ?? x.path}</>;
        return x.family ? <div key={x.path}>{inner}</div>
          : <button key={x.path} className={"linkish" + (only === x.path ? " on" : only ? " off" : "")} aria-pressed={only === x.path} title={only === x.path ? "Show every language again" : "Show only this language"} onClick={() => onChange({ ...state, only: only === x.path ? null : x.path })}>{inner}</button>;
      })}
      {only && !legend.some((x) => x.path === only) && <button className="linkish on" title="Show every language again" onClick={() => onChange({ ...state, only: null })}>{vault.get(only)!.title}: not here now ×</button>}
      {lines.map((x, i) => <div key={themeKey(x)} data-testid="atlas-line-key"><span className="lg-line-key" style={{ background: LINES[i % LINES.length] }} />{themeLabel(vault, x)}</div>)}
      {state.arcs !== "none" && !arcs.length && <div className="muted">No arrows to draw at this date.</div>}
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
export function LanguagesControl({ vault, version, cursor, state, onChange }: { vault: Vault; version: number; cursor: Cursor; state: LanguagesLayerState; onChange: (s: LanguagesLayerState) => void }) {
  void version;
  const set = (x: Partial<LanguagesLayerState>) => onChange({ ...state, ...x });
  const langs = [...languageIndex(vault).byPath.values()];
  return (
    <div className="links-ctl">
      <label className="toggle" title="Show which languages are spoken where, at the date shown"><input type="checkbox" checked={state.on} onChange={(e) => set({ on: e.target.checked })} data-testid="languages-on" /> <Ico i="🗣" l="Languages" /></label>
      <Popover label="" title="Language options">
        <div className="seg" role="group" aria-label="What the colours show">
          {MODES.map((m) => <button key={m.id} className={!state.only && !state.theme && state.mode === m.id ? "on" : ""} title={m.title} data-testid={`languages-${m.id}`} onClick={() => set({ mode: m.id, only: null, theme: null, on: true })}>{m.label}</button>)}
        </div>
        <label className="pick-row">Used as <select value={state.role} aria-label="Used as" data-testid="languages-role" onChange={(e) => set({ role: e.target.value as LanguagesLayerState["role"], on: true })}>
          {LAYER_ROLES.filter((r) => r !== "secret" || !vault.player).map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
        </select></label>
        <label className="pick-row">Only <select value={state.only ?? ""} aria-label="Only one language" data-testid="languages-only" onChange={(e) => set({ only: e.target.value || null, theme: null, on: true })}>
          <option value="">every language</option>
          {langs.map((l) => <option key={l.note.path} value={l.note.path}>{l.note.title}</option>)}
        </select></label>
        <label className="pick-row"><input type="checkbox" checked={state.labels} onChange={(e) => set({ labels: e.target.checked })} /> Names on areas</label>
        <label className="pick-row" title="Towns get a ring in the colours of the languages they list, or their region does"><input type="checkbox" checked={state.towns} onChange={(e) => set({ towns: e.target.checked })} /> Rings round towns</label>
        <AtlasOptions vault={vault} state={state} cursor={cursor} set={set} />
      </Popover>
    </div>
  );
}
