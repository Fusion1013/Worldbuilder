/**
 * The relationship graph (design §10.4): notes as nodes, their links at the time cursor as
 * edges, labelled with the schema's relation ("ruled by"). A small force layout on a canvas:
 * drag the background to pan, wheel to zoom, drag a node to pin it, click to open it.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { Cursor, NoteRecord, Vault } from "@worldbuilder/core";
import { colorOf } from "./mapstyle.ts";

interface Props {
  vault: Vault;
  version: number;
  cursor: Cursor;
  match: ((n: NoteRecord) => boolean) | null;
  selected: string | null;
  onSelect: (path: string) => void;
}

export interface GraphEdge { a: string; b: string; label: string; kind: "property" | "body" }
export interface GraphData { nodes: NoteRecord[]; edges: GraphEdge[]; capped: boolean }

const MAX_NODES = 700;
const NO_GRAPH = new Set(["map", "calendar"]);

/** The notes and links to draw: links that hold at the cursor, between notes both shown. */
export function graphData(vault: Vault, cursor: Cursor, match: Props["match"], opts: { body: boolean; onlyNow: boolean; isolated: boolean }): GraphData {
  let nodes = [...vault.notes.values()].filter((n) => !NO_GRAPH.has(n.type) && (!match || match(n)) && (!opts.onlyNow || cursor === null || vault.time.exists(n, cursor)));
  const ids = new Set(nodes.map((n) => n.path));
  const edges: GraphEdge[] = [];
  const seen = new Map<string, GraphEdge>();
  for (const n of nodes) {
    for (const l of vault.time.linksAt(n, cursor)) {
      if (l.embed) continue;
      const body = l.source === "body";
      if (body && !opts.body) continue;
      const t = vault.resolve(l.target);
      if (!t || t === n.path || !ids.has(t)) continue;
      const key = body ? "" : l.source.slice("property:".length).split("@")[0];
      const f = key ? vault.schemas.field(n.type, key) : undefined;
      const label = body ? "mentions" : f?.relation ?? key;
      const pair = n.path < t ? `${n.path}\n${t}` : `${t}\n${n.path}`;
      const prev = seen.get(pair);
      if (prev) {
        // a property link says more than a mention; keep one edge per pair
        if (prev.kind === "body" && !body) Object.assign(prev, { a: n.path, b: t, label, kind: "property" });
        else if (!body && prev.kind === "property" && !prev.label.split(" / ").includes(label)) prev.label += ` / ${label}`;
        continue;
      }
      const e: GraphEdge = { a: n.path, b: t, label, kind: body ? "body" : "property" };
      seen.set(pair, e); edges.push(e);
    }
  }
  if (!opts.isolated) {
    const linked = new Set(edges.flatMap((e) => [e.a, e.b]));
    nodes = nodes.filter((n) => linked.has(n.path));
  }
  let capped = false;
  if (nodes.length > MAX_NODES) {
    // keep the best connected
    const deg = new Map<string, number>();
    for (const e of edges) { deg.set(e.a, (deg.get(e.a) ?? 0) + 1); deg.set(e.b, (deg.get(e.b) ?? 0) + 1); }
    nodes = nodes.sort((a, b) => (deg.get(b.path) ?? 0) - (deg.get(a.path) ?? 0)).slice(0, MAX_NODES);
    const keep = new Set(nodes.map((n) => n.path));
    edges.splice(0, edges.length, ...edges.filter((e) => keep.has(e.a) && keep.has(e.b)));
    capped = true;
  }
  return { nodes, edges, capped };
}

type Pos = { x: number; y: number; vx: number; vy: number; pinned?: boolean };

