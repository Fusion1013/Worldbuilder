/**
 * The board view (RELATIONS.md §5–6): a relation board in Auto mode. The notes in the board's scope
 * and their relations, laid out automatically (in a worker) with as few crossings as possible, drawn
 * as SVG cards. Drag a card to pin it; double-click to unpin. A saved board keeps its settings in its
 * note and its pins in its `.board.json`; the "All notes" board (no note) keeps them in the panel.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AXES, BOARD_FILE_KEY, boardData, boardFileFor, boardSettings, CARDS, DEFAULT_BOARD, kinPlan, LAYOUTS, layoutGraphOf, parseKinLine, writeBoardFile,
  bandPath, bandsOf, cosmologyBoard, hullPath, LEVELS, portalLine, valenceColor,
  type BoardData, type BoardEdge, type BoardFile, type BoardNode, type BoardSettings, type Cursor, type LayoutResult, type Mutation, type Positions, type Vault, type XY,
} from "@worldbuilder/core";
import { KnownEditor, PerspectivePicker } from "./Known.tsx";
import { BoardExport } from "./BoardExport.tsx";
import { KinshipPanel, SuccessionPanel } from "./Kin.tsx";
import { Matrix } from "./Matrix.tsx";
import { RelTimeline } from "./RelTimeline.tsx";
import { colorOf } from "../mapstyle.ts";
import { PORTAL_STATES, StateMark } from "../planes/Portals.tsx";
import { freeName } from "../shapeedit.ts";
import { layoutAsync } from "./layoutClient.ts";
import { BoardMap, boardMapInfo } from "./BoardMap.tsx";

/** The "All notes" board's own settings, pins and folds (kept with the panel). */
export type LocalBoard = Partial<BoardSettings> & { pins?: Positions; collapsed?: string[] };

interface Props {
  vault: Vault;
  version: number;
  cursor: Cursor;
  /** The board note, or null for the "All notes" board. */
  boardPath: string | null;
  /** The "All notes" board's own settings and pins (kept with the panel). */
  local: LocalBoard;
  onLocal: (s: LocalBoard) => void;
  selected: string | null;
  onSelect: (path: string) => void;
  run: (label: string, ms: Mutation[]) => Promise<boolean>;
  /** The filter bar's match (the "All notes" board only). */
  match?: ((n: import("@worldbuilder/core").NoteRecord) => boolean) | null;
  /** The filter's button, for the panel's bar. */
  filterControl?: React.ReactNode;
  /** Open a board note in this panel (after Save as board). */
  onOpenBoard?: (path: string) => void;
  /** The players' window: the chart alone, with nothing to change. */
  viewer?: boolean;
  /** While previewing as players: no settings that only the GM has. */
  readOnly?: boolean;
  /** Who players are, for the players' version of an export. */
  lens?: import("@worldbuilder/core").Lens;
  /** Map mode: give a note its own marker. Left out while previewing as players: then the map is read-only. */
  onPlace?: (path: string, space: string, x: number, y: number) => void;
}

type View = { x: number; y: number; k: number };
const SETTING_KEYS: Record<string, string> = { hideKinds: "hide-kinds", cardFields: "card-fields", valencePull: "valence-pull", hideStories: "hide-stories", ringBy: "ring-by", ringOrder: "ring-order", ringSort: "ring-sort", ringBeside: "ring-beside" };
const keyOf = (k: string) => SETTING_KEYS[k] ?? k;
const folderOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");

/** A soft colour for a house, the same every time. */
function hueOf(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return h % 360;
}

/** Where the line from c towards p leaves the box (w×h) centred on c. */
function exitPoint(c: XY, p: XY, w: number, h: number): XY {
  const dx = p.x - c.x, dy = p.y - c.y;
  if (!dx && !dy) return c;
  const s = Math.min(Math.abs(dx) > 1e-9 ? w / 2 / Math.abs(dx) : Infinity, Math.abs(dy) > 1e-9 ? h / 2 / Math.abs(dy) : Infinity);
  return { x: c.x + dx * Math.min(1, s), y: c.y + dy * Math.min(1, s) };
}

