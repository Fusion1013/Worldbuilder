/**
 * The board view (RELATIONS.md §5–6): a relation board in Auto mode. The notes in the board's scope
 * and their relations, laid out automatically (in a worker) with as few crossings as possible, drawn
 * as SVG cards. Drag a card to pin it; double-click to unpin. A saved board keeps its settings in its
 * note and its pins in its `.board.json`; the "All notes" board (no note) keeps them in the panel.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  BOARD_FILE_KEY, boardData, boardFileFor, boardSettings, CARDS, DEFAULT_BOARD, LAYOUTS, layoutGraphOf, writeBoardFile,
  type BoardData, type BoardEdge, type BoardNode, type BoardSettings, type Cursor, type LayoutResult, type Mutation, type Positions, type Vault, type XY,
} from "@worldbuilder/core";
import { colorOf } from "../mapstyle.ts";
import { freeName } from "../shapeedit.ts";
import { layoutAsync } from "./layoutClient.ts";

interface Props {
  vault: Vault;
  version: number;
  cursor: Cursor;
  /** The board note, or null for the "All notes" board. */
  boardPath: string | null;
  /** The "All notes" board's own settings and pins (kept with the panel). */
  local: Partial<BoardSettings> & { pins?: Positions };
  onLocal: (s: Partial<BoardSettings> & { pins?: Positions }) => void;
  selected: string | null;
  onSelect: (path: string) => void;
  run: (label: string, ms: Mutation[]) => Promise<boolean>;
  /** The filter bar's match (the "All notes" board only). */
  match?: ((n: import("@worldbuilder/core").NoteRecord) => boolean) | null;
  /** Open a board note in this panel (after Save as board). */
  onOpenBoard?: (path: string) => void;
}

type View = { x: number; y: number; k: number };
const SETTING_KEYS: Record<string, string> = { hideKinds: "hide-kinds", cardFields: "card-fields", valencePull: "valence-pull" };
const keyOf = (k: string) => SETTING_KEYS[k] ?? k;
const folderOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");

/** Where the line from c towards p leaves the box (w×h) centred on c. */
function exitPoint(c: XY, p: XY, w: number, h: number): XY {
  const dx = p.x - c.x, dy = p.y - c.y;
  if (!dx && !dy) return c;
  const s = Math.min(Math.abs(dx) > 1e-9 ? w / 2 / Math.abs(dx) : Infinity, Math.abs(dy) > 1e-9 ? h / 2 / Math.abs(dy) : Infinity);
  return { x: c.x + dx * Math.min(1, s), y: c.y + dy * Math.min(1, s) };
}