export function GraphView(p: Props) {
  const { vault, cursor } = p;
  const [body, setBody] = useState(true);
  const [onlyNow, setOnlyNow] = useState(true);
  const [isolated, setIsolated] = useState(false);
  const [labels, setLabels] = useState(true);
  const [hover, setHover] = useState<string | null>(null);
  const data = useMemo(() => graphData(vault, cursor, p.match, { body, onlyNow, isolated }), [vault, p.version, cursor, p.match, body, onlyNow, isolated]);
  const canvas = useRef<HTMLCanvasElement>(null);
  const pos = useRef(new Map<string, Pos>());
  const view = useRef({ x: 0, y: 0, k: 1 });
  const heat = useRef(1);
  const draw = useRef<() => void>(() => {});
  const hoverRef = useRef<string | null>(null);
  hoverRef.current = hover;
  const selRef = useRef(p.selected);
  selRef.current = p.selected;

  const deg = useMemo(() => {
    const d = new Map<string, number>();
    for (const e of data.edges) { d.set(e.a, (d.get(e.a) ?? 0) + 1); d.set(e.b, (d.get(e.b) ?? 0) + 1); }
    return d;
  }, [data]);
  const radius = (path: string) => 4 + Math.min(10, Math.sqrt(deg.get(path) ?? 0) * 2);
  const types = useMemo(() => {
    const c = new Map<string, number>();
    for (const n of data.nodes) c.set(n.type || "note", (c.get(n.type || "note") ?? 0) + 1);
    return [...c].sort((a, b) => b[1] - a[1]);
  }, [data]);

  // new nodes start next to a neighbour already placed, or on a ring
  useEffect(() => {
    const P = pos.current;
    const nbr = new Map<string, string[]>();
    for (const e of data.edges) { (nbr.get(e.a) ?? nbr.set(e.a, []).get(e.a)!).push(e.b); (nbr.get(e.b) ?? nbr.set(e.b, []).get(e.b)!).push(e.a); }
    let i = 0;
    for (const n of data.nodes) {
      if (P.has(n.path)) continue;
      const near = nbr.get(n.path)?.map((x) => P.get(x)).find(Boolean);
      const a = i++ * 2.39996, r = 30 + 9 * Math.sqrt(P.size + i);
      P.set(n.path, near ? { x: near.x + (Math.random() - 0.5) * 40, y: near.y + (Math.random() - 0.5) * 40, vx: 0, vy: 0 } : { x: Math.cos(a) * r, y: Math.sin(a) * r, vx: 0, vy: 0 });
    }
    heat.current = Math.max(heat.current, i ? 1 : 0.3);
  }, [data]);

  // the simulation and drawing
  useEffect(() => {
    const cv = canvas.current!;
    const ctx = cv.getContext("2d")!;
    const P = pos.current;
    const ids = data.nodes.map((n) => n.path);
    const byPath = new Map(data.nodes.map((n) => [n.path, n]));
    const color = new Map(data.nodes.map((n) => [n.path, colorOf(vault, n.type)]));
    let raf = 0;
    const step = () => {
      const alpha = heat.current;
      if (alpha < 0.005) return;
      const pts = ids.map((id) => P.get(id)!).filter(Boolean);
      // repulsion (grid-bucketed: only nearby nodes push hard; far ones are ignored)
      const cell = 120, grid = new Map<string, Pos[]>();
      for (const q of pts) { const k = `${Math.floor(q.x / cell)},${Math.floor(q.y / cell)}`; (grid.get(k) ?? grid.set(k, []).get(k)!).push(q); }
      for (const q of pts) {
        const gx = Math.floor(q.x / cell), gy = Math.floor(q.y / cell);
        for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
          for (const o of grid.get(`${gx + dx},${gy + dy}`) ?? []) {
            if (o === q) continue;
            let x = q.x - o.x, y = q.y - o.y, d2 = x * x + y * y;
            if (d2 < 0.01) { x = Math.random() - 0.5; y = Math.random() - 0.5; d2 = 0.5; }
            if (d2 > cell * cell) continue;
            const f = (900 / d2) * alpha;
            q.vx += x * f * 0.05; q.vy += y * f * 0.05;
          }
        }
        // gentle pull to the centre
        q.vx -= q.x * 0.002 * alpha; q.vy -= q.y * 0.002 * alpha;
      }
      for (const e of data.edges) {
        const a = P.get(e.a), b = P.get(e.b);
        if (!a || !b) continue;
        const x = b.x - a.x, y = b.y - a.y, d = Math.sqrt(x * x + y * y) || 1;
        const f = ((d - 70) / d) * 0.04 * alpha;
        a.vx += x * f; a.vy += y * f; b.vx -= x * f; b.vy -= y * f;
      }
      for (const q of pts) {
        if (q.pinned) { q.vx = q.vy = 0; continue; }
        q.vx *= 0.6; q.vy *= 0.6;
        q.x += Math.max(-20, Math.min(20, q.vx)); q.y += Math.max(-20, Math.min(20, q.vy));
      }
      heat.current *= 0.985;
    };
    const paint = () => {
      const dpr = window.devicePixelRatio || 1;
      const w = cv.clientWidth, h = cv.clientHeight;
      if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
      const v = view.current;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      ctx.translate(w / 2 + v.x, h / 2 + v.y);
      ctx.scale(v.k, v.k);
      const focus = hoverRef.current ?? selRef.current;
      const near = new Set<string>();
      if (focus) { near.add(focus); for (const e of data.edges) { if (e.a === focus) near.add(e.b); if (e.b === focus) near.add(e.a); } }
      // edges
      for (const e of data.edges) {
        const a = P.get(e.a), b = P.get(e.b);
        if (!a || !b) continue;
        const on = !focus || (near.has(e.a) && near.has(e.b) && (e.a === focus || e.b === focus));
        ctx.globalAlpha = on ? (e.kind === "body" ? 0.45 : 0.8) : 0.08;
        ctx.strokeStyle = e.kind === "body" ? "#8b949e" : "#c9d1d9";
        ctx.lineWidth = (e.kind === "body" ? 0.8 : 1.4) / v.k;
        ctx.setLineDash(e.kind === "body" ? [3 / v.k, 3 / v.k] : []);
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
        // arrowhead for property links (a → b)
        if (e.kind === "property" && on) {
          const x = b.x - a.x, y = b.y - a.y, d = Math.hypot(x, y) || 1, r = radius(e.b) + 2;
          const tx = b.x - (x / d) * r, ty = b.y - (y / d) * r, s = 6 / v.k;
          ctx.setLineDash([]);
          ctx.beginPath(); ctx.moveTo(tx, ty);
          ctx.lineTo(tx - (x / d) * s - (y / d) * s * 0.5, ty - (y / d) * s + (x / d) * s * 0.5);
          ctx.lineTo(tx - (x / d) * s + (y / d) * s * 0.5, ty - (y / d) * s - (x / d) * s * 0.5);
          ctx.closePath(); ctx.fillStyle = ctx.strokeStyle; ctx.fill();
        }
      }
      ctx.setLineDash([]);
      // edge labels: around the focused note, or everywhere when zoomed in
      if (labels) {
        ctx.font = `${11 / v.k}px system-ui, sans-serif`;
        ctx.textAlign = "center"; ctx.textBaseline = "middle";
        for (const e of data.edges) {
          if (e.kind === "body") continue;
          const show = focus ? e.a === focus || e.b === focus : v.k > 2.4;
          if (!show) continue;
          const a = P.get(e.a), b = P.get(e.b);
          if (!a || !b) continue;
          const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
          ctx.globalAlpha = 0.95;
          const tw = ctx.measureText(e.label).width;
          ctx.fillStyle = "#16191dd0"; ctx.fillRect(mx - tw / 2 - 3 / v.k, my - 7 / v.k, tw + 6 / v.k, 14 / v.k);
          ctx.fillStyle = "#e0b25c"; ctx.fillText(e.label, mx, my);
        }
      }
      // nodes
      for (const id of ids) {
        const q = P.get(id);
        if (!q) continue;
        const r = radius(id);
        const dim = focus && !near.has(id);
        const absent = cursor !== null && !vault.time.exists(byPath.get(id)!, cursor);
        ctx.globalAlpha = dim ? 0.18 : absent ? 0.45 : 1;
        ctx.beginPath(); ctx.arc(q.x, q.y, r, 0, Math.PI * 2);
        ctx.fillStyle = color.get(id)!; ctx.fill();
        if (id === selRef.current || id === hoverRef.current) { ctx.lineWidth = 2.5 / v.k; ctx.strokeStyle = "#e0b25c"; ctx.stroke(); }
        else { ctx.lineWidth = 1 / v.k; ctx.strokeStyle = "#16191d"; ctx.stroke(); }
      }
      // names: big nodes, the focus and its neighbours, or all when zoomed in
      ctx.font = `${12 / v.k}px system-ui, sans-serif`;
      ctx.textAlign = "center"; ctx.textBaseline = "top";
      for (const id of ids) {
        const q = P.get(id);
        if (!q) continue;
        const r = radius(id);
        const show = focus ? near.has(id) : v.k > 1.1 || r >= 9;
        if (!show) continue;
        ctx.globalAlpha = 1;
        const t = byPath.get(id)!.title;
        ctx.lineWidth = 3 / v.k; ctx.strokeStyle = "#16191d"; ctx.strokeText(t, q.x, q.y + r + 2 / v.k);
        ctx.fillStyle = "#e6e8ea"; ctx.fillText(t, q.x, q.y + r + 2 / v.k);
      }
      ctx.globalAlpha = 1;
    };
    draw.current = paint;
    const loop = () => { step(); paint(); raf = requestAnimationFrame(loop); };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [data, vault, cursor, labels]);   // eslint-disable-line react-hooks/exhaustive-deps

  // pointer: pan, zoom, drag nodes, hover and click
  useEffect(() => {
    const cv = canvas.current!;
    const toWorld = (cx: number, cy: number) => {
      const r = cv.getBoundingClientRect(), v = view.current;
      return { x: (cx - r.left - r.width / 2 - v.x) / v.k, y: (cy - r.top - r.height / 2 - v.y) / v.k };
    };
    const hit = (cx: number, cy: number) => {
      const w = toWorld(cx, cy);
      let best: string | null = null, bd = Infinity;
      for (const n of data.nodes) {
        const q = pos.current.get(n.path);
        if (!q) continue;
        const d = Math.hypot(q.x - w.x, q.y - w.y), r = radius(n.path) + 3 / view.current.k;
        if (d < r && d < bd) { bd = d; best = n.path; }
      }
      return best;
    };
    let drag: { kind: "pan" | "node"; id?: string; sx: number; sy: number; ox: number; oy: number; moved: boolean } | null = null;
    const down = (e: PointerEvent) => {
      const id = hit(e.clientX, e.clientY);
      cv.setPointerCapture(e.pointerId);
      if (id) { const q = pos.current.get(id)!; drag = { kind: "node", id, sx: e.clientX, sy: e.clientY, ox: q.x, oy: q.y, moved: false }; }
      else drag = { kind: "pan", sx: e.clientX, sy: e.clientY, ox: view.current.x, oy: view.current.y, moved: false };
    };
    const move = (e: PointerEvent) => {
      if (!drag) { const h = hit(e.clientX, e.clientY); if (h !== hoverRef.current) setHover(h); cv.style.cursor = h ? "pointer" : "grab"; return; }
      const dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
      if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
      if (drag.kind === "pan") { view.current.x = drag.ox + dx; view.current.y = drag.oy + dy; }
      else { const q = pos.current.get(drag.id!)!; q.x = drag.ox + dx / view.current.k; q.y = drag.oy + dy / view.current.k; q.pinned = true; heat.current = Math.max(heat.current, 0.3); }
    };
    const up = (e: PointerEvent) => {
      if (drag && !drag.moved) {
        if (drag.kind === "node") p.onSelect(drag.id!);
      }
      drag = null;
      try { cv.releasePointerCapture(e.pointerId); } catch { /* already released */ }
    };
    const dbl = (e: MouseEvent) => { const id = hit(e.clientX, e.clientY); if (id) { const q = pos.current.get(id)!; q.pinned = false; heat.current = Math.max(heat.current, 0.3); } };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = cv.getBoundingClientRect(), v = view.current;
      const k = Math.max(0.15, Math.min(6, v.k * Math.exp(-e.deltaY * 0.0015)));
      const cx = e.clientX - r.left - r.width / 2, cy = e.clientY - r.top - r.height / 2;
      v.x = cx - ((cx - v.x) * k) / v.k; v.y = cy - ((cy - v.y) * k) / v.k; v.k = k;
    };
    const leave = () => setHover(null);
    cv.addEventListener("pointerdown", down); cv.addEventListener("pointermove", move); cv.addEventListener("pointerup", up);
    cv.addEventListener("dblclick", dbl); cv.addEventListener("wheel", wheel, { passive: false }); cv.addEventListener("pointerleave", leave);
    return () => {
      cv.removeEventListener("pointerdown", down); cv.removeEventListener("pointermove", move); cv.removeEventListener("pointerup", up);
      cv.removeEventListener("dblclick", dbl); cv.removeEventListener("wheel", wheel); cv.removeEventListener("pointerleave", leave);
    };
  }, [data, p.onSelect]);   // eslint-disable-line react-hooks/exhaustive-deps

  const fit = () => {
    const cv = canvas.current!;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const n of data.nodes) { const q = pos.current.get(n.path); if (!q) continue; x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x); y1 = Math.max(y1, q.y); }
    if (!Number.isFinite(x0)) return;
    const k = Math.max(0.15, Math.min(3, Math.min(cv.clientWidth / (x1 - x0 + 80), cv.clientHeight / (y1 - y0 + 80))));
    view.current = { k, x: -((x0 + x1) / 2) * k, y: -((y0 + y1) / 2) * k };
  };
  // fit once the first layout has settled a little
  const fitted = useRef(false);
  useEffect(() => { if (fitted.current || !data.nodes.length) return; const t = setTimeout(() => { fit(); fitted.current = true; }, 900); return () => clearTimeout(t); }, [data]);   // eslint-disable-line react-hooks/exhaustive-deps
  // the selected note: bring it into view
  useEffect(() => {
    const q = p.selected ? pos.current.get(p.selected) : undefined;
    const cv = canvas.current;
    if (!q || !cv) return;
    const v = view.current, sx = q.x * v.k + v.x, sy = q.y * v.k + v.y;
    if (Math.abs(sx) > cv.clientWidth / 2 - 40 || Math.abs(sy) > cv.clientHeight / 2 - 40) { v.x = -q.x * v.k; v.y = -q.y * v.k; }
  }, [p.selected]);

  return (
    <div className="graph-view" data-testid="graph-view">
      <div className="table-bar">
        <span className="muted" data-testid="graph-count">{data.nodes.length} notes, {data.edges.length} links{data.capped ? ` (the ${MAX_NODES} best connected)` : ""}{cursor !== null ? ` at ${vault.calendars.format(Math.floor(cursor))}` : ""}</span>
        <label className="chk"><input type="checkbox" checked={body} onChange={(e) => setBody(e.target.checked)} /> Mentions in text</label>
        {cursor !== null && <label className="chk"><input type="checkbox" checked={onlyNow} onChange={(e) => setOnlyNow(e.target.checked)} /> Only what exists then</label>}
        <label className="chk"><input type="checkbox" checked={isolated} onChange={(e) => setIsolated(e.target.checked)} /> Unlinked notes</label>
        <label className="chk"><input type="checkbox" checked={labels} onChange={(e) => setLabels(e.target.checked)} /> Relation labels</label>
        <div className="spacer" />
        <button onClick={() => { for (const q of pos.current.values()) q.pinned = false; heat.current = 1; }} title="Unpin every note and lay the graph out again">Re-layout</button>
        <button onClick={fit}>Fit</button>
      </div>
      <div className="graph-wrap">
        <canvas ref={canvas} className="graph-canvas" aria-label="Relationship graph" role="img" />
        <details className="graph-legend">
          <summary>Legend</summary>
          {types.slice(0, 16).map(([t, c]) => <div key={t}><span className="dot" style={{ background: colorOf(vault, t) }} />{t} <span className="muted">{c}</span></div>)}
          <div className="muted small">— property link (arrow points to the target) · ┄ mention in text<br />Hover or select a note to see its relations. Drag a note to pin it; double-click to unpin.</div>
        </details>
        {hover && <div className="graph-hover">{vault.get(hover)?.title} <span className="muted">{vault.get(hover)?.type}</span></div>}
      </div>
    </div>
  );
}