/** An event in a sentence or two: its `summary`, or the start of its text. */
function summaryOf(vault: Vault, path: string): string {
  const n = vault.get(path);
  const s = typeof n?.data.summary === "string" ? n.data.summary : (n?.text ?? "").replace(/^---\n[\s\S]*?\n---\n/, "").split(/\n\s*\n/).map((x) => x.trim()).find((x) => x && !/^[#>|`!-]/.test(x)) ?? "";
  const t = s.replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1").replace(/[*_`]/g, "");
  return t.length > 260 ? t.slice(0, 257).replace(/\s+\S*$/, "") + "…" : t;
}

export function BoardView(p: Props) {
  const { vault, cursor, boardPath } = p;
  const note = boardPath ? vault.get(boardPath) : undefined;
  const saved = !!note;
  const settings: BoardSettings = useMemo(
    () => (note ? boardSettings(note) : { ...DEFAULT_BOARD, card: "compact", ...p.local, errors: [] }),
    [note, p.local],
  );
  const [expanded, setExpanded] = useState<string[]>([]);
  const boardFile: BoardFile | null = useMemo(() => (boardPath ? boardFileFor(vault, boardPath).file : null), [vault, p.version, boardPath]);   // eslint-disable-line react-hooks/exhaustive-deps
  const pins: Positions = useMemo(() => (boardFile ? boardFile.pins : p.local.pins ?? {}), [boardFile, p.local.pins]);
  const collapsedKey = (boardFile ? boardFile.collapsed ?? [] : p.local.collapsed ?? []).join("\n");
  const collapsed = useMemo(() => (collapsedKey ? collapsedKey.split("\n") : []), [collapsedKey]);
  const data: BoardData = useMemo(() => boardData(vault, settings, cursor, expanded, p.match, collapsed), [vault, p.version, settings, cursor, expanded, p.match, collapsed]);   // eslint-disable-line react-hooks/exhaustive-deps

  // ---- layout: in the worker, from the last positions, animated ----
  const onMap = settings.mode === "map";
  /** Cards and lines, laid out here; not the map, the matrix or the timeline. */
  const chart = settings.mode === "auto" || settings.mode === "free";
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
  const yearDays = vault.calendars.default.meanYear;
  const shape = useMemo(() => JSON.stringify([graph, yearDays, settings.layout, settings.valencePull, settings.axis, settings.copies, data.center, pins]), [graph, yearDays, settings.layout, settings.valencePull, settings.axis, settings.copies, data.center, pins]);
  const about = [data.center, settings.level, settings.scope].join("\n"), around = useRef(about);
  if (around.current !== about) { around.current = about; fresh.current = true; chosen.current = null; }   // another picture: lay out and fit from scratch
  useEffect(() => {
    if (!chart) { fresh.current = true; return; }   // laid out (and fitted) again when it comes back
    const id = ++req.current;
    const prev = fresh.current ? undefined : posRef.current;
    const layout = settings.layout === "auto" && !fresh.current && chosen.current ? chosen.current as BoardSettings["layout"] : settings.layout;
    void layoutAsync(graph, { layout, pins, previous: prev && Object.keys(prev).length ? prev : undefined, valencePull: settings.valencePull, yearDays, axis: settings.axis, copies: settings.copies, center: data.center, seed: 1 }).then((r) => {
      if (id !== req.current) return;   // a newer layout is on its way
      chosen.current = r.layout;
      const { positions, ...rest } = r;
      setResult(rest);
      const from = posRef.current;
      const wasFresh = fresh.current;
      if (around.current === about) fresh.current = false;   // else this was for the picture before: the next one is still to be fitted
      cancelAnimationFrame(anim.current);
      if (wasFresh || !Object.keys(from).length) { setPos(positions); needFit.current = true; return; }
      // family lines are routed for the final positions: no in-between frames
      if (r.routes) { setPos(positions); return; }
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
  }, [shape, nonce, chart]);   // eslint-disable-line react-hooks/exhaustive-deps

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
  const writeFile = async (patch: Partial<BoardFile>, label: string) => {
    if (!note) { p.onLocal({ ...p.local, ...patch }); return; }
    const cur = boardFileFor(vault, note.path);
    const text = writeBoardFile({ ...cur.file, ...patch });
    if (cur.path) { await p.run(`${label} on ${note.title}`, [{ kind: "setText", path: cur.path, text, baseText: vault.fileText(cur.path) }]); return; }
    const folder = folderOf(note.path);
    const name = freeName(vault, folder, note.title, ".board.json");
    await p.run(`${label} on ${note.title}`, [
      { kind: "create", path: folder ? `${folder}/${name}` : name, text },
      { kind: "setProperty", path: note.path, key: BOARD_FILE_KEY, value: `[[${name}]]` },
    ]);
  };
  const writePins = (next: Positions, label: string) => writeFile({ pins: next }, label);
  const toggleFold = (id: string) => {
    const t = nodeById.get(id)?.title ?? "a card";
    const on = collapsed.includes(id);
    void writeFile({ collapsed: on ? collapsed.filter((x) => x !== id) : [...collapsed, id] }, `${on ? "Unfold" : "Fold"} ${t}'s descendants`);
  };
  const cosmology = useMemo(() => (saved || p.viewer ? null : cosmologyBoard(vault)), [vault, p.version, saved, p.viewer]);   // eslint-disable-line react-hooks/exhaustive-deps
  const saveAsBoard = async () => {
    const name = freeName(vault, "Boards", cosmology && settings.layout === "rings" && settings.scope === cosmology.scope ? "Cosmology" : "Board", ".md");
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
  const [story, setStory] = useState<string | null>(null);
  const [edgeId, setEdgeId] = useState<string | null>(null);
  const allEdges = useMemo(() => [...data.edges, ...data.ghosts], [data]);
  const picked = edgeId ? allEdges.find((e) => e.id === edgeId) ?? null : null;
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
      if (d.moved && p.viewer) setPos({ ...posRef.current });
      else if (d.moved) void writePins({ ...pins, [d.id]: posRef.current[d.id] }, `Pin ${data.nodes.find((n) => n.id === d.id)?.title ?? "a card"}`);
      else { const n = data.nodes.find((x) => x.id === d.id); if (n?.path) p.onSelect(n.path); }
    }
  };
  const unpin = (id: string) => { if (!pins[id]) return; const next = { ...pins }; delete next[id]; void writePins(next, `Unpin ${data.nodes.find((n) => n.id === id)?.title ?? "a card"}`); };

  // ---- what's highlighted ----
  // the note in the middle fades nothing: everything shown is there because of it
  const focus = hover ?? (p.selected && p.selected !== data.center && data.nodes.some((n) => n.id === p.selected) ? p.selected : null);
  const [trail, setTrail] = useState<string[] | null>(null);
  const [heir, setHeir] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  /** The people a kinship runs through stay lit until something is pointed at. */
  const lit = trail && !hover && trail.some((id) => data.nodes.some((n) => n.id === id)) ? trail : null;
  const steps = useMemo(() => new Set((lit ?? []).slice(1).flatMap((b, i) => [`${lit![i]}\n${b}`, `${b}\n${lit![i]}`])), [lit]);
  const lights = (e: BoardEdge) => (lit ? steps.has(`${e.from}\n${e.to}`) && (e.role === "descent" || e.role === "union" || !data.family) : !focus || (near.has(e.from) && near.has(e.to) && (e.from === focus || e.to === focus)));
  const near = useMemo(() => {
    if (lit) return new Set(lit);
    const s = new Set<string>();
    if (!focus) return s;
    s.add(focus);
    for (const e of allEdges) { if (e.from === focus) s.add(e.to); if (e.to === focus) s.add(e.from); }
    return s;
  }, [focus, allEdges, lit]);
  const nodeById = useMemo(() => new Map(data.nodes.map((n) => [n.id, n])), [data]);
  // parallel edges between the same pair fan out
  const fan = useMemo(() => {
    const groups = new Map<string, BoardEdge[]>();
    for (const e of allEdges) { if (e.role === "band") continue; const k = e.from < e.to ? `${e.from}\n${e.to}` : `${e.to}\n${e.from}`; (groups.get(k) ?? groups.set(k, []).get(k)!).push(e); }
    const out = new Map<string, number>();
    for (const list of groups.values()) list.forEach((e, i) => out.set(e.id, (i - (list.length - 1) / 2) * 30 * (e.from < e.to ? 1 : -1)));
    return out;
  }, [allEdges]);

  const g = vault.relationGraph(data.at, data.perspective);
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

  // ---- family boards ----
  const fam = result?.family;
  const routes = result?.routes;
  const dragging = drag.current?.kind === "node" && drag.current.moved ? drag.current.id : undefined;
  /** A child's place among its parents' children (1, 2, ...), where there is more than one. */
  const birthNo = useMemo(() => {
    const m = new Map<string, number>();
    for (const u of fam?.unions ?? []) if (u.children.length > 1) u.children.forEach((c, i) => m.set(c, i + 1));
    return m;
  }, [fam]);
  const hasKids = useMemo(() => new Set(data.edges.filter((e) => e.role === "descent").map((e) => e.from)), [data]);
  const hulls = useMemo(() => {
    if (!fam || settings.axis !== "generations") return [];
    const rows = new Map<number, { n: BoardNode; q: XY }[]>();
    for (const n of data.nodes) { const q = pos[n.id]; if (q) (rows.get(Math.round(q.y)) ?? rows.set(Math.round(q.y), []).get(Math.round(q.y))!).push({ n, q }); }
    const out: { key: string; id: string; title: string; x0: number; x1: number; y0: number; y1: number }[] = [];
    for (const list of rows.values()) {
      list.sort((a, b) => a.q.x - b.q.x);
      let run: typeof list = [];
      const flush = () => {
        const g = run[0]?.n.group;
        if (g) out.push({
          key: `${g.id}@${Math.round(run[0].q.y)}@${Math.round(run[0].q.x)}`, id: g.id, title: g.title,
          x0: Math.min(...run.map((r) => r.q.x - r.n.w / 2)) - 10, x1: Math.max(...run.map((r) => r.q.x + r.n.w / 2)) + 10,
          y0: Math.min(...run.map((r) => r.q.y - r.n.h / 2)) - 18, y1: Math.max(...run.map((r) => r.q.y + r.n.h / 2)) + 8,
        });
        run = [];
      };
      for (const it of list) { if (run.length && run[0].n.group?.id !== it.n.group?.id) flush(); run.push(it); }
      flush();
    }
    return out;
  }, [fam, settings.axis, data, pos]);
  const ticks = useMemo(() => {
    const t = fam?.time;
    if (!t) return [];
    const ys = data.nodes.map((n) => pos[n.id]?.y).filter((y): y is number => y !== undefined);
    if (!ys.length) return [];
    const yearNo = (day: number) => Number(/-?\d+/.exec(vault.calendars.format(day, "year"))?.[0] ?? NaN);
    const first = yearNo(t.t0 + (Math.min(...ys) - 60) / t.pxPerDay), last = yearNo(t.t0 + (Math.max(...ys) + 60) / t.pxPerDay);
    if (!Number.isFinite(first) || !Number.isFinite(last)) return [];
    const step = t.pxPerDay * vault.calendars.default.meanYear * 10 > 60 ? 10 : 25;
    const out: { y: number; label: string }[] = [];
    for (let Y = Math.ceil(first / step) * step; Y <= last && out.length < 200; Y += step) {
      const d = vault.calendars.parse(String(Y));
      if (d && typeof d === "object" && "from" in d) out.push({ y: ((d as { from: number }).from - t.t0) * t.pxPerDay, label: String(Y) });
    }
    return out;
  }, [fam, data, pos, vault]);
  const xRange = useMemo(() => {
    const xs = data.nodes.flatMap((n) => (pos[n.id] ? [pos[n.id].x - n.w / 2, pos[n.id].x + n.w / 2] : []));
    return xs.length ? [Math.min(...xs) - 40, Math.max(...xs) + 40] : [0, 0];
  }, [data, pos]);
  const goTo = (id: string) => {
    const q = posRef.current[id], el = svg.current;
    if (!q || !el) return;
    const k = viewRef.current.k;
    setView({ k, x: el.clientWidth / 2 - q.x * k, y: el.clientHeight / 2 - q.y * k });
  };

  // ---- adding relatives: "+c Elmira ♀ 1375" on the selected person ----
  const [kinText, setKinText] = useState("");
  const kinInput = useRef<HTMLInputElement>(null);
  const person = p.selected && nodeById.get(p.selected)?.path && data.family ? nodeById.get(p.selected)! : null;
  const kin = useMemo(() => {
    if (!person?.path || !kinText.trim()) return null;
    const e = parseKinLine(kinText);
    if ("error" in e) return { error: e.error };
    return kinPlan(vault, person.path, e, { cursor });
  }, [kinText, person, vault, p.version, cursor]);   // eslint-disable-line react-hooks/exhaustive-deps
  const addKin = async () => {
    if (!kin || "error" in kin && kin.error || !("mutations" in kin)) return;
    if (await p.run(kin.creates ? `Add ${kin.title}` : `Link ${kin.title}`, kin.mutations)) setKinText("");
  };
  const startKin = (prefix: string) => { setKinText(prefix + " "); requestAnimationFrame(() => kinInput.current?.focus()); };

  // ---- drawing ----
  const orderMarks: React.ReactNode[] = [];
  const marked = new Set<string>();
  const feeling = settings.colors === "feeling";
  const ghostIds = useMemo(() => new Set(data.ghosts.map((e) => e.id)), [data]);
  const edgeProps = (e: BoardEdge) => ({
    "data-testid": ghostIds.has(e.id) ? "board-claim" : "board-edge", "data-id": e.id,
    onPointerEnter: () => setHoverEdge(e), onPointerLeave: () => setHoverEdge((h) => (h?.id === e.id ? null : h)),
    ...(p.viewer || p.readOnly || e.mention ? {} : { onPointerDown: (ev: React.PointerEvent) => ev.stopPropagation(), onClick: () => setEdgeId((x) => (x === e.id ? null : e.id)) }),
  });
  const bands = useMemo(() => bandsOf(data), [data]);
  const ringName = new Map(data.rings?.map((r) => [r.ring, r.label]));
  const edgeEls = allEdges.map((e) => {
    if (e.role === "band") return null;   // drawn round the cards it names
    const portal = e.state && portalLine(e.state);
    const ghost = ghostIds.has(e.id);
    const a = pos[e.from], b = pos[e.to], na = nodeById.get(e.from), nb = nodeById.get(e.to);
    if (!a || !b || !na || !nb) return null;
    if (fam && e.derived) return null;   // siblings are the bar; derived lines only add noise
    const route = routes?.[e.id];
    if (route && route.length > 1 && dragging !== e.from && dragging !== e.to) {
      const on = lights(e);
      const d = "M" + route.map((q) => `${q.x},${q.y}`).join(" L");
      const color = feeling && e.valence !== undefined ? valenceColor(e.valence) : e.role === "descent" ? "#8b949e" : e.color ?? "#adb5bd";
      const end = route[route.length - 1];
      if (e.role === "descent" && birthNo.has(e.to) && !marked.has(e.to)) {
        marked.add(e.to);
        orderMarks.push(<text key={"o" + e.to} x={end.x + 4} y={end.y - 5} className="bv-order">{birthNo.get(e.to)}</text>);
      }
      return (
        <g key={e.id} className={"bv-edge routed" + (on ? "" : " dim") + (e.secret ? " secret" : "") + (e.ended ? " ended" : "") + (e.id === edgeId ? " picked" : "")} {...edgeProps(e)}>
          <path d={d} stroke="transparent" strokeWidth={10} fill="none" />
          <path d={d} stroke={color} strokeWidth={e.role === "descent" ? 1.4 : 2} fill="none" strokeLinejoin="round" strokeDasharray={e.unionKind === "affair" ? "6 4" : e.unionKind === "betrothal" ? "2 3" : undefined} />
        </g>
      );
    }
    const off = fan.get(e.id) ?? 0;
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const c = { x: mx + (-(b.y - a.y) / len) * off, y: my + ((b.x - a.x) / len) * off };
    const s = exitPoint(a, c, na.w + 4, na.h + 4), t = exitPoint(b, c, nb.w + 8, nb.h + 8);
    const on = lights(e);
    const color = feeling ? valenceColor(e.valence) : portal?.color ?? e.color ?? "#adb5bd";
    // each end's half in how that end feels, when the two differ
    const fe = e.rel?.feelings, halves = feeling && fe && fe.from !== fe.to ? [valenceColor(fe.from ?? e.valence), valenceColor(fe.to ?? e.valence)] : null;
    const w = (e.width ?? (e.mention ? 0.8 : 1.6));
    const ang = Math.atan2(t.y - c.y, t.x - c.x), ah = 9;
    const label = [ghost ? `${e.label} (${e.rel?.claim ? "claimed" : "believed"})` : e.label, e.reasons.length ? e.reasons.join(", ") : ""].filter(Boolean).join(": ");
    // labels of lines between the same two sit at different places along them
    const lt = 0.5 + Math.max(-0.28, Math.min(0.28, (off / 30) * 0.22 * (e.from < e.to ? 1 : -1))) * (e.from < e.to ? 1 : -1), lu = 1 - lt;
    const lx = lu * lu * s.x + 2 * lu * lt * c.x + lt * lt * t.x, ly = lu * lu * s.y + 2 * lu * lt * c.y + lt * lt * t.y;
    const showLabel = !e.mention && showLabels && (focus ? on : view.k > 0.55);
    return (
      <g key={e.id} className={"bv-edge" + (on ? "" : " dim") + (e.secret ? " secret" : "") + (ghost ? " claim" : "") + (e.id === edgeId ? " picked" : "")} {...edgeProps(e)}>
        <path d={`M${s.x},${s.y} Q${c.x},${c.y} ${t.x},${t.y}`} stroke="transparent" strokeWidth={12} fill="none" />
        <path d={`M${s.x},${s.y} Q${c.x},${c.y} ${t.x},${t.y}`} stroke={color} strokeWidth={ghost ? Math.max(w, 3) : w} fill="none" data-state={e.state} strokeOpacity={portal?.opacity} strokeDasharray={ghost ? "0.1 7" : portal ? portal.dash : e.dash ? "7 5" : e.derived ? "2 4" : undefined} strokeLinecap={ghost ? "round" : undefined} />
        {halves && (() => { const h = { x: (s.x + 2 * c.x + t.x) / 4, y: (s.y + 2 * c.y + t.y) / 4 }; return <g data-testid="board-halves"><path d={`M${s.x},${s.y} Q${(s.x + c.x) / 2},${(s.y + c.y) / 2} ${h.x},${h.y}`} stroke={halves[0]} strokeWidth={w + 1} fill="none" /><path d={`M${h.x},${h.y} Q${(c.x + t.x) / 2},${(c.y + t.y) / 2} ${t.x},${t.y}`} stroke={halves[1]} strokeWidth={w + 1} fill="none" /></g>; })()}
        {e.directed && !e.mention && <path d={`M${t.x},${t.y} L${t.x - ah * Math.cos(ang - 0.4)},${t.y - ah * Math.sin(ang - 0.4)} L${t.x - ah * Math.cos(ang + 0.4)},${t.y - ah * Math.sin(ang + 0.4)} Z`} fill={color} />}
        {showLabel && <text x={lx} y={ly} className="bv-edge-label" textAnchor="middle" dominantBaseline="middle" style={{ fill: color }}>{label}</text>}
      </g>
    );
  });
  const nodeEl = (n: BoardNode) => {
    const q = pos[n.id];
    if (!q) return null;
    const color = n.path ? colorOf(vault, n.type ?? "note") : "#6c757d";
    const on = lit ? near.has(n.id) : !focus || near.has(n.id);
    const cls = "bv-node" + (on ? "" : " dim") + (n.absent ? " absent" : "") + (n.ended ? " ended" : "") + (n.placeholder || n.missing ? " placeholder" : "") + (n.id === p.selected ? " selected" : "") + (pins[n.id] ? " pinned" : "") + (n.id === heir ? " heir" : "") + (n.id === data.center ? " center" : "");
    const x = q.x - n.w / 2, y = q.y - n.h / 2;
    const outsideBadge = n.outside > 0 && (
      <g className="bv-outside" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); setExpanded((x0) => [...new Set([...x0, ...outsideOf(n.id)])]); }}>
        <title>{n.outside} relation{n.outside > 1 ? "s" : ""} to notes not on this board: click to bring them in</title>
        <rect x={n.w - 14} y={-9} width={28} height={18} rx={9} />
        <text x={n.w} y={1} textAnchor="middle" dominantBaseline="middle">+{n.outside}</text>
      </g>
    );
    const name = `${n.crown ? "👑 " : ""}${n.title}${n.ended ? " †" : ""}`;
    const crownTip = n.crown && <title>{n.crown.now ? n.crown.what : `Once: ${n.crown.what}`}</title>;
    const foldBtn = fam && (n.folded || (hasKids.has(n.id) && (n.id === focus || (!focus && n.id === p.selected)))) ? (
      <g className="bv-fold" data-testid="board-fold" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); toggleFold(n.id); }}>
        <title>{n.folded ? `${n.folded} descendant${n.folded > 1 ? "s" : ""} folded away: click to show them` : "Fold away this person's descendants"}</title>
        <rect x={n.w / 2 - 16} y={n.h - 2} width={32} height={14} rx={7} />
        <text x={n.w / 2} y={n.h + 8} textAnchor="middle">{n.folded ? `+${n.folded}` : "−"}</text>
      </g>
    ) : null;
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
          <text x={n.w / 2} y={27} textAnchor="middle" className="bv-compact-title">{name}{crownTip}</text>
          {n.secret && <text x={n.w / 2 + 10} y={6} className="bv-gm">GM</text>}
          {pins[n.id] && <text x={n.w / 2 - 16} y={13} className="bv-pin">📌</text>}
          {outsideBadge}
          {foldBtn}
        </g>
      );
    }
    return (
      <g key={n.id} {...common}>
        <rect className="bv-card" width={n.w} height={n.h} rx={7} />
        <rect width={5} height={n.h} rx={2} fill={color} className="bv-stripe" />
        <text x={14} y={19} className={"bv-title" + (n.crown?.now ? " crowned" : "")}>{name}{crownTip}</text>
        {n.subtitle && <text x={14} y={34} className="bv-sub">{n.subtitle}</text>}
        {n.lines.map((l, i) => <text key={i} x={14} y={(n.subtitle ? 50 : 36) + i * 15} className="bv-line"><tspan className="bv-key">{l.key}</tspan> {l.text}</text>)}
        {n.secret && <g transform={`translate(${n.w - 30},6)`}><rect width={24} height={13} rx={3} className="bv-gm-bg" /><text x={12} y={10} textAnchor="middle" className="bv-gm">GM</text></g>}
        {pins[n.id] && <text x={n.w - (n.secret ? 46 : 18)} y={16} className="bv-pin"><title>Pinned: double-click to unpin</title>📌</text>}
        {outsideBadge}
        {foldBtn}
      </g>
    );
  };
  const copyEls = (fam?.copies ?? []).map((c) => {
    const of = nodeById.get(c.of);
    if (!of) return null;
    return (
      <g key={c.id} className="bv-copy" transform={`translate(${c.x - c.w / 2},${c.y - c.h / 2})`} data-testid="board-copy"
        onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); if (of.path) p.onSelect(of.path); goTo(of.id); }}>
        <title>A linked copy: {of.title} is drawn with their partner. Click to go there.</title>
        <rect width={c.w} height={c.h} rx={7} />
        <text x={12} y={19} className="bv-title">{of.title}</text>
        <text x={12} y={34} className="bv-sub">↪ drawn with their partner</text>
      </g>
    );
  });

  const title = note ? note.title : settings.center ? `Around ${settings.center.replace(/^\[\[|\]\]$/g, "").split("/").pop()}` : "All notes";
  return (
    <div className="board-view graph-view" data-testid="board-view" tabIndex={-1}
      onKeyDown={(e) => {
        const t = e.target as HTMLElement;
        if (person && e.key === "+" && !/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) { e.preventDefault(); startKin("+"); }
      }}>
      <div className="table-bar">
        {!p.viewer && <strong className="bv-name">{title}</strong>}
        {p.filterControl}
        {p.viewer && <span className="muted" data-testid="board-stats">{data.at !== null ? year(data.at) : ""}</span>}
        {!p.viewer && <>
        <div className="bv-modes" role="group" aria-label="Board mode">
          <button className={chart ? "on" : ""} aria-pressed={chart} onClick={() => !chart && void setSetting({ mode: "auto" }, "Lay out automatically")} title="Cards laid out automatically" data-testid="board-mode-auto">Auto</button>
          <button className={onMap ? "on" : ""} aria-pressed={onMap} onClick={() => !onMap && void setSetting({ mode: "map" }, "Show on the map")} title="On the map, where each note lives or rules" data-testid="board-mode-map">Map</button>
          <button className={settings.mode === "matrix" ? "on" : ""} aria-pressed={settings.mode === "matrix"} onClick={() => settings.mode !== "matrix" && void setSetting({ mode: "matrix" }, "Show as a matrix")} title="Every pair of notes in a table" data-testid="board-mode-matrix">Matrix</button>
          <button className={settings.mode === "timeline" ? "on" : ""} aria-pressed={settings.mode === "timeline"} onClick={() => settings.mode !== "timeline" && void setSetting({ mode: "timeline" }, "Show over time")} title="When each relation held" data-testid="board-mode-timeline">Timeline</button>
        </div>
        {onMap && <label>On <select value={boardMapInfo(vault, settings)?.path ?? ""} onChange={(e) => void setSetting({ map: `[[${vault.get(e.target.value)?.title}]]` }, "Change the map")} data-testid="board-map-pick">
          {vault.maps().map((m) => <option key={m.path} value={m.path}>{m.title}</option>)}
        </select></label>}
        <label title="Houses and realms: marriages, alliances and feuds between people count for the houses they belong to">Show <select value={settings.level} onChange={(e) => void setSetting({ level: e.target.value as BoardSettings["level"] }, "Change the level")} data-testid="board-level">
          {LEVELS.map((l) => <option key={l} value={l}>{l}</option>)}
        </select></label>
        {chart && <label>Layout <select value={settings.layout} onChange={(e) => { chosen.current = null; void setSetting({ layout: e.target.value as BoardSettings["layout"] }, "Change the layout"); }} data-testid="board-layout">
          {LAYOUTS.map((l) => <option key={l} value={l}>{l === "auto" ? `auto${result && settings.layout === "auto" ? ` (${result.layout})` : ""}` : l}</option>)}
        </select></label>}
        {chart && <label>Cards <select value={settings.card} onChange={(e) => void setSetting({ card: e.target.value as BoardSettings["card"] }, "Change the cards")}>
          {CARDS.map((c) => <option key={c} value={c}>{c}</option>)}
        </select></label>}
        {settings.center && <button onClick={() => void setSetting({ center: undefined }, "Show everything")} title={`Only what is near ${settings.center.replace(/^\[\[|\]\]$/g, "")} is shown now`} data-testid="board-everything">Show everything</button>}
        <span className="muted" data-testid="board-stats">
          {data.nodes.length} notes, {data.edges.length} relations{data.capped ? " (the best connected)" : ""}
          {data.ghosts.length && !onMap ? `, ${data.ghosts.length} not true` : ""}
          {data.at !== null ? ` · ${settings.time ? "frozen at" : "in"} ${year(data.at)}` : " · timeless"}
        </span>
        </>}
        <div className="spacer" />
        {p.viewer && chart && <button onClick={fit}>Fit</button>}
        {!p.viewer && !onMap && <button onClick={() => setExporting(true)} title="A picture, a table, a Mermaid diagram or a GEDCOM file" data-testid="board-export-open">Export…</button>}
        {!p.viewer && chart && <><button onClick={() => { fresh.current = true; chosen.current = null; setNonce((x) => x + 1); }} title="Lay the board out again from scratch (pinned cards stay)">Re-layout</button>
        <button disabled={!pinCount} onClick={() => void writePins({}, "Unpin every card")} title="Unpin every card">Unpin all{pinCount ? ` (${pinCount})` : ""}</button>
        <button onClick={fit}>Fit</button></>}
        {!saved && !p.viewer && <button onClick={() => void saveAsBoard()} title="Save these settings as a board note in Boards/">Save as board</button>}
      </div>
      <div className="bv-body">
        {!p.viewer && <aside className="bv-side" data-testid="board-side">
          {cosmology && (settings.layout !== "rings" || settings.scope !== cosmology.scope) && <button className="linkish" onClick={() => { chosen.current = null; void setSetting({ ...DEFAULT_BOARD, center: undefined, bloodline: undefined, time: undefined, ...cosmology }, "Show the cosmology"); }} title="Every plane in rings by kind, with the portals between them" data-testid="board-cosmology">Cosmology: the planes and what joins them</button>}
          {picked?.rel?.portals && <section className="bv-known" data-testid="board-portals"><b>Portals</b>{picked.rel.portals.map((x) => <div key={x.path} className="time-row"><StateMark state={x.state} /><button className="linkish" onClick={() => p.onSelect(x.path)}>{vault.get(x.path)?.title}</button><span className="muted">{PORTAL_STATES[x.state].toLowerCase()}</span></div>)}</section>}
          {picked && <KnownEditor vault={vault} edge={picked} title={(id) => nodeById.get(id)?.title ?? id} run={p.run} onOpen={p.onSelect} onClose={() => setEdgeId(null)} />}
          {!p.readOnly && <PerspectivePicker onMap={onMap} vault={vault} version={p.version} data={data} settings={settings} onChange={(patch, label) => void setSetting(patch, label)} />}
          <label className="bv-scope">Scope
            <input value={scopeText} placeholder="every note (a query, e.g. tag:preia)" onChange={(e) => setScopeText(e.target.value)}
              onBlur={() => { if (scopeText !== settings.scope) void setSetting({ scope: scopeText.trim() }, "Change the scope"); }}
              onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} data-testid="board-scope" />
          </label>
          <div className="bv-around">
            <label className="bv-scope">Around
              <input key={settings.center ?? ""} defaultValue={settings.center?.replace(/^\[\[|\]\]$/g, "") ?? ""} placeholder="one note, and what is near it"
                onBlur={(e) => { const v = e.target.value.trim().replace(/^\[\[|\]\]$/g, ""), c = v ? `[[${v}]]` : undefined; if (c !== settings.center) void setSetting({ center: c }, c ? `Show what is around ${v}` : "Show everything"); }}
                onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} data-testid="board-center" />
            </label>
            {settings.center && <label>Steps <input type="number" min={1} max={9} value={settings.hops} onChange={(e) => { const n = Number(e.target.value); if (n >= 1 && n <= 9) void setSetting({ hops: Math.round(n) }, "Change the steps"); }} data-testid="board-hops" /></label>}
            {p.selected && nodeById.get(p.selected)?.path && data.center !== p.selected && <button className="linkish" onClick={() => { const n = nodeById.get(p.selected!)!; void setSetting({ center: `[[${vault.resolve(n.title) === n.path ? n.title : n.path!.replace(/\.md$/i, "")}]]` }, `Show what is around ${n.title}`); }} data-testid="board-around">Around {nodeById.get(p.selected)!.title}</button>}
          </div>
          {chart && settings.layout === "rings" && <div className="bv-around" data-testid="board-rings">
            {([["ringBy", "Rings by", "a property, e.g. kind", "Change the rings"], ["ringOrder", "From the middle", "values in order: material, inner", "Order the rings"], ["ringSort", "Round each by", "a property; headings keep their order", "Order round the rings"], ["ringBeside", "Beside", "links: the card sits next to that one", "Change what sits beside"]] as const).map(([k, label, hint, what]) => {
              const list = k === "ringOrder" || k === "ringBeside", now = list ? settings[k].join(", ") : settings[k] ?? "";
              return <label key={k} className="bv-scope">{label}<input key={now} defaultValue={now} placeholder={hint} data-testid={"board-" + k}
                onBlur={(e) => { const v = e.target.value.trim(); if (v !== now) void setSetting({ [k]: list ? v.split(",").map((x) => x.trim()).filter(Boolean) : v || (k === "ringBy" ? DEFAULT_BOARD.ringBy : undefined) }, what); }}
                onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} /></label>;
            })}
          </div>}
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
          {p.selected && nodeById.has(p.selected) && vault.schemas.isA(vault.get(p.selected)?.type ?? "", "character") && settings.level === "people" && (
            <KinshipPanel key={"k" + p.selected} vault={vault} version={p.version} from={p.selected} at={data.at} perspective={data.perspective} names={data.nodes} onLit={setTrail} onOpen={p.onSelect} />
          )}
          {p.selected && nodeById.has(p.selected) && <SuccessionPanel key={"s" + p.selected} vault={vault} version={p.version} of={p.selected} at={data.at} perspective={data.perspective} readOnly={!!p.readOnly} run={p.run} onHeir={setHeir} onOpen={p.onSelect} />}
          {chart && (data.family || settings.layout === "family") && (
            <div className="bv-family" data-testid="board-family">
              <h4>Family</h4>
              <label className="chk" title="Keep the dead, and marriages that have ended, at the board's date"><input type="checkbox" checked={settings.past} onChange={(e) => void setSetting({ past: e.target.checked }, "Keep the past")} data-testid="board-past" /> The dead and the past</label>
              <label className="chk" title="Draw a person a second time under their own parents when they are drawn far away with their partner"><input type="checkbox" checked={settings.copies} onChange={(e) => void setSetting({ copies: e.target.checked }, "Linked copies")} /> Linked copies</label>
              <label>Rows <select value={settings.axis} onChange={(e) => void setSetting({ axis: e.target.value as BoardSettings["axis"] }, "Change the rows")} data-testid="board-axis">
                {AXES.map((a) => <option key={a} value={a}>{a === "time" ? "by birth year" : "by generation"}</option>)}
              </select></label>
              <label className="bv-scope">Bloodline
                <input key={settings.bloodline ?? ""} defaultValue={settings.bloodline ?? ""} placeholder="a person: ancestors and descendants"
                  onBlur={(e) => { const v = e.target.value.trim(); if (v !== (settings.bloodline ?? "")) void setSetting({ bloodline: v || undefined }, v ? "Show a bloodline" : "Show everyone"); }}
                  onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} data-testid="board-bloodline" />
              </label>
              {person && settings.bloodline !== `[[${person.title}]]` && <button className="linkish" onClick={() => void setSetting({ bloodline: `[[${person.title}]]` }, "Show a bloodline")}>Bloodline of {person.title}</button>}
              {collapsed.length > 0 && <div className="muted">{collapsed.length} folded <button className="linkish" onClick={() => void writeFile({ collapsed: [] }, "Unfold everyone")}>unfold all</button></div>}
            </div>
          )}
          {person && (
            <div className="bv-kin" data-testid="board-kin">
              <h4>Add to {person.title}</h4>
              <div className="bv-kin-buttons">
                {([["+c", "child"], ["+s", "spouse"], ["+p", "parent"], ["+b", "sibling"]] as const).map(([k, l]) => <button key={k} onClick={() => startKin(k)} title={`Type ${k} and a name`}>+ {l}</button>)}
              </div>
              <input ref={kinInput} value={kinText} placeholder="+c Elmira ♀ 1375" onChange={(e) => setKinText(e.target.value)} data-testid="board-kin-input"
                onKeyDown={(e) => { if (e.key === "Enter") void addKin(); if (e.key === "Escape") setKinText(""); }} />
              {kin && ("error" in kin && kin.error ? <div className="bv-error">{kin.error}</div> : "summary" in kin ? <div className="muted small" data-testid="board-kin-summary">{kin.summary} <span className="bv-key">Enter</span></div> : null)}
              {!kinText && <div className="muted small">+c child, +s spouse, +l lover, +p parent, +b sibling; then a name, ♂ or ♀, and years.</div>}
            </div>
          )}
          {chart && settings.card !== "compact" && <label className="bv-scope" title="Properties, or notes that link here: <-material.plane lists the materials whose plane is this one">On the cards
            <input key={settings.cardFields.join(", ")} defaultValue={settings.cardFields.join(", ")} placeholder="properties, e.g. ruler, <-person.home" data-testid="board-card-fields"
              onBlur={(e) => { const v = e.target.value.trim(); if (v !== settings.cardFields.join(", ")) void setSetting({ cardFields: v.split(",").map((x) => x.trim()).filter(Boolean) }, "Change what is on the cards"); }}
              onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />
          </label>}
          <h4>Show</h4>
          {!onMap && <label className="chk" title="Green for friends, red for enemies, grey for no feelings either way"><input type="checkbox" checked={feeling} onChange={(e) => void setSetting({ colors: e.target.checked ? "feeling" : "kind" }, "Colour by feeling")} data-testid="board-feeling" /> Colour by feeling</label>}
          {chart && <label className="chk" title="Events with two or more of these notes in them, drawn around them"><input type="checkbox" checked={settings.stories} onChange={(e) => void setSetting({ stories: e.target.checked }, "Stories")} data-testid="board-stories" /> Stories</label>}
          {chart && settings.stories && <div className="bv-cat" data-testid="board-story-list">
            {data.stories.map((s) => <label key={s.id} className="chk"><input type="checkbox" checked={!s.hidden} onChange={() => { const l = `[[${vault.resolve(s.title) === s.id ? s.title : s.id.replace(/\.md$/i, "")}]]`; void setSetting({ hideStories: s.hidden ? settings.hideStories.filter((x) => vault.resolve(x.replace(/^\[\[|\]\]$/g, "")) !== s.id) : [...settings.hideStories, l] }, `${s.hidden ? "Show" : "Hide"} ${s.title}`); }} /> {s.title} <span className="muted">{s.members.length}</span></label>)}
            {!data.stories.length && <div className="muted small">No event has two of these notes among its participants.</div>}
          </div>}
          <label className="chk"><input type="checkbox" checked={settings.labels} onChange={(e) => void setSetting({ labels: e.target.checked }, "Relation labels")} /> Relation labels</label>
          <label className="chk"><input type="checkbox" checked={settings.mentions} onChange={(e) => void setSetting({ mentions: e.target.checked }, "Mentions in text")} /> Mentions in text</label>
          <label className="chk"><input type="checkbox" checked={settings.placeholders} onChange={(e) => void setSetting({ placeholders: e.target.checked }, "Placeholders")} /> People without notes</label>
          <label className="chk"><input type="checkbox" checked={settings.isolated} onChange={(e) => void setSetting({ isolated: e.target.checked }, "Unrelated notes")} /> Unrelated notes</label>
          <label className="chk" title="Notes that don't exist at the date stay, faded"><input type="checkbox" checked={settings.ghosts} onChange={(e) => void setSetting({ ghosts: e.target.checked }, "Ghosts")} /> Ghosts</label>
          {onMap && <>
            <label className="chk" title="Select a faction, ruler or realm: every territory is coloured by how its rulers stand to it"><input type="checkbox" checked={settings.tint} onChange={(e) => void setSetting({ tint: e.target.checked }, "Tint territories")} data-testid="board-tint" /> Tint territories</label>
            <label className="chk" title="With many lines, those that run the same way are drawn as one trunk"><input type="checkbox" checked={settings.bundle} onChange={(e) => void setSetting({ bundle: e.target.checked }, "Bundle lines")} /> Bundle many lines</label>
          </>}
          {chart && <label className="chk" title="Network layout: allies closer, enemies further apart"><input type="checkbox" checked={settings.valencePull} onChange={(e) => void setSetting({ valencePull: e.target.checked }, "Pull allies together")} /> Pull allies together</label>}
          {note && <div className="muted small bv-help">Settings are this board's note properties; pins are in its <code>.board.json</code>.</div>}
        </aside>}
        <div className="graph-wrap">
          {onMap && <BoardMap vault={vault} version={p.version} settings={settings} data={data} selected={p.selected} onSelect={p.onSelect} run={p.run} onPlace={p.onPlace} />}
          {settings.mode === "matrix" && <Matrix vault={vault} data={data} cursor={cursor} readOnly={!!p.viewer || !!p.readOnly || settings.level !== "people"} run={p.run} selected={p.selected} onSelect={p.onSelect} onEdge={(e) => { if (!p.viewer && !p.readOnly) setEdgeId(e.id); }} onHover={setHoverEdge} />}
          {settings.mode === "timeline" && <RelTimeline vault={vault} version={p.version} settings={settings} expanded={expanded} match={p.match} cursor={data.at} onEdge={(e) => {
            if (!p.viewer && !p.readOnly && allEdges.some((x) => x.id === e.id)) { setEdgeId(e.id); return; }
            // over by now, or not begun: go to where it is written
            const s = [e.rel, ...(e.parts ?? [])].flatMap((r) => r?.sources ?? []).find((x) => x.kind !== "derived");
            if (s) p.onSelect(s.path);
          }} onHover={setHoverEdge} />}
          <svg ref={svg} className="bv-svg" style={!chart ? { display: "none" } : undefined} onPointerDown={(e) => onDown(e)} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} role="img" aria-label={`Relation board: ${title}`}>
            <g transform={`translate(${view.x},${view.y}) scale(${view.k})`}>
              {ticks.length > 0 && (
                <g className="bv-ticks">
                  {ticks.map((t) => <g key={t.label}><line x1={xRange[0]} x2={xRange[1]} y1={t.y} y2={t.y} /><text x={xRange[0] - 6} y={t.y + 4} textAnchor="end">{t.label}</text></g>)}
                  {data.at !== null && fam?.time && (() => { const y = (data.at - fam.time.t0) * fam.time.pxPerDay; return <g className="bv-now"><line x1={xRange[0]} x2={xRange[1]} y1={y} y2={y} /><text x={xRange[1] + 6} y={y + 4}>{year(data.at)}</text></g>; })()}
                </g>
              )}
              {result?.layout === "rings" && <g className="bv-rings">{result.rings?.map((r) => <g key={r.ring}><ellipse rx={r.rx} ry={r.ry} /><text y={-r.ry - 5} textAnchor="middle">{ringName.get(r.ring)}</text></g>)}</g>}
              {chart && <g className="bv-bands">{bands.map((b) => {
                const box = (n: BoardNode) => ({ x: pos[n.id].x, y: pos[n.id].y, w: n.w, h: n.h }), on = new Set(b.members), all = data.nodes.filter((n) => pos[n.id]);
                const mine = all.filter((n) => on.has(n.id)).map(box);
                if (!mine.length) return null;
                const top = mine.reduce((x, y) => (y.y < x.y ? y : x));
                return <g key={b.id + b.label} className={focus && focus !== b.id && !on.has(focus) ? "dim" : ""} data-testid="board-band" style={{ color: b.color ?? "#868e96" }}><path d={bandPath(mine, all.filter((n) => !on.has(n.id)).map(box))} fillRule="evenodd" /><text x={top.x} y={top.y - top.h / 2 - 32} textAnchor="middle" onPointerDown={(e) => e.stopPropagation()} onClick={() => vault.get(b.id) && p.onSelect(b.id)}>{b.title} {b.label}{b.secret ? " (GM)" : ""}</text></g>;
              })}</g>}
              <g className="bv-hulls">{hulls.map((h) => (
                <g key={h.key} style={{ ["--hue" as string]: hueOf(h.id) }}>
                  <rect x={h.x0} y={h.y0} width={h.x1 - h.x0} height={h.y1 - h.y0} rx={12} />
                  <text x={h.x0 + 10} y={h.y0 + 12}>{h.title}</text>
                </g>
              ))}</g>
              {chart && <g className="bv-stories">{data.stories.filter((s) => !s.hidden).map((s) => {
                const boxes = s.members.flatMap((id) => { const n = nodeById.get(id), q = pos[id]; return n && q ? [{ x: q.x, y: q.y, w: n.w, h: n.h }] : []; });
                if (boxes.length < 2) return null;
                const top = boxes.reduce((a, b) => (b.y < a.y ? b : a)), hue = hueOf(s.id);
                return <g key={s.id} style={{ ["--hue" as string]: hue }} data-testid="board-story"><path d={hullPath(boxes, 16)} /><text x={top.x} y={top.y - top.h / 2 - 22} textAnchor="middle" onPointerDown={(e) => e.stopPropagation()} onPointerEnter={() => setStory(s.id)} onPointerLeave={() => setStory(null)} onClick={() => p.onSelect(s.id)}>{s.title}{s.secret ? " (GM)" : ""}</text></g>;
              })}</g>}
              <g className="bv-edges">{edgeEls}</g>
              <g className="bv-unions">{(fam?.unions ?? []).filter((u) => !u.single).map((u) => (
                <circle key={u.id} cx={u.x} cy={u.y} r={4.5} className={"bv-union" + (u.affair ? " affair" : "") + (focus && !u.partners.includes(focus) && !u.children.includes(focus) ? " dim" : "")} data-testid="board-union" />
              ))}</g>
              <g className="bv-orders">{orderMarks}</g>
              <g className="bv-nodes">{data.nodes.map(nodeEl)}{copyEls}</g>
            </g>
          </svg>
          {data.nodes.length === 0 && <div className="bv-empty muted">Nothing to show{data.at !== null ? " at this date" : ""}. Widen the scope, turn on more relation kinds, or show unrelated notes.</div>}
          {hoverEdge && nodeById.has(hoverEdge.from) && nodeById.has(hoverEdge.to) && (settings.mode === "timeline" || allEdges.some((e) => e.id === hoverEdge.id)) && (
            <div className="graph-hover bv-tip" data-testid="board-tip">
              <b>{nodeById.get(hoverEdge.from)?.title}</b> {hoverEdge.label} <b>{nodeById.get(hoverEdge.to)?.title}</b>
              {hoverEdge.reasons.length > 0 && <div>Reasons: {hoverEdge.reasons.join(", ")}</div>}
              {hoverEdge.valence !== undefined && <div className="muted">Valence {hoverEdge.valence > 0 ? "+" : ""}{Math.round(hoverEdge.valence * 10) / 10}</div>}
              {hoverEdge.rel?.feelings && <div className="muted">{nodeById.get(hoverEdge.from)?.title} feels {hoverEdge.rel.feelings.from ?? "?"}, {nodeById.get(hoverEdge.to)?.title} {hoverEdge.rel.feelings.to ?? "?"}</div>}
              {hoverEdge.parts && <ul className="bv-parts" data-testid="board-parts">{hoverEdge.parts.slice(0, 8).map((r) => <li key={r.id}>{g.nodes.get(r.from)?.title} {r.labelFrom} {g.nodes.get(r.to)?.title}</li>)}{hoverEdge.parts.length > 8 && <li>and {hoverEdge.parts.length - 8} more</li>}</ul>}
              {hoverEdge.rel?.since !== undefined && <div className="muted">From {year(hoverEdge.rel.since)}{hoverEdge.rel.until !== undefined ? ` to ${year(hoverEdge.rel.until)}` : ""}</div>}
              {hoverEdge.rel?.portals && <ul className="bv-parts">{hoverEdge.rel.portals.map((x) => <li key={x.path}>{vault.get(x.path)?.title}: {PORTAL_STATES[x.state].toLowerCase()}</li>)}</ul>}
              {hoverEdge.rel && !hoverEdge.parts && !hoverEdge.rel.portals && <div className="muted">{hoverEdge.rel.sources.map((s) => s.kind === "property" ? `${s.key} in ${vault.get(s.path)?.title}` : s.kind === "note" ? vault.get(s.path)?.title : "derived").join("; ")}</div>}
              {hoverEdge.secret && !ghostIds.has(hoverEdge.id) && <span className="gm">GM</span>}
              {ghostIds.has(hoverEdge.id) && <div className="muted">Not so: {hoverEdge.rel?.claim ? "it is what people believe" : `only ${hoverEdge.rel?.beliefs.map((b) => vault.get(b)?.title).join(", ")} believe${hoverEdge.rel?.beliefs.length === 1 ? "s" : ""} it`}</div>}
            </div>
          )}
          {chart && story && vault.get(story) && data.stories.some((x) => x.id === story && !x.hidden && x.members.length > 1) && <div className="graph-hover bv-tip" data-testid="story-tip"><b>{vault.get(story)!.title}</b><div>{summaryOf(vault, story)}</div></div>}
          {!onMap && !hoverEdge && hover && nodeById.get(hover) && (
            <div className="graph-hover">{nodeById.get(hover)!.title} <span className="muted">{nodeById.get(hover)!.subtitle}</span></div>
          )}
        </div>
      </div>
      {exporting && <BoardExport vault={vault} version={p.version} boardPath={boardPath} settings={settings} cursor={cursor} pins={pins} expanded={expanded} collapsed={collapsed} match={p.match} lens={p.lens} onClose={() => setExporting(false)} />}
    </div>
  );
}
