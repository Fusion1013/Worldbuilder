import { useRef, useState } from "react";
import type { Compiled } from "@worldbuilder/core";
import { PHASE_COLORS } from "./BattleBar.tsx";

export interface KeySel { lane: "unit" | "area"; id: string; index: number }

interface Props {
  c: Compiled;
  T: number;
  setT: (T: number) => void;
  fmt: (T: number) => string;
  selected: Set<string>;
  onSelect: (id: string, add: boolean) => void;
  onSelectGroup: (ids: string[]) => void;
  keys: KeySel[];
  setKeys: (k: KeySel[]) => void;
  onRetime: (keys: KeySel[], dT: number) => void;
  onDelete: (keys: KeySel[]) => void;
  sideColor: (side?: string) => string;
  sideName: (side?: string) => string;
  player: boolean;
}

/** Snap step for retiming: a minute, a turn, or a day. */
export function snapOf(c: Compiled): number {
  return c.clock.scale === "skirmish" ? c.clock.roundLength / 60 / c.clock.turns : c.clock.scale === "world" ? 1440 : 1;
}

export function DopeSheet(p: Props) {
  const { c } = p;
  const track = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<number>(0);
  const end = Math.max(c.end, 1e-6);
  const pct = (t: number) => `${(t / end) * 100}%`;
  const snap = snapOf(c);
  const isSel = (lane: KeySel["lane"], id: string, index: number) => p.keys.some((k) => k.lane === lane && k.id === id && k.index === index);
  // lanes: units by side, then group; then areas
  const units = c.units.filter((u) => !(p.player && u.u.secret));
  const sides = [...new Set(units.map((u) => u.u.side ?? ""))];
  const timeAt = (clientX: number) => { const r = track.current!.getBoundingClientRect(); return Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * c.end; };

  const startDrag = (e: React.PointerEvent, k: KeySel, T: number) => {
    e.stopPropagation();
    const add = e.shiftKey || e.ctrlKey || e.metaKey;
    const sel = isSel(k.lane, k.id, k.index) ? p.keys : add ? [...p.keys, k] : [k];
    p.setKeys(sel);
    p.setT(T);
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const x0 = e.clientX, w = track.current!.getBoundingClientRect().width;
    let dT = 0;
    const move = (ev: PointerEvent) => { dT = Math.round(((ev.clientX - x0) / w) * c.end / snap) * snap; setDrag(dT); };
    const up = () => {
      el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", up);
      setDrag(0);
      if (dT) { p.onRetime(sel, dT); p.setT(Math.max(0, T + dT)); }
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
  };

  const lane = (id: string, label: React.ReactNode, color: string, keys: { T: number; index: number; status?: string }[], kind: KeySel["lane"], selected: boolean, onLabel: (e: React.MouseEvent) => void) => (
    <div key={kind + id} className={"ds-lane" + (selected ? " sel" : "")}>
      <button className="ds-label" onClick={onLabel} title={kind === "unit" ? "Select (Shift: add)" : "Area"}>
        <i style={{ background: color }} />{label}
      </button>
      <div className="ds-keys" onPointerDown={(e) => { p.setKeys([]); p.setT(timeAt(e.clientX)); }}>
        {keys.map((k) => {
          const sel = isSel(kind, id, k.index);
          const t = sel ? k.T + drag : k.T;
          return <i key={k.index} className={"ds-key" + (sel ? " sel" : "") + (k.status ? " st-" + k.status : "")} style={{ left: pct(t) }}
            title={`${p.fmt(k.T)}${k.status ? " · " + k.status : ""}`} onPointerDown={(e) => startDrag(e, { lane: kind, id, index: k.index }, k.T)} />;
        })}
      </div>
    </div>
  );

  return (
    <div className="dope-sheet" tabIndex={0} aria-label="Dope sheet"
      onKeyDown={(e) => { if ((e.key === "Delete" || e.key === "Backspace") && p.keys.length) { e.preventDefault(); p.onDelete(p.keys); } }}>
      <div className="ds-lane ds-ruler">
        <div className="ds-label muted">{p.keys.length ? `${p.keys.length} keyframe${p.keys.length > 1 ? "s" : ""} selected · drag to retime · Delete removes` : "Keyframes"}</div>
        <div className="ds-keys" ref={track} onPointerDown={(e) => p.setT(timeAt(e.clientX))}>
          {c.phases.map((ph, i) => <div key={ph.id} className="ds-phase" style={{ left: pct(ph.T0), width: `calc(${pct(ph.T1)} - ${pct(ph.T0)})`, background: PHASE_COLORS[i % PHASE_COLORS.length] }}>{ph.name}</div>)}
        </div>
      </div>
      <div className="ds-body">
        {sides.map((side) => {
          const list = units.filter((u) => (u.u.side ?? "") === side);
          const groups = [...new Set(list.map((u) => u.u.group ?? ""))];
          return (
            <div key={side} className="ds-side">
              <div className="ds-side-head" style={{ color: p.sideColor(side || undefined) }}>{p.sideName(side || undefined)}</div>
              {groups.map((g) => (
                <div key={g}>
                  {g && <button className="ds-group" onClick={() => p.onSelectGroup(list.filter((u) => u.u.group === g).map((u) => u.u.id))} title="Select the whole group">▸ {g}</button>}
                  {list.filter((u) => (u.u.group ?? "") === g).map((u) => lane(u.u.id, u.u.name, p.sideColor(u.u.side), u.keys.map((k) => ({ T: k.T, index: k.index, status: k.raw.status })), "unit", p.selected.has(u.u.id),
                    (e) => p.onSelect(u.u.id, e.shiftKey || e.ctrlKey || e.metaKey)))}
                </div>
              ))}
            </div>
          );
        })}
        {c.areas.filter((a) => !(p.player && a.a.secret)).length > 0 && <div className="ds-side-head muted">Areas</div>}
        {c.areas.filter((a) => !(p.player && a.a.secret)).map((a) => lane(a.a.id, a.a.label ?? a.a.id, a.a.color ?? "#adb5bd", a.keys.map((k) => ({ T: k.T, index: k.index })), "area", p.selected.has("area:" + a.a.id), () => p.onSelect("area:" + a.a.id, false)))}
        <div className="ds-playhead" style={{ left: `calc(var(--ds-label) + (100% - var(--ds-label)) * ${p.T / end})` }} />
      </div>
    </div>
  );
}
