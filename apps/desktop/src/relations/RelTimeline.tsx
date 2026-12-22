/** Timeline mode (RELATIONS.md §8.3): a lane per pair of notes, with a band for as long as each relation held. */
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { boardData, boardTimeline, valenceColor, type BoardEdge, type BoardSettings, type Cursor, type Vault } from "@worldbuilder/core";

const NAME = 230, ROW = 20;

export function RelTimeline({ vault, version, settings, expanded, match, cursor, onEdge, onHover }: { vault: Vault; version: number; settings: BoardSettings; expanded: string[]; match?: Parameters<typeof boardData>[4]; cursor: Cursor; onEdge: (e: BoardEdge) => void; onHover: (e: BoardEdge | null) => void }) {
  const t = useMemo(() => boardTimeline(vault, boardData(vault, { ...settings, time: undefined, past: true, stories: false }, null, expanded, match)), [vault, version, settings, expanded, match]);   // eslint-disable-line react-hooks/exhaustive-deps
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(900);
  useLayoutEffect(() => {
    const o = new ResizeObserver(() => box.current?.clientWidth && setW(box.current.clientWidth - 24));
    if (box.current) o.observe(box.current);
    return () => o.disconnect();
  }, []);
  const [zoom, setZoom] = useState<[number, number] | null>(null);
  const [from, to] = zoom ?? [t.from, t.to];
  const x = (d: number) => NAME + ((Math.max(from, Math.min(to, d)) - from) / (to - from)) * (w - NAME - 14);
  const year = (d: number) => vault.calendars.format(d, "year");
  const step = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000].find((s) => (s * vault.calendars.default.meanYear * (w - NAME)) / (to - from) > 60) ?? 2000;
  const ticks: { d: number; y: number }[] = [];
  const first = Number(/-?\d+/.exec(year(from))?.[0] ?? 0);
  for (let y = Math.ceil(first / step) * step, i = 0; i < 60; y += step, i++) { const r = vault.calendars.parse(y < 0 ? `-${String(-y).padStart(4, "0")}` : String(y).padStart(4, "0")); if ("error" in r) continue; if (r.from > to) break; if (r.from >= from) ticks.push({ d: r.from, y }); }
  let top = 26;
  const lanes = t.lanes.map((l) => { const y = top; top += l.rows.length * ROW + 6; return { ...l, y }; });
  const wheel = (e: React.WheelEvent) => {
    if (!e.ctrlKey) return;
    const r = box.current!.getBoundingClientRect(), at = from + ((e.clientX - r.left - 12 - NAME) / (w - NAME - 14)) * (to - from), k = Math.exp(e.deltaY * 0.002);
    const a = Math.max(t.from, at - (at - from) * k), b = Math.min(t.to, at + (to - at) * k);
    setZoom(b - a > 60 ? (a <= t.from && b >= t.to ? null : [a, b]) : zoom);
  };
  return (
    <div ref={box} className="bv-timeline" data-testid="board-timeline" onWheel={wheel}>
      <div className="muted small">{t.lanes.length} pairs. Parents and children are left out.{t.hidden > 0 && ` ${t.hidden} more don't fit: narrow the scope.`} {zoom ? <button className="linkish" onClick={() => setZoom(null)}>Show it all</button> : "Ctrl+wheel to zoom."}</div>
      <svg width={w} height={top + 6} role="img" aria-label="Relations over time">
        {ticks.map((k) => <g key={k.y} className="bv-ticks"><line x1={x(k.d)} x2={x(k.d)} y1={20} y2={top} /><text x={x(k.d)} y={13} textAnchor="middle">{k.y}</text></g>)}
        {lanes.map((l) => (
          <g key={l.id} data-testid="timeline-lane">
            <text x={NAME - 10} y={l.y + 13} textAnchor="end" className="bv-lane"><title>{l.title}</title>{l.title.length > 36 ? l.title.slice(0, 35) + "…" : l.title}</text>
            {l.rows.map((row, i) => row.filter((b) => b.to >= from && b.from <= to).map((b) => {
              const a = x(b.from), z = Math.max(a + 3, x(b.to)), e = b.edge, c = settings.colors === "feeling" ? valenceColor(e.valence) : e.color ?? "#868e96";
              const range = `${Number.isFinite(b.from) ? year(b.from) : "always"} to ${Number.isFinite(b.to) ? year(b.to) : "now on"}`;
              return (
                <g key={e.id + b.from} className={"bv-band" + (e.secret ? " secret" : "")} data-testid="timeline-band" onPointerEnter={() => onHover(e)} onPointerLeave={() => onHover(null)} onClick={() => onEdge(e)}>
                  <title>{`${e.label}, ${range}`}</title>
                  <rect x={a} y={l.y + i * ROW} width={z - a} height={ROW - 4} rx={4} fill={c} />
                  {z - a > e.label.length * 6.4 + 10 && <text x={Math.max(a, NAME) + 6} y={l.y + i * ROW + 12}>{e.label}</text>}
                </g>
              );
            }))}
          </g>
        ))}
        {cursor !== null && cursor >= from && cursor <= to && <g className="bv-now"><line x1={x(cursor)} x2={x(cursor)} y1={18} y2={top} /></g>}
      </svg>
      {!t.lanes.length && <div className="bv-empty muted">None of these relations says when it held.</div>}
    </div>
  );
}
