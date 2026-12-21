/**
 * Visual aids (POPULATION.md §10.2): the food flow (Sankey), sensitivity (tornado) and a benchmark
 * ladder of real and the vault's own settlements.
 */
import { useMemo } from "react";
import { benchmarkLadder, foodFlow, formatHa, round, tornado, type Cursor, type NoteInputs, type NoteRecord, type PopulationOverrides, type PopulationResult, type Vault } from "@worldbuilder/core";

interface Props {
  vault: Vault; version: number; cursor: Cursor; note?: NoteRecord;
  inputs?: NoteInputs; over: PopulationOverrides; r: PopulationResult;
  direction: "land" | "capacity"; population: number; areaHa: number;
  onSelect: (path: string) => void;
}

const fmt = (x: number) => Math.round(x).toLocaleString("en-US");
const tons = (kg: number) => kg >= 1e6 ? `${round(kg / 1e6, 1)} kt` : `${fmt(kg / 1000)} t`;
const COLORS: Record<string, string> = { fields: "#d8c26a", imports: "#4ea8de", seed: "#8a7a4a", losses: "#7a5a4a", grain: "#e8c46a", milling: "#9a8a6a", town: "#c9a15a", farmers: "#6fa27a", exports: "#4ea8de" };

function Sankey({ r }: { r: PopulationResult }) {
  const f = useMemo(() => foodFlow(r), [r]);
  if (!f.links.length) return <div className="muted small">No grain to follow.</div>;
  const W = 560, H = 230, colX = [10, 230, 450], nodeW = 14;
  const value = (id: string) => Math.max(f.links.filter((l) => l.from === id).reduce((a, l) => a + l.kg, 0), f.links.filter((l) => l.to === id).reduce((a, l) => a + l.kg, 0));
  const total = Math.max(...[0, 1, 2].map((c) => f.nodes.filter((n) => n.column === c).reduce((a, n) => a + value(n.id), 0)));
  const gap = 10, k = (H - 20 - gap * 4) / total;
  const pos = new Map<string, { x: number; y: number; h: number; outY: number; inY: number }>();
  for (const c of [0, 1, 2]) {
    let y = 10;
    for (const n of f.nodes.filter((x) => x.column === c)) { const h = Math.max(2, value(n.id) * k); pos.set(n.id, { x: colX[c], y, h, outY: y, inY: y }); y += h + gap; }
  }
  return (
    <svg className="pop-chart sankey" viewBox={`0 0 ${W + 110} ${H}`} data-testid="sankey" role="img" aria-label="Where the grain comes from and goes">
      {f.links.map((l) => {
        const a = pos.get(l.from)!, b = pos.get(l.to)!, h = Math.max(1, l.kg * k);
        const y1 = a.outY + h / 2, y2 = b.inY + h / 2;
        a.outY += h; b.inY += h;
        const x1 = a.x + nodeW, x2 = b.x, mx = (x1 + x2) / 2;
        return <path key={l.from + l.to} d={`M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`} stroke={COLORS[l.to] ?? "#888"} strokeOpacity={0.45} strokeWidth={h} fill="none"><title>{l.from} → {l.to}: {tons(l.kg)} a year</title></path>;
      })}
      {f.nodes.map((n) => { const p = pos.get(n.id)!; return <g key={n.id}><rect x={p.x} y={p.y} width={nodeW} height={p.h} fill={COLORS[n.id] ?? "#888"} /><text x={p.x + nodeW + 4} y={p.y + p.h / 2 + 4} className="sankey-label">{n.label} · {tons(value(n.id))}</text></g>; })}
    </svg>
  );
}

function Tornado({ vault, inputs, over, direction, population, areaHa }: Pick<Props, "vault" | "inputs" | "over" | "direction" | "population" | "areaHa">) {
  const t = useMemo(() => tornado(vault.population, inputs, over, direction, direction === "land" ? population : areaHa), [vault, inputs, over, direction, population, areaHa]);
  const bars = t.bars.slice(0, 10);
  if (!bars.length) return null;
  const W = 560, rowH = 20, H = bars.length * rowH + 24, L = 170;
  const lo = Math.min(...bars.map((b) => Math.min(b.low, b.high))), hi = Math.max(...bars.map((b) => Math.max(b.low, b.high)));
  const x = (v: number) => L + ((v - lo) / Math.max(1e-9, hi - lo)) * (W - L - 10);
  const show = (v: number) => (direction === "land" ? formatHa(v) : fmt(v));
  return (
    <svg className="pop-chart tornado" viewBox={`0 0 ${W} ${H}`} data-testid="tornado" role="img" aria-label="Which inputs matter most">
      <line x1={x(t.base)} x2={x(t.base)} y1={4} y2={H - 18} className="cursor-line" />
      {bars.map((b, i) => {
        const y = 6 + i * rowH;
        return <g key={b.key}>
          <text x={L - 6} y={y + 12} textAnchor="end">{b.label}</text>
          <rect x={Math.min(x(b.low), x(t.base))} y={y} width={Math.abs(x(b.low) - x(t.base))} height={rowH - 6} className="t-low"><title>{b.label} −20 %: {show(b.low)}</title></rect>
          <rect x={Math.min(x(b.high), x(t.base))} y={y} width={Math.abs(x(b.high) - x(t.base))} height={rowH - 6} className="t-high"><title>{b.label} +20 %: {show(b.high)}</title></rect>
        </g>;
      })}
      <text x={x(t.base)} y={H - 4} textAnchor="middle">{show(t.base)}</text>
    </svg>
  );
}

export function ChartsPanel(p: Props) {
  const ladder = useMemo(() => benchmarkLadder(p.vault, p.note, p.direction === "land" ? p.population : Math.round(p.r.population), p.cursor), [p.vault, p.version, p.note, p.population, p.direction, p.r, p.cursor]);   // eslint-disable-line react-hooks/exhaustive-deps
  const max = Math.log10(Math.max(...ladder.map((b) => b.population)) * 1.3), min = Math.log10(Math.max(50, Math.min(...ladder.map((b) => b.population)) / 1.5));
  return (
    <div className="charts-panel" data-testid="charts-panel">
      <h4>Where the grain goes</h4>
      <Sankey r={p.r} />
      <h4>What matters most</h4>
      <div className="muted small">Each input moved 20 % down (dark) and up (light): the {p.direction === "land" ? "land needed" : "people the land feeds"}. The longest bars are worth deciding carefully.</div>
      <Tornado vault={p.vault} inputs={p.inputs} over={p.over} direction={p.direction} population={p.population} areaHa={p.areaHa} />
      <h4>For scale</h4>
      <div className="ladder" data-testid="benchmark-ladder">
        {[...ladder].reverse().map((b) => (
          <div key={b.label + b.population} className={"ladder-row" + (b.self ? " self" : "") + (b.path && !b.self ? " vault" : "")}>
            <span className="ladder-label">{b.path && !b.self ? <button className="linkish" onClick={() => p.onSelect(b.path!)}>{b.label}</button> : b.label}</span>
            <span className="ladder-bar"><i style={{ width: `${Math.max(1, ((Math.log10(b.population) - min) / (max - min)) * 100)}%` }} /></span>
            <span className="num">{fmt(b.population)}</span>
            {b.note && <span className="muted small">{b.note}</span>}
          </div>
        ))}
      </div>
      <div className="muted small">Real figures are rough estimates. Log scale.</div>
    </div>
  );
}
