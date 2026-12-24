/**
 * Scenarios inside an ordinary map (§9.6.3, §9.7): a war's armies and control areas follow the time
 * bar; a battle on the cursor's day can be played in place, projected through its nested space.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { stateAt, timeLabel, type Cursor, type Pt, type Vault } from "@worldbuilder/core";
import type { MapHandle } from "../mapcoords.ts";
import { drawScene, SceneLayer, type Scene, type SymbolStyle } from "../scenariodraw.ts";
import { sideColor } from "./common.ts";

interface Props {
  vault: Vault;
  version: number;
  handle: MapHandle | null;
  space: string;
  cursor: Cursor;
  player?: boolean;
  onOpenBattle: (path: string, atWorld?: number) => void;
}

export function InlinePlayback(p: Props) {
  const { vault, handle, space, cursor } = p;
  const day = cursor === null ? null : Math.floor(cursor);
  // scenarios that play in this space or one nested inside it, and are on at the cursor
  const active = useMemo(() => {
    if (cursor === null) return [];
    const out: { path: string; title: string; world: boolean; compiled: ReturnType<Vault["scenarios"]>[number]["compiled"]; project?: (q: Pt) => Pt; projScale: number; units?: string; sides: ReturnType<typeof sideColor> }[] = [];
    for (const r of vault.scenarios()) {
      const c = r.compiled;
      const w0 = c.clock.world(0), w1 = c.clock.world(c.end);
      const world = c.clock.scale === "world";
      if (world ? cursor < w0 || cursor > w1 + 1 : day! < Math.floor(w0) || day! > Math.floor(w1)) continue;
      let project: ((q: Pt) => Pt) | undefined, projScale = 1;
      if (r.space !== space) {
        if (!vault.spaceChain(r.space).includes(space)) continue;
        const a = vault.pointIn(space, r.space, [0, 0]), b = vault.pointIn(space, r.space, [1000, 0]);
        if (!a || !b) continue;
        projScale = (b[0] - a[0]) / 1000;
        project = (q: Pt) => vault.pointIn(space, r.space, q) ?? q;
      }
      out.push({ path: r.note.path, title: r.note.title, world, compiled: c, project, projScale, units: vault.spaceDef(r.space).units, sides: sideColor(vault, c.s) });
    }
    return out;
  }, [vault, p.version, space, day, cursor === null]);   // eslint-disable-line react-hooks/exhaustive-deps

  // a battle played in place: its own playhead
  const [playing, setPlaying] = useState<{ path: string; T: number; run: boolean } | null>(null);
  useEffect(() => { if (playing && !active.some((a) => a.path === playing.path)) setPlaying(null); }, [active]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!playing?.run) return;
    let last = performance.now(), raf = 0;
    const tick = (now: number) => {
      const dt = (now - last) / 1000; last = now;
      setPlaying((cur) => {
        if (!cur?.run) return cur;
        const a = active.find((x) => x.path === cur.path);
        if (!a) return null;
        const T = cur.T + dt * Math.max(1, a.compiled.end / 40);   // the whole battle in about 40 s
        return T >= a.compiled.end ? { ...cur, T: a.compiled.end, run: false } : { ...cur, T };
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing?.run, active]);   // eslint-disable-line react-hooks/exhaustive-deps

  const style = (["fantasy", "nato", "custom"].includes(vault.config.unitSymbols ?? "") ? vault.config.unitSymbols : "fantasy") as SymbolStyle;
  const layer = useRef<any>(null);
  useEffect(() => {
    if (!handle || !(handle.map as any)._mapPane) return;   // a map being replaced
    const l = new (SceneLayer as any)("wbInline", 440);
    l.addTo(handle.map);
    layer.current = l;
    return () => { l.remove(); layer.current = null; };
  }, [handle]);
  useEffect(() => {
    const l = layer.current;
    if (!l) return;
    if (!active.length) { l.setDraw(null); return; }
    l.setDraw((g: CanvasRenderingContext2D, v: any) => {
      for (const a of active) {
        const c = a.compiled;
        // wars follow the time bar; a battle shows its start, or where its in-place playhead is
        const T = a.world ? c.clock.fromWorld(cursor!) : playing?.path === a.path ? playing.T : 0;
        const frame = stateAt(c, T, { player: p.player });
        const zoomedOut = a.projScale * v.scale < 0.05;
        const sc: Scene = {
          c, frame, units: a.units, style, sideColor: a.sides, friendly: Object.keys(c.s.sides)[0], selected: new Set(), trails: a.world || playing?.path === a.path,
          trailWindow: a.world ? 1440 * 30 : 45, arrows: false, labels: !zoomedOut || a.world, player: p.player, project: a.project, projScale: a.projScale,
          compact: a.world || zoomedOut, alpha: a.world || playing?.path === a.path ? 1 : 0.85,
        };
        drawScene(g, v, sc);
      }
    });
  }, [active, playing, cursor, style, p.player, handle]);

  // several: one line that opens the list, which stays open while one plays
  const [open, setOpen] = useState(false);
  const battles = active.filter((a) => !a.world);
  if (!battles.length) return null;
  return (
    <div className="inline-battles map-editor-ui" data-testid="inline-battles">
      {battles.length > 1 && <button className="inline-more" aria-expanded={open} data-testid="battles-today" onClick={() => setOpen(!open)}>⚔ {battles.length} battles today {open ? "▴" : "▾"}</button>}
      {(battles.length === 1 || open ? battles : battles.filter((a) => a.path === playing?.path)).map((a) => {
        const on = playing?.path === a.path;
        const T = on ? playing!.T : 0;
        return (
          <div key={a.path} className="inline-battle">
            <b>⚔ {a.title}</b>
            <button onClick={() => setPlaying(on ? { ...playing!, run: !playing!.run } : { path: a.path, T: 0, run: true })} aria-label={on && playing!.run ? "Pause" : "Play here"} title="Play the battle in place on this map">{on && playing!.run ? "❚❚" : "▶ Play here"}</button>
            <input type="range" min={0} max={a.compiled.end} step={a.compiled.end / 400} value={T} aria-label={`${a.title} time`} onChange={(e) => setPlaying({ path: a.path, T: Number(e.target.value), run: false })} />
            <span className="muted">{timeLabel(a.compiled.clock, T)}</span>
            <button onClick={() => p.onOpenBattle(a.path, a.compiled.clock.world(T))} title="Open the battle view">Open</button>
          </div>
        );
      })}
    </div>
  );
}
