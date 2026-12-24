/**
 * The battle view (§9.6.3–9.6.6): a scenario played on its map, with the playback bar, the
 * narrative and statistics panel, and — in edit mode — the dope sheet, record mode and map tools.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import L from "leaflet";
import {
  addUnit, followPath, gridCell, inShape, KIND_DEFAULTS, moveUnits, nextId, retime, retimeAreaKey, setAreaKey, setKey, setList, stateAt,
  timeLabel, UNIT_KINDS, unitAt, type Compiled, type Mutation, type NoteRecord, type Pt, type Scenario, type Vault,
} from "@worldbuilder/core";
import { fromLL, toLL, type MapHandle } from "../mapcoords.ts";
import { hitUnit, metresPerUnit, SceneLayer, unitBox, drawScene, type Scene, type SymbolStyle } from "../scenariodraw.ts";
import { newVersionMutations } from "../shapeedit.ts";
import { BattleBar, speedsFor } from "./BattleBar.tsx";
import { BattlePanel } from "./BattlePanel.tsx";
import { savedSplit, Split } from "./Split.tsx";
import { DopeSheet, snapOf, type KeySel } from "./DopeSheet.tsx";
import { compileFor, CONFIG, download, linkPath, narrative, promoteUnitMutations, saveMutation, setupMutations, sideColor, sideName, suggestSides, type Run } from "./common.ts";
import { summarySvg, svgToPng } from "./summary.ts";
import { parseDocument } from "yaml";
import { winOff, winOn } from "../workspace/windows.ts";
import { askText } from "../workspace/ask.tsx";

type MapTool = "select" | "unit" | "path" | "area" | "arrow" | "moment" | "poi";
const TOOLS: [MapTool, string, string][] = [
  ["select", "Select", "Click a unit to select it (Shift adds); with record on, drag to move it, or drag the white handle to turn it"],
  ["unit", "Unit", "Click to place a new unit at the playhead"],
  ["path", "Path", "Draw a route for the selected unit: click points, double-click or Enter to finish"],
  ["area", "Area", "Draw an area (fog, fire, control): click points, double-click or Enter to finish. With an area selected, this redraws it at the playhead"],
  ["arrow", "Arrow", "Draw an attack arrow: click points, double-click or Enter to finish"],
  ["moment", "Moment", "Click where something happens at the playhead"],
  ["poi", "Point", "Click to label a point of interest"],
];

export interface BattleProps {
  vault: Vault;
  version: number;
  path: string;
  handle: MapHandle | null;
  /** The map (MapView) to draw on. */
  map: ReactNode;
  /** Drawn with the map: its art and note shapes. */
  overlay?: ReactNode;
  run: Run;
  /** World time to open at (drill-down keeps time in sync). */
  atWorld?: number;
  onClose: (worldEnd?: number) => void;
  /** Whether the battle has the window to itself (the Battle layout), where that can be chosen. */
  alone?: boolean; onAlone?: (on: boolean) => void;
  onOpen: (path: string) => void;
  onOpenBattle: (path: string, atWorld?: number) => void;
  /** The world day the battle is at, for the map's places and the rest of the app. */
  onWorldTime: (day: number) => void;
  onStatus: (text: string, kind?: "info" | "error") => void;
  /** Called after setup created a new space (the map should switch to it). */
  onSpace: (space: string) => void;
  /** The player window: presentation only, at the time the GM's window is at. */
  viewer?: { T: number };
  /** The playhead, for the player window. */
  onT?: (T: number) => void;
}

export function BattleView(p: BattleProps) {
  const { vault, path } = p;
  const note = vault.get(path);
  const info = note ? vault.scenarioFor(note) : undefined;
  if (!note) return <div className="battle-empty">That note is gone. <button onClick={() => p.onClose()}>Back to the map</button></div>;
  if (!info?.compiled || !info.path) return p.viewer || vault.player ? <div className="battle-empty">This battle has no scenario players can see.</div> : <BattleSetup {...p} note={note} errors={info?.errors ?? []} />;
  return <BattleMain {...p} note={note} scenarioPath={info.path} compiled={info.compiled} space={info.space!} warnings={info.warnings} />;
}

// ---------- the main view ----------

