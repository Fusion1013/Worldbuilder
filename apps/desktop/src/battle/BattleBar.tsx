import { useRef } from "react";
import { timeLabel, type Calendar, type Compiled } from "@worldbuilder/core";

export const PHASE_COLORS = ["#3d5a80", "#7b4b94", "#2a6f4f", "#8d5524", "#5c677d", "#9c2c3a"];

/** Speeds in scenario minutes per real second. Weeks, months and years are the calendar's. */
export function speedsFor(c: Compiled, cal: Calendar): { label: string; v: number }[] {
  if (c.clock.scale === "skirmish") {
    const turn = c.clock.roundLength / 60 / c.clock.turns;
    return [{ label: "1 turn = 2 s", v: turn / 2 }, { label: "1 turn = 1 s", v: turn }, { label: "1 round = 1 s", v: turn * c.clock.turns }];
  }
  if (c.clock.scale === "world") return [{ label: "1 day = 1 s", v: 1440 }, { label: "1 week = 1 s", v: 1440 * (cal.def.weekdays?.length || 7) }, { label: "1 month = 1 s", v: 1440 * Math.round(cal.meanYear / cal.regularMonths) }, { label: "1 year = 1 s", v: 1440 * cal.meanYear }];
  return [{ label: "1 min = 1 s", v: 1 }, { label: "5 min = 1 s", v: 5 }, { label: "10 min = 1 s", v: 10 }, { label: "30 min = 1 s", v: 30 }];
}

interface Props {
  c: Compiled;
  calendar: Calendar;
  T: number;
  setT: (T: number) => void;
  playing: boolean;
  setPlaying: (p: boolean) => void;
  speed: number;
  setSpeed: (v: number) => void;
  loop: boolean;
  setLoop: (v: boolean) => void;
  /** World date label for the current time. */
  dateLabel: string;
  player: boolean;
  /** Time labels: clock times, turns, or dates in a war. */
  fmt: (T: number) => string;
}

export function BattleBar(p: Props) {
  const { c, T } = p;
  const track = useRef<HTMLDivElement>(null);
  const end = Math.max(c.end, 1e-6);
  const pct = (t: number) => `${Math.max(0, Math.min(100, (t / end) * 100))}%`;
  const stops = [...new Set([...c.keyTimes, ...c.moments.filter((m) => !(p.player && m.secret)).map((m) => m.T), ...c.phases.flatMap((ph) => [ph.T0, ph.T1]), 0, c.end])].sort((a, b) => a - b);
  const step = (dir: 1 | -1) => {
    p.setPlaying(false);
    if (c.clock.scale === "skirmish") {
      const turn = c.clock.roundLength / 60 / c.clock.turns;
      const k = Math.round(T / turn) + dir;
      p.setT(Math.max(0, Math.min(c.end, k * turn)));
      return;
    }
    const next = dir > 0 ? stops.find((s) => s > T + 1e-6) : [...stops].reverse().find((s) => s < T - 1e-6);
    p.setT(next ?? (dir > 0 ? c.end : 0));
  };
  const scrub = (e: React.PointerEvent) => {
    const el = track.current!;
    const at = (x: number) => { const r = el.getBoundingClientRect(); p.setT(Math.max(0, Math.min(1, (x - r.left) / r.width)) * c.end); };
    at(e.clientX);
    el.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => at(ev.clientX);
    const up = () => { el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", up); };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
  };
  const speeds = speedsFor(c, p.calendar);
  return (
    <div className="battle-bar">
      <div className="bb-row">
        <button onClick={() => step(-1)} title="Previous keyframe, moment or turn" aria-label="Step back">◀◀</button>
        <button className="play" onClick={() => { if (!p.playing && T >= c.end - 1e-6) p.setT(0); p.setPlaying(!p.playing); }} aria-label={p.playing ? "Pause" : "Play"} title="Play or pause (Space)">{p.playing ? "❚❚" : "▶"}</button>
        <button onClick={() => step(1)} title="Next keyframe, moment or turn" aria-label="Step forward">▶▶</button>
        <select value={speeds.find((s) => Math.abs(s.v - p.speed) < 1e-9) ? p.speed : speeds[0].v} onChange={(e) => p.setSpeed(Number(e.target.value))} aria-label="Speed">
          {speeds.map((s) => <option key={s.label} value={s.v}>{s.label}</option>)}
        </select>
        <label className="chk" title="Loop the current phase"><input type="checkbox" checked={p.loop} onChange={(e) => p.setLoop(e.target.checked)} /> Loop phase</label>
        <b className="bb-time" data-testid="battle-time">{timeLabel(c.clock, T) || p.dateLabel}</b>
        <span className="muted">{c.clock.scale !== "world" ? p.dateLabel : ""}</span>
      </div>
      <div className="bb-track" ref={track} onPointerDown={scrub} role="slider" aria-label="Battle time" aria-valuemin={0} aria-valuemax={c.end} aria-valuenow={T}
        tabIndex={0} onKeyDown={(e) => { if (e.key === "ArrowRight") { e.preventDefault(); step(1); } if (e.key === "ArrowLeft") { e.preventDefault(); step(-1); } }}>
        {c.phases.map((ph, i) => (
          <div key={ph.id} className={"bb-phase" + (T >= ph.T0 && T < ph.T1 ? " on" : "")} style={{ left: pct(ph.T0), width: `calc(${pct(ph.T1)} - ${pct(ph.T0)})`, background: PHASE_COLORS[i % PHASE_COLORS.length] }}
            title={`${ph.name}: ${p.fmt(ph.T0)} – ${p.fmt(ph.T1)}`}
            onPointerDown={(e) => { e.stopPropagation(); p.setT(ph.T0); }}>
            <span>{ph.name}</span>
          </div>
        ))}
        {c.keyTimes.map((t) => <i key={"k" + t} className="bb-key" style={{ left: pct(t) }} />)}
        {c.moments.filter((m) => !(p.player && m.secret)).map((m) => <i key={m.id} className="bb-moment" style={{ left: pct(m.T) }} title={`${p.fmt(m.T)} ${m.text}`}>{m.icon ?? "★"}</i>)}
        <div className="bb-head" style={{ left: pct(T) }} />
      </div>
      <div className="bb-ticks">
        <span>{p.fmt(0)}</span>
        {c.phases.slice(1).map((ph) => <span key={ph.id} style={{ left: pct(ph.T0) }}>{p.fmt(ph.T0)}</span>)}
        <span className="end">{p.fmt(c.end)}</span>
      </div>
    </div>
  );
}