export function BoardView(p: Props) {
  const { vault, cursor, boardPath } = p;
  const note = boardPath ? vault.get(boardPath) : undefined;
  const saved = !!note;
  const settings: BoardSettings = useMemo(
    () => (note ? boardSettings(note) : { ...DEFAULT_BOARD, mentions: true, card: "compact", ...p.local, errors: [] }),
    [note, p.local],
  );
  const [expanded, setExpanded] = useState<string[]>([]);
  const data: BoardData = useMemo(() => boardData(vault, settings, cursor, expanded, p.match), [vault, p.version, settings, cursor, expanded, p.match]);   // eslint-disable-line react-hooks/exhaustive-deps
  const pins: Positions = useMemo(() => (boardPath ? boardFileFor(vault, boardPath).file.pins : p.local.pins ?? {}), [vault, p.version, boardPath, p.local.pins]);   // eslint-disable-line react-hooks/exhaustive-deps

  // ---- layout: in the worker, from the last positions, animated ----
  const [pos, setPos] = useState<Positions>({});
  const posRef = useRef(pos);
  posRef.current = pos;
  const [result, setResult] = useState<Omit<LayoutResult, "positions"> | null>(null);
  const chosen = useRef<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const fresh = useRef(true);
  const req = useRef(0);
  const anim = useRef(0);
  const graph = useMemo(() => layoutGraphOf(data), [data]);
  const shape = useMemo(() => JSON.stringify([graph, settings.layout, settings.valencePull, pins]), [graph, settings.layout, settings.valencePull, pins]);
  useEffect(() => {
    const id = ++req.current;
    const prev = fresh.current ? undefined : posRef.current;
    const layout = settings.layout === "auto" && !fresh.current && chosen.current ? chosen.current as BoardSettings["layout"] : settings.layout;
    void layoutAsync(graph, { layout, pins, previous: prev && Object.keys(prev).length ? prev : undefined, valencePull: settings.valencePull, seed: 1 }).then((r) => {
      if (id !== req.current) return;   // a newer layout is on its way
      chosen.current = r.layout;
      const { positions, ...rest } = r;
      setResult(rest);
      const from = posRef.current;
      const wasFresh = fresh.current;
      fresh.current = false;
      cancelAnimationFrame(anim.current);
      if (wasFresh || !Object.keys(from).length) { setPos(positions); needFit.current = true; return; }
      const t0 = performance.now();
      const step = () => {
        const f = Math.min(1, (performance.now() - t0) / 350), e = 1 - (1 - f) ** 3;
        const cur: Positions = {};
        for (const [k, q] of Object.entries(positions)) { const a = from[k] ?? q; cur[k] = { x: a.x + (q.x - a.x) * e, y: a.y + (q.y - a.y) * e }; }
        setPos(cur);
        if (f < 1) anim.current = requestAnimationFrame(step);
      };
      anim.current = requestAnimationFrame(step);
    });
  }, [shape, nonce]);   // eslint-disable-line react-hooks/exhaustive-deps

  // ---- view: pan, zoom, fit ----
  const svg = useRef<SVGSVGElement>(null);
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 1 });
  const viewRef = useRef(view);
  viewRef.current = view;
  const needFit = useRef(true);
  const fit = () => {
    const el = svg.current;
    const ps = data.nodes.map((n) => ({ n, q: posRef.current[n.id] })).filter((x) => x.q);
    if (!el || !ps.length) return;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const { n, q } of ps) { x0 = Math.min(x0, q.x - n.w / 2); x1 = Math.max(x1, q.x + n.w / 2); y0 = Math.min(y0, q.y - n.h / 2); y1 = Math.max(y1, q.y + n.h / 2); }
    const W = el.clientWidth, H = el.clientHeight;
    const k = Math.max(0.1, Math.min(1.6, Math.min(W / (x1 - x0 + 80), H / (y1 - y0 + 80))));
    setView({ k, x: W / 2 - ((x0 + x1) / 2) * k, y: H / 2 - ((y0 + y1) / 2) * k });
  };
  useEffect(() => { if (needFit.current && Object.keys(pos).length) { needFit.current = false; fit(); } });   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const el = svg.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect(), v = viewRef.current;
      const k = Math.max(0.1, Math.min(4, v.k * Math.exp(-e.deltaY * 0.0015)));
      const cx = e.clientX - r.left, cy = e.clientY - r.top;
      setView({ k, x: cx - ((cx - v.x) * k) / v.k, y: cy - ((cy - v.y) * k) / v.k });
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);

  // ---- writing: settings and pins ----
  const setSetting = async (patch: Partial<BoardSettings>, label: string) => {
    if (!note) { p.onLocal({ ...p.local, ...patch }); return; }
    const ms: Mutation[] = [];
    for (const [k, v] of Object.entries(patch)) {
      const key = keyOf(k);
      const def = (DEFAULT_BOARD as unknown as Record<string, unknown>)[k];
      const empty = v === undefined || v === "" || (Array.isArray(v) && !v.length) || v === def;
      ms.push(empty ? { kind: "deleteProperty", path: note.path, key } : { kind: "setProperty", path: note.path, key, value: v });
    }
    await p.run(`${label} on ${note.title}`, ms);
  };
  const writePins = async (next: Positions, label: string) => {
    if (!note) { p.onLocal({ ...p.local, pins: next }); return; }
    const cur = boardFileFor(vault, note.path);
    const text = writeBoardFile({ ...cur.file, pins: next });
    if (cur.path) { await p.run(`${label} on ${note.title}`, [{ kind: "setText", path: cur.path, text, baseText: vault.fileText(cur.path) }]); return; }
    const folder = folderOf(note.path);
    const name = freeName(vault, folder, note.title, ".board.json");
    await p.run(`${label} on ${note.title}`, [
      { kind: "create", path: folder ? `${folder}/${name}` : name, text },
      { kind: "setProperty", path: note.path, key: BOARD_FILE_KEY, value: `[[${name}]]` },
    ]);
  };
  const saveAsBoard = async () => {
    const name = freeName(vault, "Boards", "Board", ".md");
    const path = `Boards/${name}`;
    const props: Record<string, unknown> = { type: "board" };
    for (const [k, v] of Object.entries(settings)) {
      if (k === "errors" || k === "pins") continue;
      const def = (DEFAULT_BOARD as unknown as Record<string, unknown>)[k];
      if (v === undefined || v === "" || (Array.isArray(v) && !v.length) || JSON.stringify(v) === JSON.stringify(def)) continue;
      props[keyOf(k)] = v;
    }
    const fm = Object.entries(props).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join("\n");
    if (await p.run(`New board ${name.replace(/\.md$/, "")}`, [{ kind: "create", path, text: `---\n${fm}\n---\n# ${name.replace(/\.md$/, "")}\n` }])) p.onOpenBoard?.(path);
  };

  // ---- pointer: pan the background, drag cards (pins them) ----
  const [hover, setHover] = useState<string | null>(null);
  const [hoverEdge, setHoverEdge] = useState<BoardEdge | null>(null);
  const drag = useRef<{ kind: "pan" | "node"; id?: string; sx: number; sy: number; ox: number; oy: number; moved: boolean } | null>(null);
  const onDown = (e: React.PointerEvent, id?: string) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    if (id) { const q = posRef.current[id]; drag.current = { kind: "node", id, sx: e.clientX, sy: e.clientY, ox: q.x, oy: q.y, moved: false }; }
    else drag.current = { kind: "pan", sx: e.clientX, sy: e.clientY, ox: viewRef.current.x, oy: viewRef.current.y, moved: false };
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.sx, dy = e.clientY - d.sy;
    if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
    if (!d.moved) return;
    if (d.kind === "pan") setView({ ...viewRef.current, x: d.ox + dx, y: d.oy + dy });
    else { const k = viewRef.current.k; cancelAnimationFrame(anim.current); setPos({ ...posRef.current, [d.id!]: { x: d.ox + dx / k, y: d.oy + dy / k } }); }
  };
  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (d.kind === "node" && d.id) {
      if (d.moved) void writePins({ ...pins, [d.id]: posRef.current[d.id] }, `Pin ${data.nodes.find((n) => n.id === d.id)?.title ?? "a card"}`);
      else { const n = data.nodes.find((x) => x.id === d.id); if (n?.path) p.onSelect(n.path); }
    }
  };
  const unpin = (id: string) => { if (!pins[id]) return; const next = { ...pins }; delete next[id]; void writePins(next, `Unpin ${data.nodes.find((n) => n.id === id)?.title ?? "a card"}`); };

  // ---- what's highlighted ----
  const focus = hover ?? (p.selected && data.nodes.some((n) => n.id === p.selected) ? p.selected : null);
  const near = useMemo(() => {
    const s = new Set<string>();
    if (!focus) return s;
    s.add(focus);
    for (const e of data.edges) { if (e.from === focus) s.add(e.to); if (e.to === focus) s.add(e.from); }
    return s;
  }, [focus, data]);
  const nodeById = useMemo(() => new Map(data.nodes.map((n) => [n.id, n])), [data]);
  // parallel edges between the same pair fan out
  const fan = useMemo(() => {
    const groups = new Map<string, BoardEdge[]>();
    for (const e of data.edges) { const k = e.from < e.to ? `${e.from}\n${e.to}` : `${e.to}\n${e.from}`; (groups.get(k) ?? groups.set(k, []).get(k)!).push(e); }
    const out = new Map<string, number>();
    for (const list of groups.values()) list.forEach((e, i) => out.set(e.id, (i - (list.length - 1) / 2) * 30 * (e.from < e.to ? 1 : -1)));
    return out;
  }, [data]);

  const g = vault.relationGraph(data.at);
  const outsideOf = (id: string) => g.of(id).filter((r) => r.other.path && !nodeById.has(r.other.path) && r.rel.category !== "link").map((r) => r.other.path!);
  const kindsByCat = useMemo(() => {
    const m = new Map<string, { kind: string; label: string; count: number }[]>();
    for (const [kind, count] of data.kindCounts) {
      const k = g.kind(kind);
      const cat = kind === "mentions" ? "link" : k?.category ?? "other";
      (m.get(cat) ?? m.set(cat, []).get(cat)!).push({ kind, label: kind === "mentions" ? "mentions in text" : k?.auto ? `${k.label} (${kind})` : k?.label ?? kind, count });
    }
    return [...m].sort(([a], [b]) => a.localeCompare(b));
  }, [data, g]);
  const wanted = (kind: string) => (!settings.kinds.length || settings.kinds.includes(kind)) && !settings.hideKinds.includes(kind);
  const toggleKind = (kind: string) => {
    const on = wanted(kind);
    if (settings.kinds.length) void setSetting({ kinds: on ? settings.kinds.filter((k) => k !== kind) : [...settings.kinds, kind] }, `${on ? "Hide" : "Show"} ${kind}`);
    else void setSetting({ hideKinds: on ? [...settings.hideKinds, kind] : settings.hideKinds.filter((k) => k !== kind) }, `${on ? "Hide" : "Show"} ${kind}`);
  };
  const [scopeText, setScopeText] = useState(settings.scope);
  useEffect(() => setScopeText(settings.scope), [settings.scope]);
  const showLabels = settings.labels;
  const year = (t: number) => vault.calendars.format(t, "year");
  const pinCount = Object.keys(pins).filter((id) => nodeById.has(id)).length;

  // ---- drawing ----
  const edgeEls = data.edges.map((e) => {
    const a = pos[e.from], b = pos[e.to], na = nodeById.get(e.from), nb = nodeById.get(e.to);
    if (!a || !b || !na || !nb) return null;
    const off = fan.get(e.id) ?? 0;
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const c = { x: mx + (-(b.y - a.y) / len) * off, y: my + ((b.x - a.x) / len) * off };
    const s = exitPoint(a, c, na.w + 4, na.h + 4), t = exitPoint(b, c, nb.w + 8, nb.h + 8);
    const on = !focus || (near.has(e.from) && near.has(e.to) && (e.from === focus || e.to === focus));
    const color = e.color ?? "#adb5bd";
    const w = (e.width ?? (e.mention ? 0.8 : 1.6));
    const ang = Math.atan2(t.y - c.y, t.x - c.x), ah = 9;
    const label = [e.label, e.reasons.length ? e.reasons.join(", ") : ""].filter(Boolean).join(": ");
    const lx = 0.25 * s.x + 0.5 * c.x + 0.25 * t.x, ly = 0.25 * s.y + 0.5 * c.y + 0.25 * t.y;
    const showLabel = !e.mention && showLabels && (focus ? on : view.k > 0.55);
    return (
      <g key={e.id} className={"bv-edge" + (on ? "" : " dim") + (e.secret ? " secret" : "")} data-testid="board-edge"
        onPointerEnter={() => setHoverEdge(e)} onPointerLeave={() => setHoverEdge((h) => (h?.id === e.id ? null : h))}>
        <path d={`M${s.x},${s.y} Q${c.x},${c.y} ${t.x},${t.y}`} stroke="transparent" strokeWidth={12} fill="none" />
        <path d={`M${s.x},${s.y} Q${c.x},${c.y} ${t.x},${t.y}`} stroke={color} strokeWidth={w} fill="none" strokeDasharray={e.dash ? "7 5" : e.derived ? "2 4" : undefined} />
        {e.directed && !e.mention && <path d={`M${t.x},${t.y} L${t.x - ah * Math.cos(ang - 0.4)},${t.y - ah * Math.sin(ang - 0.4)} L${t.x - ah * Math.cos(ang + 0.4)},${t.y - ah * Math.sin(ang + 0.4)} Z`} fill={color} />}
        {showLabel && <text x={lx} y={ly} className="bv-edge-label" textAnchor="middle" dominantBaseline="middle" style={{ fill: color }}>{label}</text>}
      </g>
    );
  });
  const nodeEl = (n: BoardNode) => {
    const q = pos[n.id];
    if (!q) return null;
    const color = n.path ? colorOf(vault, n.type ?? "note") : "#6c757d";
    const on = !focus || near.has(n.id);
    const cls = "bv-node" + (on ? "" : " dim") + (n.absent ? " absent" : "") + (n.placeholder || n.missing ? " placeholder" : "") + (n.id === p.selected ? " selected" : "") + (pins[n.id] ? " pinned" : "");
    const x = q.x - n.w / 2, y = q.y - n.h / 2;
    const outsideBadge = n.outside > 0 && (
      <g className="bv-outside" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); setExpanded((x0) => [...new Set([...x0, ...outsideOf(n.id)])]); }}>
        <title>{n.outside} relation{n.outside > 1 ? "s" : ""} to notes not on this board: click to bring them in</title>
        <rect x={n.w - 14} y={-9} width={28} height={18} rx={9} />
        <text x={n.w} y={1} textAnchor="middle" dominantBaseline="middle">+{n.outside}</text>
      </g>
    );
    const common = {
      className: cls, transform: `translate(${x},${y})`, "data-testid": "board-node", "data-id": n.id,
      onPointerDown: (e: React.PointerEvent) => onDown(e, n.id),
      onDoubleClick: (e: React.MouseEvent) => { e.stopPropagation(); unpin(n.id); },
      onPointerEnter: () => setHover(n.id), onPointerLeave: () => setHover((h) => (h === n.id ? null : h)),
    };
    if (n.w < 100 || (settings.card === "compact") || (settings.card === "auto" && n.h <= 34)) {
      return (
        <g key={n.id} {...common}>
          <rect className="bv-hit" width={n.w} height={n.h} rx={6} />
          <circle cx={n.w / 2} cy={9} r={7} fill={color} />
          <text x={n.w / 2} y={27} textAnchor="middle" className="bv-compact-title">{n.title}</text>
          {n.secret && <text x={n.w / 2 + 10} y={6} className="bv-gm">GM</text>}
          {pins[n.id] && <text x={n.w / 2 - 16} y={13} className="bv-pin">📌</text>}
          {outsideBadge}
        </g>
      );
    }
    return (
      <g key={n.id} {...common}>
        <rect className="bv-card" width={n.w} height={n.h} rx={7} />
        <rect width={5} height={n.h} rx={2} fill={color} className="bv-stripe" />
        <text x={14} y={19} className="bv-title">{n.title}</text>
        {n.subtitle && <text x={14} y={34} className="bv-sub">{n.subtitle}</text>}
        {n.lines.map((l, i) => <text key={l.key} x={14} y={(n.subtitle ? 50 : 36) + i * 15} className="bv-line"><tspan className="bv-key">{l.key}</tspan> {l.text}</text>)}
        {n.secret && <g transform={`translate(${n.w - 30},6)`}><rect width={24} height={13} rx={3} className="bv-gm-bg" /><text x={12} y={10} textAnchor="middle" className="bv-gm">GM</text></g>}
        {pins[n.id] && <text x={n.w - (n.secret ? 46 : 18)} y={16} className="bv-pin"><title>Pinned: double-click to unpin</title>📌</text>}
        {outsideBadge}
      </g>
    );
  };

  const title = note ? note.title : "All notes";
  return (
    <div className="board-view graph-view" data-testid="board-view">
      <div className="table-bar">
        <strong className="bv-name">{title}</strong>
        <div className="bv-modes" role="group" aria-label="Board mode">
          <button className="on" aria-pressed="true" title="Cards laid out automatically">Auto</button>
          {(["Map", "Matrix", "Timeline"] as const).map((m) => <button key={m} disabled title={`${m} mode comes in a later phase (RELATIONS.md §7–8)`}>{m}</button>)}
        </div>
        <label>Layout <select value={settings.layout} onChange={(e) => { chosen.current = null; void setSetting({ layout: e.target.value as BoardSettings["layout"] }, "Change the layout"); }} data-testid="board-layout">
          {LAYOUTS.map((l) => <option key={l} value={l}>{l === "auto" ? `auto${result && settings.layout === "auto" ? ` (${result.layout})` : ""}` : l}</option>)}
        </select></label>
        <label>Cards <select value={settings.card} onChange={(e) => void setSetting({ card: e.target.value as BoardSettings["card"] }, "Change the cards")}>
          {CARDS.map((c) => <option key={c} value={c}>{c}</option>)}
        </select></label>
        <span className="muted" data-testid="board-stats">
          {data.nodes.length} notes, {data.edges.length} relations{data.capped ? " (the best connected)" : ""}
          {result ? ` · ${result.score.crossings} crossing${result.score.crossings === 1 ? "" : "s"}, ${result.score.edgeOverlaps} under cards` : ""}
          {data.at !== null ? ` · ${settings.time ? "frozen at" : "in"} ${year(data.at)}` : " · timeless"}
        </span>
        <div className="spacer" />
        <button onClick={() => { fresh.current = true; chosen.current = null; setNonce((x) => x + 1); }} title="Lay the board out again from scratch (pinned cards stay)">Re-layout</button>
        <button disabled={!pinCount} onClick={() => void writePins({}, "Unpin every card")} title="Unpin every card">Unpin all{pinCount ? ` (${pinCount})` : ""}</button>
        <button onClick={fit}>Fit</button>
        {!saved && <button onClick={() => void saveAsBoard()} title="Save these settings as a board note in Boards/">Save as board</button>}
      </div>
      <div className="bv-body">
        <aside className="bv-side" data-testid="board-side">
          <label className="bv-scope">Scope
            <input value={scopeText} placeholder="every note (a query, e.g. tag:preia)" onChange={(e) => setScopeText(e.target.value)}
              onBlur={() => { if (scopeText !== settings.scope) void setSetting({ scope: scopeText.trim() }, "Change the scope"); }}
              onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} data-testid="board-scope" />
          </label>
          {data.scopeError && <div className="bv-error">Scope: {data.scopeError}</div>}
          {settings.errors.map((er) => <div key={er} className="bv-error">{er}</div>)}
          {expanded.length > 0 && <div className="muted bv-expanded">{expanded.length} brought in <button className="linkish" onClick={() => setExpanded([])}>clear</button></div>}
          <h4>Relations</h4>
          {kindsByCat.length === 0 && <div className="muted">No relations between these notes.</div>}
          {kindsByCat.map(([cat, list]) => (
            <div key={cat} className="bv-cat">
              <div className="bv-cat-name"><span className="rel-dot" style={{ background: vault.relations.categories.get(cat)?.color ?? "#8b949e" }} />{vault.relations.categories.get(cat)?.label ?? (cat === "link" ? "Links" : cat)}</div>
              {list.map((k) => (
                <label key={k.kind} className="chk"><input type="checkbox" checked={wanted(k.kind)} onChange={() => toggleKind(k.kind)} data-testid={"board-kind-" + k.kind} /> {k.label} <span className="muted">{k.count}</span></label>
              ))}
            </div>
          ))}
          <h4>Show</h4>
          <label className="chk"><input type="checkbox" checked={settings.labels} onChange={(e) => void setSetting({ labels: e.target.checked }, "Relation labels")} /> Relation labels</label>
          <label className="chk"><input type="checkbox" checked={settings.mentions} onChange={(e) => void setSetting({ mentions: e.target.checked }, "Mentions in text")} /> Mentions in text</label>
          <label className="chk"><input type="checkbox" checked={settings.placeholders} onChange={(e) => void setSetting({ placeholders: e.target.checked }, "Placeholders")} /> People without notes</label>
          <label className="chk"><input type="checkbox" checked={settings.isolated} onChange={(e) => void setSetting({ isolated: e.target.checked }, "Unrelated notes")} /> Unrelated notes</label>
          <label className="chk" title="Notes that don't exist at the date stay, faded"><input type="checkbox" checked={settings.ghosts} onChange={(e) => void setSetting({ ghosts: e.target.checked }, "Ghosts")} /> Ghosts</label>
          <label className="chk" title="Network layout: allies closer, enemies further apart"><input type="checkbox" checked={settings.valencePull} onChange={(e) => void setSetting({ valencePull: e.target.checked }, "Pull allies together")} /> Pull allies together</label>
          {note && <div className="muted small bv-help">Settings are this board's note properties; pins are in its <code>.board.json</code>.</div>}
        </aside>
        <div className="graph-wrap">
          <svg ref={svg} className="bv-svg" onPointerDown={(e) => onDown(e)} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} role="img" aria-label={`Relation board: ${title}`}>
            <g transform={`translate(${view.x},${view.y}) scale(${view.k})`}>
              <g className="bv-edges">{edgeEls}</g>
              <g className="bv-nodes">{data.nodes.map(nodeEl)}</g>
            </g>
          </svg>
          {data.nodes.length === 0 && <div className="bv-empty muted">Nothing to show{data.at !== null ? " at this date" : ""}. Widen the scope, turn on more relation kinds, or show unrelated notes.</div>}
          {hoverEdge && (
            <div className="graph-hover bv-tip" data-testid="board-tip">
              <b>{nodeById.get(hoverEdge.from)?.title}</b> {hoverEdge.label} <b>{nodeById.get(hoverEdge.to)?.title}</b>
              {hoverEdge.reasons.length > 0 && <div>Reasons: {hoverEdge.reasons.join(", ")}</div>}
              {hoverEdge.valence !== undefined && <div className="muted">Valence {hoverEdge.valence > 0 ? "+" : ""}{hoverEdge.valence}</div>}
              {hoverEdge.rel?.since !== undefined && <div className="muted">From {year(hoverEdge.rel.since)}{hoverEdge.rel.until !== undefined ? ` to ${year(hoverEdge.rel.until)}` : ""}</div>}
              {hoverEdge.rel && <div className="muted">{hoverEdge.rel.sources.map((s) => s.kind === "property" ? `${s.key} in ${vault.get(s.path)?.title}` : s.kind === "note" ? vault.get(s.path)?.title : "derived").join("; ")}</div>}
              {hoverEdge.secret && <span className="gm">GM</span>}
            </div>
          )}
          {!hoverEdge && hover && nodeById.get(hover) && (
            <div className="graph-hover">{nodeById.get(hover)!.title} <span className="muted">{nodeById.get(hover)!.subtitle}</span></div>
          )}
        </div>
      </div>
    </div>
  );
}