function BattleMain(p: BattleProps & { note: NoteRecord; scenarioPath: string; compiled: Compiled; space: string; warnings: string[] }) {
  const { vault, note, handle } = p;
  const [draft, setDraft] = useState<Scenario | null>(null);
  const draftRef = useRef(draft); draftRef.current = draft;
  const c = useMemo(() => {
    if (!draft) return p.compiled;
    const r = compileFor(vault, note, draft);
    return typeof r === "string" ? p.compiled : r;
  }, [draft, p.compiled, vault, note]);
  const s = c.s;
  const skirmish = c.clock.scale === "skirmish", world = c.clock.scale === "world";
  const [T, setTRaw] = useState(() => (p.atWorld !== undefined ? Math.max(0, Math.min(p.compiled.end, p.compiled.clock.fromWorld(p.atWorld))) : 0));
  const setT = useCallback((t: number) => setTRaw(Math.max(0, Math.min(t, cRef.current.end))), []);
  const [playing, setPlaying] = useState(false);
  const calendar = vault.calendars.get(s.calendar) ?? vault.time.noteTime(note).calendar;
  const [speed, setSpeed] = useState(() => speedsFor(p.compiled, calendar)[skirmish ? 1 : 0].v);
  const [loop, setLoop] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [keys, setKeys] = useState<KeySel[]>([]);
  const [edit, setEdit] = useState(false);
  const [record, setRecord] = useState(false);
  const [tool, setTool] = useState<MapTool>("select");
  const [player, setPlayer] = useState(vault.player || !!p.viewer);
  const [present, setPresent] = useState(!!p.viewer);
  const [summary, setSummary] = useState<number | null | undefined>(undefined);
  const [show, setShow] = useState({ trails: true, arrows: false, labels: true });
  const [pts, setPts] = useState<Pt[]>([]);
  const [split, setSplit] = useState(savedSplit);
  const [hover, setHover] = useState<string | null>(null);
  const [dragInfo, setDragInfo] = useState<{ x: number; y: number; text: string } | null>(null);
  const [newKind, setNewKind] = useState({ side: Object.keys(p.compiled.s.sides)[0] ?? "", kind: skirmish ? "hero" : "infantry" });
  const cRef = useRef(c); cRef.current = c;
  const TRef = useRef(T); TRef.current = T;
  const mapUnits = vault.spaceDef(p.space).units;
  const style = (["fantasy", "nato", "custom"].includes(vault.config.unitSymbols ?? "") ? vault.config.unitSymbols : "fantasy") as SymbolStyle;
  const colors = useMemo(() => sideColor(vault, s), [vault, s]);
  const names = useCallback((side?: string) => sideName(vault, s, side), [vault, s]);
  const sections = useMemo(() => narrative(note), [note]);
  const fmt = useCallback((t: number) => (world ? vault.calendars.fc(Math.floor(c.clock.world(t)), "day", vault.time.noteTime(note).calendar) : c.clock.format(t)), [world, c, vault, note]);
  const frame = useMemo(() => stateAt(c, T, { player }), [c, T, player]);
  useEffect(() => { if (T > c.end) setTRaw(c.end); }, [c.end]);   // eslint-disable-line react-hooks/exhaustive-deps
  // the player window follows the GM's playhead; the GM's window reports it
  useEffect(() => { if (p.viewer) setTRaw(Math.max(0, Math.min(p.viewer.T, c.end))); }, [p.viewer?.T, c.end]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { p.onT?.(T); }, [T]);   // eslint-disable-line react-hooks/exhaustive-deps

  // ---- playback
  useEffect(() => {
    if (!playing) return;
    let last = performance.now(), raf = 0;
    const tick = (now: number) => {
      const dt = Math.min(0.25, (now - last) / 1000); last = now;
      const cc = cRef.current;
      let t = TRef.current + dt * speed;
      const ph = loop ? cc.phases.find((x) => TRef.current >= x.T0 && TRef.current < x.T1) : undefined;
      if (ph && t >= ph.T1) t = ph.T0;
      if (t >= cc.end) { setTRaw(cc.end); setPlaying(false); return; }
      setTRaw(t);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed, loop]);

  // ---- world time follows (places on the map, the rest of the app)
  const day = Math.floor(c.clock.world(T));
  useEffect(() => { p.onWorldTime(day); }, [day]);   // eslint-disable-line react-hooks/exhaustive-deps

  // ---- images: custom unit symbols and token portraits
  const imgs = useRef(new Map<string, HTMLImageElement>());
  const [imgTick, setImgTick] = useState(0);
  const image = useCallback((ref?: string) => {
    if (!ref) return undefined;
    const a = vault.resolveAsset(ref);
    if (!a) return undefined;
    let el = imgs.current.get(a);
    if (!el) { el = new Image(); el.onload = () => setImgTick((k) => k + 1); el.src = vault.assetUrl(a); imgs.current.set(a, el); }
    return el;
  }, [vault]);
  // custom unit symbols: _worldbuilder/assets/units/custom/<kind>.png or .svg (or the same under assets/ at the vault root)
  const customImage = useCallback((kind?: string) => {
    for (const dir of ["_worldbuilder/assets/units/custom", "assets/units/custom"]) for (const ext of ["png", "svg"]) {
      const a = vault.resolveAsset(`${dir}/${kind ?? "infantry"}.${ext}`);
      if (a && a.toLowerCase().startsWith(dir.toLowerCase())) return image(a);
    }
    return undefined;
  }, [vault, image]);
  const portrait = useCallback((u: { unit: { note?: string } }) => { const np = linkPath(vault, u.unit.note); const v = np ? vault.get(np)?.data.image : undefined; return typeof v === "string" ? image(v) : undefined; }, [vault, image]);

  // ---- child scenarios (a skirmish inside this battle)
  const children = useMemo(() => {
    const out: { path: string; title: string; T0: number; T1: number; pos: Pt; size: number }[] = [];
    for (const r of vault.scenarios()) {
      if (r.note.path === note.path) continue;
      const parts = (Array.isArray(r.note.data["part-of"]) ? r.note.data["part-of"] : [r.note.data["part-of"]]).map((x) => linkPath(vault, typeof x === "string" ? x : undefined));
      if (!parts.includes(note.path)) continue;
      const d = vault.spaceDef(r.space);
      let pos: Pt | undefined, size = 0;
      if (d.parent === p.space && d.extent) { pos = [(d.extent[0][0] + d.extent[1][0]) / 2, (d.extent[0][1] + d.extent[1][1]) / 2]; size = d.extent[1][0] - d.extent[0][0]; }
      else if (r.note.place?.space === p.space) pos = [r.note.place.x, r.note.place.y];
      if (!pos) continue;
      const rc = r.compiled;
      out.push({ path: r.note.path, title: r.note.title, T0: c.clock.fromWorld(rc.clock.world(0)), T1: c.clock.fromWorld(rc.clock.world(rc.end)), pos, size });
    }
    return out;
  }, [vault, p.version, note, p.space, c]);   // eslint-disable-line react-hooks/exhaustive-deps
  const parentBattle = useMemo(() => {
    const v = note.data["part-of"];
    const pp = linkPath(vault, typeof v === "string" ? v : Array.isArray(v) && typeof v[0] === "string" ? v[0] : undefined);
    const pn = pp ? vault.get(pp) : undefined;
    return pn && vault.scenarioFor(pn)?.compiled ? pn : undefined;
  }, [vault, p.version, note]);   // eslint-disable-line react-hooks/exhaustive-deps

  // ---- grid for tokens
  const mapInfo = vault.maps(p.space)[0];
  const grid = useMemo(() => {
    if (mapInfo && mapInfo.grid !== "none" && mapInfo.gridSize) return { kind: mapInfo.grid, size: mapInfo.gridSize };
    if (!skirmish) return undefined;
    return { kind: "square" as const, size: 1.524 / metresPerUnit(mapUnits) };
  }, [mapInfo, skirmish, mapUnits]);
  const snap = useCallback((q: Pt): Pt => (skirmish && grid ? gridCell(grid.kind as any, grid.size, q).center : q), [skirmish, grid]);

  // ---- the scene and its layer
  const scene: Scene = {
    c, frame, units: mapUnits, style, sideColor: colors, friendly: Object.keys(s.sides)[0], customImage, portrait, selected, hover,
    trails: show.trails, trailWindow: skirmish ? c.clock.roundLength / 60 * 2 : world ? 1440 * 30 : 45, arrows: show.arrows, labels: show.labels, player,
    grid: grid ? { size: grid.size } : undefined,
    markers: player ? [] : children.map((ch) => ({ id: ch.path, pos: ch.pos, size: ch.size, label: ch.title, active: T >= ch.T0 && T <= ch.T1 })),
  };
  const sceneRef = useRef(scene); sceneRef.current = scene;
  const layer = useRef<any>(null);
  useEffect(() => {
    if (!handle || !(handle.map as any)._mapPane) return;   // a map being replaced
    const l = new (SceneLayer as any)("wbScene", 450);
    l.addTo(handle.map);
    layer.current = l;
    return () => { l.remove(); layer.current = null; };
  }, [handle]);
  useEffect(() => {
    const l = layer.current;
    if (!l) return;
    l.setDraw((g: CanvasRenderingContext2D, v: any) => {
      drawScene(g, v, sceneRef.current);
      // a path, area or arrow being drawn
      const d = ptsRef.current;
      if (d.length) {
        g.save(); g.strokeStyle = "#ffd166"; g.lineWidth = 2; g.setLineDash([6, 4]); g.beginPath();
        d.forEach((q, i) => { const x = (q[0] - v.ox) * v.scale, y = (q[1] - v.oy) * v.scale; if (i) g.lineTo(x, y); else g.moveTo(x, y); });
        g.stroke(); g.restore();
      }
      // rotate handle for the selected unit
      const sel = [...sceneRef.current.selected];
      if (editRef.current && sel.length === 1 && toolRef.current === "select") {
        const u = sceneRef.current.frame.units.find((x) => x.id === sel[0]);
        if (u) { const h = handlePos(sceneRef.current, v, u); g.save(); g.fillStyle = "#fff"; g.strokeStyle = "#000"; g.beginPath(); g.arc(h[0], h[1], 5, 0, Math.PI * 2); g.fill(); g.stroke(); g.restore(); }
      }
    });
  });
  const ptsRef = useRef(pts); ptsRef.current = pts;
  const editRef = useRef(edit); editRef.current = edit;
  const toolRef = useRef(tool); toolRef.current = tool;

  // ---- presentation: the camera follows its keyframes; the map fills the window
  const live = (h: MapHandle | null): h is MapHandle => !!h && !!(h.map as any)._mapPane;
  useEffect(() => { if (live(handle)) setTimeout(() => live(handle) && handle.map.invalidateSize(), 50); }, [present, edit, handle]);
  useEffect(() => {
    if (!present || !live(handle) || !frame.camera) return;
    handle.map.setView(toLL(frame.camera.center[0], frame.camera.center[1]), frame.camera.zoom, { animate: false });
  }, [present, handle, frame.camera?.center[0], frame.camera?.center[1], frame.camera?.zoom]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (present) setPlayer(true); }, [present]);

  // ---- saving
  const commit = useCallback(async (label: string, next: Scenario | string, extra: Mutation[] = []) => {
    if (typeof next === "string") { p.onStatus(next, "error"); setDraft(null); return false; }
    const ok = await p.run(label, [saveMutation(vault, p.scenarioPath, next), ...extra]);
    setDraft(null);
    return ok;
  }, [vault, p.scenarioPath, p.run]);   // eslint-disable-line react-hooks/exhaustive-deps

  // ---- map input
  const props = useRef({ c, T, selected, edit, record, tool, scene, commit, snap, skirmish, grid, newKind, pts, children, player });
  props.current = { c, T, selected, edit, record, tool, scene, commit, snap, skirmish, grid, newKind, pts, children, player };
  const drag = useRef<null | { kind: "move" | "rotate"; ids: string[]; start: Pt; startPx: L.Point; moved: boolean; base: Scenario }>(null);
  const downPx = useRef<L.Point | null>(null);
  const finishShape = useRef<() => void | Promise<void>>(() => {});
  finishShape.current = async () => {
    const q = props.current, list = q.pts;
    setPts([]);
    if (q.tool === "path") {
      const id = [...q.selected][0];
      const cu = q.c.units.find((u) => u.u.id === id);
      const st = cu ? unitAt(cu, q.T) : null;
      if (!cu || !st) { p.onStatus("Select a unit on the field first, then draw its route.", "error"); return; }
      const route: Pt[] = [st.pos, ...list];
      if (route.length < 2) return;
      const def = KIND_DEFAULTS[cu.u.kind ?? "infantry"]?.speed ?? 70;
      const ans = await askText({ title: `When does ${cu.u.name} arrive?`, text: `It sets off at ${fmt(q.T)}. Leave this empty to march at ${def} m a minute.`, placeholder: fmt(Math.min(q.c.end, q.T + 60)), optional: true, ok: "Set the route",
        check: (x) => (q.c.clock.parse(x) === undefined ? `"${x}" isn't a time like ${fmt(q.T)}.` : undefined) });
      if (ans === null) return;
      const T1 = ans ? q.c.clock.parse(ans) : undefined;
      const mpu = metresPerUnit(mapUnits);
      void q.commit(`Route for ${cu.u.name} from ${fmt(q.T)}`, followPath(q.c.s, q.c, id, route, q.T, { T1, speed: def / mpu }));
    } else if (q.tool === "area") {
      if (list.length < 3) { p.onStatus("An area needs at least three points.", "error"); return; }
      const sel = [...q.selected][0];
      if (sel?.startsWith("area:")) {
        const id = sel.slice(5);
        void q.commit(`Redraw ${q.c.s.areas.find((a) => a.id === id)?.label ?? id} at ${fmt(q.T)}`, setAreaKey(q.c.s, q.c.clock, id, q.T, { polys: [[list]] }));
      } else {
        const label = await askText({ title: "Name this area", placeholder: "River fog, burning mill, Aldor-held…", optional: true, ok: "Add area" });
        if (label === null) return;
        const id = nextId(q.c.s, "a");
        const kind = /fog|mist|rain|snow/i.test(label) ? "weather" : /fire|burn/i.test(label) ? "fire" : /smoke/i.test(label) ? "smoke" : world ? "control" : "zone";
        const next = setList(q.c.s, "areas", [...q.c.s.areas, { id, kind, label: label || undefined, keys: [{ t: q.c.clock.format(q.T), polys: [[list]] }] }]);
        void q.commit(`Add area ${label || id}`, next).then(() => setSelected(new Set(["area:" + id])));
      }
    } else if (q.tool === "arrow") {
      if (list.length < 2) return;
      const label = await askText({ title: "Label for the arrow", text: "You can leave this empty.", optional: true, ok: "Add arrow" });
      if (label === null) return;
      const sideOf = q.c.units.find((u) => q.selected.has(u.u.id))?.u.side ?? Object.keys(q.c.s.sides)[0];
      const ph = q.c.phases.find((x) => q.T >= x.T0 && q.T < x.T1);
      const to = ph ? ph.end : q.c.clock.format(Math.min(q.c.end, q.T + (skirmish ? q.c.clock.roundLength / 60 : world ? 1440 * 7 : 60)));
      void q.commit(`Add arrow${label ? " " + label : ""}`, setList(q.c.s, "annotations", [...q.c.s.annotations, { id: nextId(q.c.s, "n"), kind: "arrow", side: sideOf, from: q.c.clock.format(q.T), to, path: list, ...(label ? { label } : {}) }]));
    }
  };
  useEffect(() => {
    if (!handle || !(handle.map as any)._mapPane) return;
    const { map, container } = handle;
    const at = (e: MouseEvent) => { const r = container.getBoundingClientRect(); const px = L.point(e.clientX - r.left, e.clientY - r.top); return { pt: fromLL(map.containerPointToLatLng(px)), px }; };
    const view = () => { const nw = map.containerPointToLatLng([0, 0]); return { ox: nw.lng, oy: -nw.lat, scale: 2 ** map.getZoom() }; };
    const take = (e: Event) => { e.stopPropagation(); e.preventDefault(); };
    const ui = (e: Event) => !!(e.target as HTMLElement).closest(".map-editor-ui, .leaflet-control, .battle-overlay");
    const down = async (e: PointerEvent) => {
      if (e.button !== 0 || ui(e)) return;
      const q = props.current;
      const { pt, px } = at(e);
      downPx.current = px;
      if (q.tool !== "select" && q.edit) {
        take(e);
        if (q.tool === "unit") {
          const name = await askText({ title: "Name of the new unit", value: q.skirmish ? "" : `${q.newKind.kind[0].toUpperCase()}${q.newKind.kind.slice(1)}`, ok: "Add unit" });
          if (!name) return;
          const token = q.skirmish || q.newKind.kind === "hero" || q.newKind.kind === "monster";
          const r = addUnit(q.c.s, q.c.clock, q.T, { name, side: q.newKind.side || undefined, kind: q.newKind.kind, ...(token ? { token: true, ...(q.skirmish ? { hp: 10, "max-hp": 10 } : {}) } : {}) }, q.snap(pt));
          void q.commit(`Add ${name} at ${fmt(q.T)}`, r.s).then((ok) => ok && setSelected(new Set([r.id])));
        } else if (q.tool === "moment") {
          const text = await askText({ title: `What happens here at ${fmt(q.T)}?`, ok: "Add moment" });
          if (!text) return;
          void q.commit(`Add moment ${text}`, setList(q.c.s, "moments", [...q.c.s.moments, { id: nextId(q.c.s, "m"), t: q.c.clock.format(q.T), text, pos: pt }]));
        } else if (q.tool === "poi") {
          const name = await askText({ title: "Name of the point", placeholder: "A ford, a ridge, a mill…", ok: "Add point" });
          if (!name) return;
          void q.commit(`Add point ${name}`, setList(q.c.s, "pois", [...q.c.s.pois, { id: nextId(q.c.s, "poi"), name, pos: pt }]));
        } else setPts((d) => [...d, pt]);
        return;
      }
      const v = view();
      // the rotate handle
      const sel = [...q.selected];
      if (q.edit && sel.length === 1) {
        const u = q.scene.frame.units.find((x) => x.id === sel[0]);
        if (u) { const h = handlePos(q.scene, v, u); if (Math.hypot(px.x - h[0], px.y - h[1]) < 8) { take(e); drag.current = { kind: "rotate", ids: sel, start: pt, startPx: px, moved: false, base: q.c.s }; return; } }
      }
      const hit = hitUnit(q.scene, v, px.x, px.y);
      if (!hit) return;
      take(e);
      const add = e.shiftKey || e.ctrlKey || e.metaKey;
      let next = new Set(q.selected);
      if (add) { if (next.has(hit)) next.delete(hit); else next.add(hit); }
      else if (!next.has(hit)) next = new Set([hit]);
      for (const k of [...next]) if (k.startsWith("area:")) next.delete(k);
      setSelected(next);
      if (q.edit && next.has(hit)) drag.current = { kind: "move", ids: [...next], start: pt, startPx: px, moved: false, base: q.c.s };
    };
    const md = (e: MouseEvent) => { if (drag.current || (props.current.edit && props.current.tool !== "select" && !ui(e) && e.button === 0)) take(e); };
    const move = (e: PointerEvent) => {
      const q = props.current;
      const { pt, px } = at(e);
      const d = drag.current;
      if (!d) {
        if (q.tool === "select") { const h = hitUnit(q.scene, view(), px.x, px.y); setHover((o) => (o === h ? o : h)); container.style.cursor = h ? "pointer" : ""; }
        return;
      }
      if (!d.moved && px.distanceTo(d.startPx) < 3) return;
      if (!d.moved && !q.record) { drag.current = null; p.onStatus("Turn on Record (R) to move or turn units at the playhead.", "error"); return; }
      d.moved = true;
      const base = compileFor(vault, note, d.base);
      if (typeof base === "string") return;
      if (d.kind === "rotate") {
        const cu = base.units.find((u) => u.u.id === d.ids[0]);
        const st = cu ? unitAt(cu, q.T) : null;
        if (!st) return;
        const facing = Math.round(((Math.atan2(pt[0] - st.pos[0], -(pt[1] - st.pos[1])) * 180) / Math.PI + 360) % 360);
        setDraft(setKey(d.base, base.clock, d.ids[0], q.T, { facing }));
        setDragInfo({ x: px.x, y: px.y, text: `${facing}°` });
        return;
      }
      let dx = pt[0] - d.start[0], dy = pt[1] - d.start[1];
      if (q.skirmish && d.ids.length === 1) {
        const cu = base.units.find((u) => u.u.id === d.ids[0]);
        const st = cu ? unitAt(cu, q.T) : null;
        if (st) {
          const to = q.snap([st.pos[0] + dx, st.pos[1] + dy]);
          dx = to[0] - st.pos[0]; dy = to[1] - st.pos[1];
          const cells = q.grid ? Math.max(Math.abs(Math.round(dx / q.grid.size)), Math.abs(Math.round(dy / q.grid.size))) : 0;
          const unitsLabel = mapUnits ?? "";
          setDragInfo({ x: px.x, y: px.y, text: `${cells} square${cells === 1 ? "" : "s"}${q.grid ? ` (${Math.round(cells * q.grid.size * 10) / 10} ${unitsLabel})` : ""}` });
        }
      } else setDragInfo(null);
      setDraft(moveUnits(d.base, base, d.ids, q.T, dx, dy));
    };
    const up = (e: PointerEvent) => {
      const d = drag.current;
      drag.current = null;
      setDragInfo(null);
      const q = props.current;
      if (d?.moved) {
        const cur = draftRef.current;
        if (cur) {
          const names = d.ids.map((id) => q.c.s.units.find((u) => u.id === id)?.name ?? id);
          void q.commit(`${d.kind === "rotate" ? "Turn" : "Move"} ${names.length > 2 ? `${names.length} units` : names.join(" and ")} at ${fmt(q.T)}`, cur);
        }
        return;
      }
      // a click on empty ground: an area, a child scenario, or clear the selection
      const dp = downPx.current;
      const { pt, px } = at(e);
      if (!dp || px.distanceTo(dp) > 4 || d || ui(e) || q.tool !== "select") return;
      const area = [...q.scene.frame.areas].reverse().find((a) => inShape(pt, { kind: "area", polys: a.polys }));
      if (area) { setSelected(new Set(["area:" + area.id])); return; }
      if (!(e.shiftKey || e.ctrlKey)) setSelected(new Set());
    };
    const dbl = (e: MouseEvent) => {
      const q = props.current;
      if (ui(e)) return;
      if (q.edit && ["path", "area", "arrow"].includes(q.tool)) { take(e); finishShape.current(); return; }
      const { pt } = at(e);
      const ch = q.children.find((x) => Math.abs(pt[0] - x.pos[0]) <= Math.max(x.size / 2, 8 / view().scale) && Math.abs(pt[1] - x.pos[1]) <= Math.max(x.size / 2, 8 / view().scale));
      if (ch && !q.player) { take(e); p.onOpenBattle(ch.path, q.c.clock.world(Math.max(q.T, ch.T0))); }
    };
    container.addEventListener("pointerdown", down, true);
    container.addEventListener("mousedown", md, true);
    container.addEventListener("pointermove", move);
    winOn("pointerup", up);
    container.addEventListener("dblclick", dbl, true);
    return () => {
      container.removeEventListener("pointerdown", down, true);
      container.removeEventListener("mousedown", md, true);
      container.removeEventListener("pointermove", move);
      winOff("pointerup", up);
      container.removeEventListener("dblclick", dbl, true);
      container.style.cursor = "";
    };
  }, [handle, vault, note]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { handle?.container.classList.toggle("battle-tool", edit && tool !== "select"); }, [handle, edit, tool]);
  useEffect(() => () => handle?.container.classList.remove("battle-tool"), [handle]);

  // ---- keyboard
  useEffect(() => {
    if (p.viewer) return;   // the player window is driven by the GM
    const key = (e: KeyboardEvent) => {
      const tg = e.target as HTMLElement | null;
      if (tg && (tg.tagName === "INPUT" || tg.tagName === "TEXTAREA" || tg.tagName === "SELECT" || tg.isContentEditable)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === " ") { e.preventDefault(); setPlaying((x) => !x); }
      else if (e.key === "Escape") {
        if (ptsRef.current.length) setPts([]);
        else if (toolRef.current !== "select") setTool("select");
        else if (present) setPresent(false);
        else setSelected(new Set());
      } else if (e.key === "Enter" && ptsRef.current.length) { e.preventDefault(); finishShape.current(); }
      else if (e.key === "Backspace" && ptsRef.current.length) { e.preventDefault(); setPts((d) => d.slice(0, -1)); }
      else if (e.key.toLowerCase() === "r" && editRef.current) setRecord((x) => !x);
      else if ((e.key === "ArrowRight" || e.key === "ArrowLeft") && present) {
        const cc = cRef.current, t = TRef.current;
        const stops = [...cc.phases.map((x) => x.T0), ...cc.moments.map((m) => m.T), cc.end].sort((a, b) => a - b);
        const n = e.key === "ArrowRight" ? stops.find((x) => x > t + 1e-6) : [...stops].reverse().find((x) => x < t - 1e-6);
        setT(n ?? 0);
      }
    };
    winOn("keydown", key);
    return () => winOff("keydown", key);
  }, [present, setT]);

  // ---- actions
  const close = () => p.onClose(c.clock.world(T));
  const setSymbols = (v: string) => {
    const prev = vault.fileText(CONFIG);
    const doc = parseDocument(prev ?? "");
    doc.set("unit-symbols", v);
    void p.run(`Unit symbols: ${v}`, [{ kind: "setText", path: CONFIG, text: doc.toString({ lineWidth: 0 }), baseText: prev }]);
  };
  const promote = (unitId: string) => {
    const r = promoteUnitMutations(vault, s, unitId, p.scenarioPath);
    if (typeof r === "string") { p.onStatus(r, "error"); return; }
    void p.run(`Promote ${s.units.find((u) => u.id === unitId)?.name} to a note`, r.ms);
  };
  const commitBorders = (areaId: string) => {
    const a = s.areas.find((x) => x.id === areaId), st = frame.areas.find((x) => x.id === areaId);
    const rp = linkPath(vault, a?.region);
    const rn = rp ? vault.get(rp) : undefined;
    if (!a || !st || !rn) { p.onStatus("The area needs a region note and a shape at the playhead.", "error"); return; }
    const dayNow = Math.floor(c.clock.world(T));
    const target = vault.shapeAt(rn, dayNow)?.space ?? rn.place?.space ?? p.space;
    const polys = target === p.space ? st.polys : st.polys.map((poly) => poly.map((ring) => ring.map((q) => vault.pointIn(target, p.space, q) ?? q)));
    const ms = newVersionMutations(vault, rn, dayNow, { shape: { kind: "area", polys }, space: target });
    if (typeof ms === "string") { p.onStatus(ms, "error"); return; }
    void p.run(`Commit ${a.label ?? a.id} as the border of ${rn.title} on ${vault.calendars.fc(dayNow, "day", vault.time.noteTime(rn).calendar)}`, ms);
  };
  const addCamera = () => {
    if (!handle) return;
    const ctr = fromLL(handle.map.getCenter());
    const t = c.clock.format(T);
    void commit(`Camera at ${fmt(T)}`, setList(s, "camera", [...s.camera.filter((k) => k.t !== t), { t, center: [Math.round(ctr[0] * 100) / 100, Math.round(ctr[1] * 100) / 100] as Pt, zoom: handle.map.getZoom() }].sort((a, b) => (c.clock.parse(a.t) ?? 0) - (c.clock.parse(b.t) ?? 0))));
  };
  const retimeKeys = (sel: KeySel[], dT: number) => {
    let n = retime(s, c.clock, sel.filter((k) => k.lane === "unit").map((k) => ({ unit: k.id, index: k.index })), dT);
    for (const k of sel.filter((x) => x.lane === "area")) n = retimeAreaKey(n, c.clock, k.id, k.index, dT);
    setKeys([]);
    void commit(`Retime ${sel.length} keyframe${sel.length > 1 ? "s" : ""} by ${dT > 0 ? "+" : ""}${skirmish ? `${Math.round(dT / snapOf(c))} turn${Math.abs(Math.round(dT / snapOf(c))) === 1 ? "" : "s"}` : world ? `${Math.round(dT / 1440)} days` : `${dT} min`}`, n);
  };
  const deleteKeys = (sel: KeySel[]) => {
    const n: Scenario = JSON.parse(JSON.stringify(s));
    for (const u of n.units) { const drop = new Set(sel.filter((k) => k.lane === "unit" && k.id === u.id).map((k) => k.index)); u.track = u.track.filter((_, i) => !drop.has(i)); }
    for (const a of n.areas) { const drop = new Set(sel.filter((k) => k.lane === "area" && k.id === a.id).map((k) => k.index)); a.keys = a.keys.filter((_, i) => !drop.has(i)); }
    setKeys([]);
    void commit(`Delete ${sel.length} keyframe${sel.length > 1 ? "s" : ""}`, n);
  };
  const nt = vault.time.noteTime(note);
  const dateLabel = vault.calendars.fc(Math.floor(c.clock.world(T)), "day", nt.calendar);
  const phase = frame.phase;
  const caption = phase ? sections.find((x) => x.heading.toLowerCase() === (phase.narrative?.match(/#([^\]|]+)/)?.[1] ?? phase.name).toLowerCase()) : undefined;

  return (
    <div className={"battle" + (present ? " present" : "") + (edit ? " editing" : "")} style={split !== null && !present ? { gridTemplateColumns: `minmax(0, 1fr) 5px ${Math.round(split * 1000) / 10}%` } : undefined}>
      <div className="battle-main">
        <header className="battle-head">
          {parentBattle && !present && <button onClick={() => p.onOpenBattle(parentBattle.path, c.clock.world(T))} title="Back to the battle this is part of, at this moment">↑ {parentBattle.title}</button>}
          <b className="battle-title">{note.title}</b>
          <span className="muted">{dateLabel}{skirmish ? ` · ${timeLabel(c.clock, T)}` : ""}</span>
          <div className="spacer" />
          {!present && <>
            <label className="chk"><input type="checkbox" checked={show.trails} onChange={(e) => setShow({ ...show, trails: e.target.checked })} /> Trails</label>
            <label className="chk"><input type="checkbox" checked={show.arrows} onChange={(e) => setShow({ ...show, arrows: e.target.checked })} /> Phase arrows</label>
            <label className="chk"><input type="checkbox" checked={show.labels} onChange={(e) => setShow({ ...show, labels: e.target.checked })} /> Labels</label>
            <select value={style} onChange={(e) => setSymbols(e.target.value)} aria-label="Unit symbols" title="Unit symbols for this world (unit-symbols in config.yaml)">
              <option value="fantasy">Fantasy symbols</option><option value="nato">NATO symbols</option><option value="custom">Custom symbols</option>
            </select>
            {!vault.player && <select value={player ? "player" : "gm"} onChange={(e) => setPlayer(e.target.value === "player")} aria-label="Who is watching" title="Player view hides secret units, areas and moments">
              <option value="gm">GM view</option><option value="player">Player view</option>
            </select>}
            <button onClick={() => setSummary(c.phases.findIndex((x) => x === phase) >= 0 ? c.phases.findIndex((x) => x === phase) : null)} title="A history-book diagram of the battle or a phase, to export">Summary</button>
            <button onClick={() => setPresent(true)} title="Full window, player view, the camera follows its keyframes (Esc leaves)">Present</button>
            <button className={edit ? "on" : ""} onClick={() => { setEdit(!edit); setRecord(false); setTool("select"); setPts([]); }} disabled={player} title={vault.player ? "The players' view can't be edited" : player ? "Switch to the GM view to edit" : "Edit units, keyframes and phases"}>{edit ? "Done editing" : "Edit"}</button>
            {p.onAlone && <button className={p.alone ? "on" : ""} aria-pressed={p.alone} onClick={() => p.onAlone!(!p.alone)} title={p.alone ? "Show the Explorer, the map and the Inspector again" : "Give the battle the whole window: the other panels come back when it closes"} data-testid="battle-alone">Battle only</button>}
            <button onClick={close} title="Back to the map, at the battle's current moment">Close</button>
          </>}
          {present && !p.viewer && <button onClick={() => setPresent(false)}>Leave presentation</button>}
        </header>
        {p.warnings.length > 0 && !present && <div className="banner warn slim">{p.scenarioPath}: {p.warnings.slice(0, 3).join("; ")}{p.warnings.length > 3 ? ` and ${p.warnings.length - 3} more` : ""}</div>}
        <div className="map-pane">
          {p.map}
          {p.overlay}
          {edit && (
            <div className="battle-overlay battle-tools map-editor-ui">
              <button className={"rec" + (record ? " on" : "")} onClick={() => setRecord(!record)} title="Record (R): moving, turning or changing a unit creates or updates a keyframe at the playhead">● Rec</button>
              {TOOLS.map(([k, label, tip]) => <button key={k} className={tool === k ? "on" : ""} onClick={() => { setTool(k); setPts([]); }} title={tip}>{label}</button>)}
              {tool === "unit" && <>
                <select value={newKind.side} onChange={(e) => setNewKind({ ...newKind, side: e.target.value })} aria-label="Side of new units"><option value="">No side</option>{Object.keys(s.sides).map((id) => <option key={id} value={id}>{names(id)}</option>)}</select>
                <select value={newKind.kind} onChange={(e) => setNewKind({ ...newKind, kind: e.target.value })} aria-label="Kind of new units">{UNIT_KINDS.map((k) => <option key={k}>{k}</option>)}</select>
              </>}
              <button onClick={addCamera} title="Presentation mode moves the view to here at this time">Camera here</button>
            </div>
          )}
          {edit && tool !== "select" && <div className="map-hint">{TOOLS.find((t) => t[0] === tool)![2]}{pts.length ? ` · ${pts.length} point${pts.length > 1 ? "s" : ""} · Enter finishes, Backspace removes the last, Esc cancels` : ""}</div>}
          {dragInfo && <div className="battle-overlay drag-info" style={{ left: dragInfo.x + 14, top: dragInfo.y - 10 }}>{dragInfo.text}</div>}
          {present && (
            <div className="battle-overlay caption">
              <div className="cap-phase">{phase?.name ?? note.title}<span>{skirmish ? timeLabel(c.clock, T) : dateLabel + (world ? "" : " · " + timeLabel(c.clock, T))}</span></div>
              {caption && <p>{caption.text.split(/\n{2,}/)[0].replace(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]/g, (_m, a, b) => b ?? a).replace(/[*_`]/g, "")}</p>}
              {frame.moments.filter((m) => m.age < 30).map(({ m }) => <div key={m.id} className="cap-moment">{m.icon ?? "★"} {m.text}</div>)}
            </div>
          )}
          {void imgTick}
        </div>
        {!p.viewer && <BattleBar c={c} calendar={calendar} T={T} setT={setT} playing={playing} setPlaying={setPlaying} speed={speed} setSpeed={setSpeed} loop={loop} setLoop={setLoop} dateLabel={dateLabel} player={player} fmt={fmt} />}
        {edit && <DopeSheet c={c} T={T} setT={setT} fmt={fmt} selected={selected} keys={keys} setKeys={setKeys} player={player}
          onSelect={(id, add) => setSelected((cur) => { const n = new Set(add ? cur : []); if (add && n.has(id)) n.delete(id); else n.add(id); return n; })}
          onSelectGroup={(ids) => setSelected(new Set(ids))} onRetime={retimeKeys} onDelete={deleteKeys} sideColor={colors} sideName={names} />}
      </div>
      {!present && <Split value={split} onChange={setSplit} />}
      {!present && <BattlePanel vault={vault} note={note} c={c} T={T} setT={setT} fmt={fmt} selected={selected} setSelected={setSelected} player={player} edit={edit} sections={sections}
        commit={(label, next) => void commit(label, next)} onOpen={p.onOpen} onPromote={promote} onStatus={p.onStatus} onCommitBorders={commitBorders} sideColor={colors} sideName={names}
        children={children} onOpenChild={(cp) => { const ch = children.find((x) => x.path === cp); p.onOpenBattle(cp, c.clock.world(Math.max(T, ch?.T0 ?? T))); }} />}
      {summary !== undefined && <SummaryDialog vault={vault} c={c} space={p.space} units={mapUnits} title={note.title} date={vault.calendars.fc(nt.from, "day", nt.calendar)} phase={summary} setPhase={setSummary}
        sideColor={colors} sideName={names} style={style} friendly={Object.keys(s.sides)[0]} player={player} notePath={note.path} run={p.run} onStatus={p.onStatus} onClose={() => setSummary(undefined)} />}
    </div>
  );
}

/** The rotate handle: just in front of a unit. */
function handlePos(sc: Scene, v: { ox: number; oy: number; scale: number }, u: Scene["frame"]["units"][number]): [number, number] {
  const b = unitBox(sc, v, u);
  const r = (b.token ? b.w / 2 : b.symbol ? b.h / 2 : b.h / 2) + 12;
  return [b.x + Math.sin(b.rot) * r, b.y - Math.cos(b.rot) * r];
}

// ---------- summary mode ----------

function SummaryDialog(p: { vault: Vault; c: Compiled; space: string; units?: string; title: string; date: string; phase: number | null; setPhase: (x: number | null) => void; sideColor: (s?: string) => string; sideName: (s?: string) => string; style: SymbolStyle; friendly?: string; player: boolean; notePath: string; run: Run; onStatus: BattleProps["onStatus"]; onClose: () => void }) {
  const { c } = p;
  const ph = p.phase !== null ? c.phases[p.phase] : undefined;
  const svg = useMemo(() => summarySvg({
    vault: p.vault, c, space: p.space, units: p.units, title: p.title,
    subtitle: ph ? `${p.date} · Phase ${p.phase! + 1}: ${ph.name} (${c.clock.format(ph.T0)} – ${c.clock.format(ph.T1)})` : `${p.date}${c.phases.length ? ` · ${c.phases.length} phases` : ""}`,
    phase: p.phase, sideColor: p.sideColor, sideName: p.sideName, style: p.style, friendly: p.friendly, player: p.player,
  }), [p.vault, c, p.space, p.units, p.title, p.date, p.phase, ph, p.sideColor, p.sideName, p.style, p.friendly, p.player]);
  const base = `${p.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}${ph ? `-phase-${p.phase! + 1}` : ""}`;
  const saveToVault = async () => {
    const folder = p.notePath.includes("/") ? p.notePath.slice(0, p.notePath.lastIndexOf("/")) : "";
    const path = `${folder ? folder + "/" : ""}${base}.svg`;
    const prev = p.vault.fileText(path);
    const ok = await p.run(`Export ${base}.svg`, [prev !== null ? { kind: "setText", path, text: svg, baseText: prev } : { kind: "create", path, text: svg }]);
    if (ok) p.onStatus(`Saved ${path}`);
  };
  return (
    <div className="modal-backdrop" onClick={p.onClose}>
      <div className="modal summary" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Summary diagram">
        <div className="modal-head">
          <h3>Summary</h3>
          <select value={p.phase ?? ""} onChange={(e) => p.setPhase(e.target.value === "" ? null : Number(e.target.value))} aria-label="Which part">
            <option value="">Whole battle</option>
            {c.phases.map((x, i) => <option key={x.id} value={i}>Phase {i + 1}: {x.name}</option>)}
          </select>
          <div className="spacer" />
          <button onClick={() => download(`${base}.svg`, new Blob([svg], { type: "image/svg+xml" }))}>Download SVG</button>
          <button onClick={() => svgToPng(svg).then((b) => download(`${base}.png`, b)).catch((e) => p.onStatus(String(e.message ?? e), "error"))}>Download PNG</button>
          <button onClick={saveToVault} title="Save the SVG next to the battle note">Save SVG in vault</button>
          <button onClick={p.onClose}>Close</button>
        </div>
        <div className="summary-img" dangerouslySetInnerHTML={{ __html: svg }} data-testid="summary-svg" />
        {p.player ? <p className="muted">Player view: secret units, areas and moments are left out.</p> : <p className="muted">GM view: secrets are included. Switch to the player view to leave them out.</p>}
      </div>
    </div>
  );
}

// ---------- setup: give a history note a scenario ----------

function BattleSetup(p: BattleProps & { note: NoteRecord; errors: string[] }) {
  const { vault, note } = p;
  const isSkirmish = vault.schemas.isA(note.type, "skirmish");
  const isWar = vault.schemas.isA(note.type, "war") || vault.schemas.isA(note.type, "journey") || vault.schemas.isA(note.type, "spread");
  const anchored = vault.spacesAnchoredAt(note.path).map((d) => d.name);
  const bm = linkPath(vault, typeof note.data["battle-map"] === "string" ? note.data["battle-map"] : undefined);
  const bmSpace = bm ? vault.maps().find((m) => m.path === bm)?.space : undefined;
  const options = [...new Set([...(bmSpace ? [bmSpace] : []), ...anchored, ...(note.place ? [note.place.space] : []), vault.defaultSpace, ...vault.spaces()])];
  const [scale, setScale] = useState<"field" | "skirmish" | "world">(isWar ? "world" : isSkirmish ? "skirmish" : "field");
  const [space, setSpace] = useState(isWar ? (note.place?.space ?? vault.defaultSpace) : bmSpace ?? anchored[0] ?? (note.place ? "new" : vault.defaultSpace));
  const [start, setStart] = useState(isSkirmish ? "12:00" : "06:00");
  const [end, setEnd] = useState("14:00");
  const sides = useMemo(() => suggestSides(vault, note), [vault, note]);
  const existing = typeof note.data.scenario === "string" ? note.data.scenario : undefined;
  const create = async () => {
    const r = setupMutations(vault, note, { scale: scale === "world" ? "world" : scale, space, start: scale === "world" ? "00:00" : start, end, sides });
    if (typeof r === "string") { p.onStatus(r, "error"); return; }
    if (await p.run(`Create the scenario of ${note.title}`, r.ms)) p.onSpace(r.space);
  };
  return (
    <div className="battle-setup">
      <div className="battle-setup-card">
        <h2>{note.title}</h2>
        {existing && p.errors.length > 0 ? <>
          <p>The scenario {existing} can't be opened:</p>
          <ul className="errors">{p.errors.map((e) => <li key={e}>{e}</li>)}</ul>
          <p className="muted">Fix the file (it's JSON), or remove the note's <code>scenario</code> property to start a new one.</p>
        </> : <>
          <p>Give this {note.type} a scenario: units, keyframes and phases you can play like a video. It's saved as a <code>.scenario.json</code> file next to the note.</p>
          <label>Scale
            <select value={scale} onChange={(e) => setScale(e.target.value as typeof scale)}>
              <option value="field">Field battle: units of hundreds, clock times</option>
              <option value="skirmish">Skirmish: tokens on a grid, rounds and turns</option>
              <option value="world">War or journey: armies across the world, days</option>
            </select>
          </label>
          <label>Map
            <select value={space} onChange={(e) => setSpace(e.target.value)}>
              {scale !== "world" && <option value="new" disabled={!note.place}>New {scale === "skirmish" ? "battle map" : "battlefield"}, anchored at {note.title}{note.place ? "" : " (place the note first)"}</option>}
              {options.map((o) => <option key={o} value={o}>{vault.maps(o)[0]?.title ?? o} ({o}{vault.spaceDef(o).units ? `, ${vault.spaceDef(o).units}` : ""})</option>)}
            </select>
          </label>
          {scale !== "world" && <div className="row">
            <label>Starts<input value={start} onChange={(e) => setStart(e.target.value)} placeholder="06:00" /></label>
            {scale === "field" && <label>Ends<input value={end} onChange={(e) => setEnd(e.target.value)} placeholder="14:00" /></label>}
          </div>}
          <div><b>Sides</b> {Object.keys(sides).length ? Object.entries(sides).map(([id, d]) => <span key={id} className="chip" style={{ borderColor: d.color }}>{d.faction ?? id}</span>) : <span className="muted">none yet: from the note's <code>sides</code> or faction participants; add them later in Setup</span>}</div>
          {!note.place && scale !== "world" && <p className="muted">To draw it on its own battlefield, first drag the note onto the world map where it happened; the battlefield is anchored there and the battle plays in place on the world map.</p>}
          {!vault.time.noteTime(note).dated && <p className="error">The note needs a date (fc-date) first.</p>}
          <div className="row"><button className="primary" onClick={create} disabled={!vault.time.noteTime(note).dated}>Create scenario</button></div>
        </>}
        <button onClick={() => p.onClose()}>Back to the map</button>
      </div>
      <div className="map-pane hidden-map">{p.map}</div>
    </div>
  );
}
