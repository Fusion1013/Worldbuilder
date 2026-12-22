/**
 * Population over time (POPULATION.md §6): the curve through the note's dated values, what the land
 * can feed (K), events with their effects, the fitted rate of every span with its hints, linking a
 * fall to the event that explains it, and Apply with a preview of the keys it would write.
 */
import { useMemo, useRef, useState } from "react";
import {
  applyPlan, FIT_BY, foodSecurity, GROWTH_MODELS, noteInputs, pyramid, resolveCoefficients, round, simulate,
  type ApplyOptions, type Cursor, type FitBy, type GrowthModel, type Mutation, type NoteRecord, type PopEvent, type PopulationOverrides, type Simulation, type SimSpan, type SpeciesDef, type Vault,
} from "@worldbuilder/core";

interface Props {
  vault: Vault;
  version: number;
  cursor: Cursor;
  note: NoteRecord;
  /** The calculator's what-ifs (a modifier, a yield): the curve and its band follow them. */
  over?: PopulationOverrides;
  run: (label: string, ms: Mutation[]) => Promise<boolean>;
  onSelect: (path: string) => void;
  onCursor?: (t: number) => void;
}

const KIND_COLORS: Record<string, string> = { plague: "#8fbf5a", famine: "#d9a03f", siege: "#c0504d", sack: "#e0413b", battle: "#e06666", war: "#9d0208", fire: "#f08a3c", flood: "#4ea8de", storm: "#7fa7c9", harvest: "#d8c26a" };
const MODEL_LABEL: Record<GrowthModel, string> = { exponential: "Exponential", logistic: "Logistic", components: "Components" };
const W = 860, H = 300, PAD = { l: 56, r: 14, t: 26, b: 28 };

const niceStep = (span: number, n: number) => { const raw = span / n, p = 10 ** Math.floor(Math.log10(raw)); return [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw) ?? raw; };
const fmtP = (x: number) => Math.round(x).toLocaleString("en-US");
const pct = (x: number) => `${round(x * 100, Math.abs(x) < 0.01 ? 2 : 1)} %/yr`;

function effectText(e: PopEvent, year: number): string {
  const yrs = (w: { from: number; to: number }) => `${round((w.to - w.from) / year, 1)} yr`;
  const bits: string[] = [];
  if (e.instant > 0) bits.push(`${round(e.instant * 100)} % at once`);
  if (e.mortality) bits.push(`+${round(e.mortality.value * 100, 1)} % deaths a year for ${yrs(e.mortality)}`);
  if (e.birth) bits.push(`+${round(e.birth.value * 100, 1)} % births for ${yrs(e.birth)} after`);
  if (e.yield) bits.push(`harvest ×${e.yield.value} for ${yrs(e.yield)}`);
  if (e.imports) bits.push(`imports ${round(e.imports.value * 100)} % for ${yrs(e.imports)}`);
  return bits.join(", ") || "no effect on the population";
}

const SPECIES_COLORS = ["#e8c46a", "#8fbf5a", "#4ea8de", "#d9a03f", "#c0504d", "#9b7fd4"];

/** A population pyramid: age bands up, half each side. */
function PyramidChart({ sp, rate }: { sp: SpeciesDef; rate: number }) {
  const p = pyramid(sp, rate);
  const W = 200, rowH = 9, H = p.bins.length * rowH + 16, mid = W / 2;
  const max = Math.max(...p.bins.map((b) => b.share)) / 2;
  return (
    <div className="pyramid" data-testid={`pyramid-${sp.id}`}>
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label={`${sp.label} by age`}>
        {[...p.bins].reverse().map((b, i) => {
          const w = (b.share / 2 / max) * (mid - 30);
          return <g key={b.from}>
            <rect x={mid - w} y={i * rowH} width={w} height={rowH - 1} className="py-m" />
            <rect x={mid} y={i * rowH} width={w} height={rowH - 1} className="py-f" />
            {i % 4 === 0 && <text x={2} y={i * rowH + 8}>{Math.round(b.to)}</text>}
            <title>{Math.round(b.from)}–{Math.round(b.to)}: {round(b.share * 100, 1)} %</title>
          </g>;
        })}
        <text x={mid} y={H - 3} textAnchor="middle">{sp.label}</text>
      </svg>
      <div className="muted small">{round(p.adults * 100)} % adults · fighting strength {round(p.fighting * 100)} % · life {sp.life} yr</div>
    </div>
  );
}

export function PopulationTimeline({ vault, version, cursor, note, over, run, onSelect, onCursor }: Props) {
  const ownModel = typeof note.data["growth-model"] === "string" ? (note.data["growth-model"] as GrowthModel) : undefined;
  const ownFit = typeof note.data["growth-fit"] === "string" ? (note.data["growth-fit"] as FitBy) : undefined;
  const [model, setModel] = useState<GrowthModel | null>(null);
  const [fit, setFit] = useState<FitBy | null>(null);
  const [view, setView] = useState<"curve" | "components" | "species">("curve");
  const [band, setBand] = useState(false);
  const [apply, setApply] = useState<ApplyOptions & { open: boolean }>({ open: false, mode: "tolerance", years: 25, tolerance: 0.05, overwrite: false });

  const sim: Simulation = useMemo(() => simulate(vault, note, { model: model ?? undefined, fit: fit ?? undefined, over, runs: band ? 100 : 0 }), [vault, version, note, model, fit, over, band]);   // eslint-disable-line react-hooks/exhaustive-deps
  const plan = useMemo(() => (apply.open ? applyPlan(vault, note, sim, apply) : []), [apply, sim, vault, note]);
  const svgRef = useRef<SVGSVGElement>(null);

  if (!sim.anchors.length) return <div className="muted" data-testid="pop-timeline">{note.title} has no population to start a curve from.</div>;

  // ---- scales
  const pts = sim.points;
  const maxP = Math.max(...pts.map((p) => p.P), 1);
  const yMax = (() => { const s = niceStep(maxP * 1.15, 5); return Math.ceil((maxP * 1.15) / s) * s; })();
  const x = (d: number) => PAD.l + ((d - sim.from) / Math.max(1, sim.to - sim.from)) * (W - PAD.l - PAD.r);
  const y = (v: number) => H - PAD.b - (Math.min(v, yMax * 1.02) / yMax) * (H - PAD.t - PAD.b);
  const cal = vault.calendars.default;
  const yearOf = (d: number) => cal.fromWorld(d).year;
  const y0 = yearOf(sim.from), y1 = yearOf(sim.to);
  const yStep = niceStep(y1 - y0, 8);
  const xTicks: { d: number; label: string }[] = [];
  for (let yr = Math.ceil(y0 / yStep) * yStep; yr <= y1; yr += yStep) { const d = vault.calendars.parse(String(yr).padStart(4, "0")); if (!("error" in d)) xTicks.push({ d: d.from, label: String(yr) }); }
  const pStep = niceStep(yMax, 5);
  const yTicks: number[] = []; for (let v = 0; v <= yMax + 1e-9; v += pStep) yTicks.push(v);
  const path = (vals: { day: number; v: number }[]) => vals.map((p, i) => `${i ? "L" : "M"}${x(p.day).toFixed(1)},${y(p.v).toFixed(1)}`).join("");
  const curve = path(pts.map((p) => ({ day: p.day, v: p.P })));
  const kLine = path(pts.map((p) => ({ day: p.day, v: p.K })));

  // components: people a year, centred on zero
  const compMax = Math.max(1, ...pts.map((p) => Math.max(p.births, p.deaths, Math.abs(p.migration))));
  const yc = (v: number) => (H - PAD.b + PAD.t) / 2 - (v / compMax) * ((H - PAD.t - PAD.b) / 2);
  const cpath = (f: (p: (typeof pts)[number]) => number) => pts.map((p, i) => `${i ? "L" : "M"}${x(p.day).toFixed(1)},${yc(f(p)).toFixed(1)}`).join("");

  const onChartClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!onCursor || !svgRef.current) return;
    const r = svgRef.current.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    const d = sim.from + ((px - PAD.l) / (W - PAD.l - PAD.r)) * (sim.to - sim.from);
    if (d >= sim.from && d <= sim.to) onCursor(Math.round(d));
  };

  const link = (span: SimSpan, ev: PopEvent | null) => {
    const key = `population-cause@${span.to.date}`;
    void run(ev ? `Link ${note.title}'s fall to ${ev.title}` : `Unlink the cause of ${note.title}'s fall`, [ev ? { kind: "setProperty", path: note.path, key, value: `[[${ev.title}]]` } : { kind: "deleteProperty", path: note.path, key }]);
  };
  const writes = plan.filter((k) => !k.skipped);
  const doApply = () => void run(`Apply the population curve to ${note.title} (${writes.length} value${writes.length === 1 ? "" : "s"})`, writes.map((k) => ({ kind: "setProperty", path: note.path, key: k.key, value: k.value })))
    .then((ok) => { if (ok) setApply({ ...apply, open: false }); });
  const saveModel = () => void run(`Set ${note.title}'s growth model`, [
    ...(model && model !== ownModel ? [{ kind: "setProperty" as const, path: note.path, key: "growth-model", value: model }] : []),
    ...(fit && fit !== ownFit ? [{ kind: "setProperty" as const, path: note.path, key: "growth-fit", value: fit }] : []),
  ]).then((ok) => { if (ok) { setModel(null); setFit(null); } });

  return (
    <div className="pop-timeline" data-testid="pop-timeline">
      <div className="svc-head">
        <span className="seg small" role="group" aria-label="Growth model">
          {GROWTH_MODELS.map((m) => <button key={m} className={sim.model === m ? "on" : ""} onClick={() => setModel(m)} data-testid={`model-${m}`}>{MODEL_LABEL[m]}</button>)}
        </span>
        <span className="seg small" role="group" aria-label="Fit by">
          {FIT_BY.map((f) => <button key={f} className={sim.fit === f ? "on" : ""} onClick={() => setFit(f)} title={f === "rate" ? "Between dated values, solve for the growth rate" : "Solve for migration, with growth at the usual rate"} data-testid={`fit-${f}`}>Fit by {f}</button>)}
        </span>
        {(model !== null && model !== (ownModel ?? vault.population.growth.model)) || (fit !== null && fit !== (ownFit ?? vault.population.growth.fit))
          ? <span><button className="primary" onClick={saveModel}>Save to {note.title}</button> <button onClick={() => { setModel(null); setFit(null); }}>Discard</button></span> : null}
        <span className="seg small" role="group" aria-label="Show">
          <button className={view === "curve" ? "on" : ""} onClick={() => setView("curve")}>Curve</button>
          <button className={view === "components" ? "on" : ""} onClick={() => setView("components")} data-testid="view-components">Births, deaths, migration</button>
          {sim.species.length > 1 && <button className={view === "species" ? "on" : ""} onClick={() => setView("species")} data-testid="view-species">By species</button>}
        </span>
        <label className="small" title="100 runs with a harvest drawn each year: the band holds 80 % of them"><input type="checkbox" checked={band} onChange={(e) => setBand(e.target.checked)} data-testid="band-toggle" /> Monte Carlo band</label>
        <span className="muted small">{round(sim.ms)} ms</span>
      </div>

      <svg ref={svgRef} className="pop-chart" viewBox={`0 0 ${W} ${H}`} onClick={onChartClick} data-testid="pop-chart" role="img" aria-label={`${note.title}'s population from ${y0} to ${y1}`}>
        {xTicks.map((t) => <g key={t.d}><line x1={x(t.d)} x2={x(t.d)} y1={PAD.t} y2={H - PAD.b} className="grid" /><text x={x(t.d)} y={H - 8} textAnchor="middle">{t.label}</text></g>)}
        {view === "curve" ? <>
          {yTicks.map((v) => <g key={v}><line x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} className="grid" /><text x={PAD.l - 6} y={y(v) + 4} textAnchor="end">{v >= 1000 ? `${round(v / 1000, 1)}k` : v}</text></g>)}
          <path d={kLine} className="k-line"><title>K: the people the land within {vault.population.growth.capacityKm} km can feed</title></path>
          {sim.events.map((e) => (
            <g key={e.path + e.from} className="ev-mark" onClick={(ev) => { ev.stopPropagation(); onSelect(e.path); }}>
              <line x1={x(e.from)} x2={x(e.from)} y1={PAD.t - 6} y2={H - PAD.b} stroke={KIND_COLORS[e.kind] ?? "#aaa"} />
              <circle cx={x(e.from)} cy={PAD.t - 8} r={4} fill={KIND_COLORS[e.kind] ?? "#aaa"} />
              <title>{e.title} ({vault.calendars.format(e.from, "month")}) · {e.kind} · {e.via}: {effectText(e, sim.year)}</title>
            </g>
          ))}
          {sim.band && <path data-testid="mc-band" className="mc-band" d={`${sim.band.map((b, i) => `${i ? "L" : "M"}${x(b.day).toFixed(1)},${y(b.p90).toFixed(1)}`).join("")}${[...sim.band].reverse().map((b) => `L${x(b.day).toFixed(1)},${y(b.p10).toFixed(1)}`).join("")}Z`}><title>80 % of {sim.runs} runs with a harvest drawn each year fall in this band</title></path>}
          <path d={curve} className="p-line" />
          {sim.spans.map((s) => {
            const mid = (s.from.day + s.to.day) / 2;
            return x(s.to.day) - x(s.from.day) > 60 ? <text key={s.from.key} x={x(mid)} y={Math.min(y(s.from.population), y(s.to.population)) - 8} textAnchor="middle" className="span-label">{s.fitted === "cause" ? `${s.cause!.event.title}: −${round(s.cause!.loss * 100)} %` : s.fitted === "migration" ? `${fmtP(s.migrantsPerYear)}/yr in` : pct(s.rate)}</text> : null;
          })}
          {sim.anchors.map((a) => <circle key={a.key} cx={x(a.day)} cy={y(a.population)} r={4.5} className="anchor"><title>{a.key}: {fmtP(a.population)} (your value)</title></circle>)}
        </> : view === "species" ? <>
          {yTicks.map((v) => <g key={v}><line x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} className="grid" /><text x={PAD.l - 6} y={y(v) + 4} textAnchor="end">{v >= 1000 ? `${round(v / 1000, 1)}k` : v}</text></g>)}
          {sim.species.map((sp, k) => {
            const lower = (p: (typeof pts)[number]) => (p.bySpecies ?? [p.P]).slice(0, k).reduce((a, b) => a + b, 0);
            const upper = (p: (typeof pts)[number]) => lower(p) + (p.bySpecies?.[k] ?? (k === 0 ? p.P : 0));
            const d = `${pts.map((p, i) => `${i ? "L" : "M"}${x(p.day).toFixed(1)},${y(upper(p)).toFixed(1)}`).join("")}${[...pts].reverse().map((p) => `L${x(p.day).toFixed(1)},${y(lower(p)).toFixed(1)}`).join("")}Z`;
            return <path key={sp.id} d={d} fill={SPECIES_COLORS[k % SPECIES_COLORS.length]} fillOpacity={0.6} stroke="none"><title>{sp.label} (grows ×{sp.growth})</title></path>;
          })}
        </> : <>
          <line x1={PAD.l} x2={W - PAD.r} y1={yc(0)} y2={yc(0)} className="grid" />
          <text x={PAD.l - 6} y={yc(compMax) + 4} textAnchor="end">+{fmtP(compMax)}</text>
          <text x={PAD.l - 6} y={yc(-compMax) + 4} textAnchor="end">−{fmtP(compMax)}</text>
          <path d={cpath((p) => p.births)} className="c-births"><title>Births a year</title></path>
          <path d={cpath((p) => -p.deaths)} className="c-deaths"><title>Deaths a year</title></path>
          <path d={cpath((p) => p.migration)} className="c-mig"><title>Net migration a year</title></path>
          {pts.filter((p) => p.loss > 0).map((p) => <line key={p.day} x1={x(p.day)} x2={x(p.day)} y1={yc(0)} y2={yc(-Math.min(compMax, p.loss))} className="c-loss"><title>{fmtP(p.loss)} lost at once</title></line>)}
        </>}
        {cursor !== null && cursor >= sim.from && cursor <= sim.to && <line x1={x(cursor)} x2={x(cursor)} y1={PAD.t} y2={H - PAD.b} className="cursor-line" />}
      </svg>
      <div className="pop-legend muted small">
        {view === "curve" ? <><span><i className="sw p" /> population</span><span><i className="sw k" /> what the land and imports can feed (K)</span><span><i className="sw a" /> your dated values</span><span>● events (click to open)</span>{sim.band && <span><i className="sw band" /> 80 % of {sim.runs} runs · about {round(sim.famineYears ?? 0, 1)} famine years a century</span>}</>
          : view === "species" ? <>{sim.species.map((sp, k) => <span key={sp.id}><i className="sw" style={{ background: SPECIES_COLORS[k % SPECIES_COLORS.length] }} /> {sp.label}</span>)}</>
          : <><span><i className="sw b" /> births</span><span><i className="sw d" /> deaths</span><span><i className="sw m" /> net migration</span><span><i className="sw l" /> lost at once</span></>}
        {onCursor && <span>click the chart to move the time cursor</span>}
      </div>

      {sim.hints.length > 0 && <ul className="calc-hints">{sim.hints.map((h) => <li key={h}>{h}</li>)}</ul>}
      <AtCursor vault={vault} note={note} over={over} sim={sim} cursor={cursor} />
      <div className="pop-spans" data-testid="pop-spans">
        {sim.spans.map((s) => (
          <div key={s.from.key} className="pop-span" data-testid={`span-${s.to.date}`}>
            <div><b>{s.from.date} → {s.to.date}</b> <span className="muted">{fmtP(s.from.population)} → {fmtP(s.to.population)} · {s.model}{s.model !== sim.model ? " (above K)" : ""}</span></div>
            {s.hints.map((h) => <div key={h} className="small">{h}</div>)}
            {s.fitted === "cause"
              ? <div className="small"><button className="subtle mini" onClick={() => link(s, null)} data-testid={`unlink-${s.to.date}`}>Unlink {s.cause!.event.title}</button></div>
              : s.candidates.length > 0 && s.to.population < s.from.population && (
                <div className="small">Link the fall to: {s.candidates.slice(0, 3).map((e) => <button key={e.path} className="subtle mini" onClick={() => link(s, e)} data-testid={`link-${e.title}`} title={`${e.via}; writes ${`population-cause@${s.to.date}`} on ${note.title}`}>{e.title}</button>)}</div>
              )}
          </div>
        ))}
      </div>
      {sim.events.length > 0 && (
        <details className="pop-events" data-testid="pop-events">
          <summary>{sim.events.length} event{sim.events.length > 1 ? "s" : ""} affect {note.title}</summary>
          {sim.events.map((e) => (
            <div key={e.path + e.from} className="small">
              <span className="dot" style={{ background: KIND_COLORS[e.kind] ?? "#aaa" }} />
              <button className="linkish" onClick={() => onSelect(e.path)}>{e.title}</button> <span className="muted">{vault.calendars.format(e.from, "month")} · {e.kind} · {e.via} · {effectText(e, sim.year)}{e.own.length ? ` (the note sets ${e.own.join(", ")})` : ""}</span>
              {e.secret && <span className="badge gm">GM</span>}
            </div>
          ))}
        </details>
      )}

      <div className="pop-apply">
        {!apply.open ? <button onClick={() => setApply({ ...apply, open: true })} data-testid="apply-open">Apply to the note…</button> : <>
          <div className="svc-head">
            <b>Apply: write the curve as dated values</b>
            <span className="svc-actions">
              <select value={apply.mode} onChange={(e) => setApply({ ...apply, mode: e.target.value as ApplyOptions["mode"] })} aria-label="Which years">
                <option value="tolerance">where the curve bends</option><option value="interval">every few years</option>
              </select>
              {apply.mode === "interval"
                ? <label className="small">every <input type="number" min={1} value={apply.years} onChange={(e) => setApply({ ...apply, years: Math.max(1, Number(e.target.value) || 1) })} style={{ width: 60 }} /> years</label>
                : <label className="small">within <input type="number" min={1} max={50} value={Math.round((apply.tolerance ?? 0.05) * 100)} onChange={(e) => setApply({ ...apply, tolerance: Math.max(0.01, (Number(e.target.value) || 5) / 100) })} style={{ width: 50 }} /> %</label>}
              <label className="small"><input type="checkbox" checked={!!apply.overwrite} onChange={(e) => setApply({ ...apply, overwrite: e.target.checked })} /> replace my own values</label>
              <button className="primary" disabled={!writes.length} onClick={doApply} data-testid="apply-do">Apply {writes.length} value{writes.length === 1 ? "" : "s"}</button>
              <button onClick={() => setApply({ ...apply, open: false })}>Cancel</button>
            </span>
          </div>
          <table className="svc-table" data-testid="apply-preview">
            <tbody>{plan.map((k) => <tr key={k.key} className={k.skipped ? "none" : ""}><td>{k.key}</td><td className="num">{fmtP(k.value)}</td><td className="muted small">{k.skipped ? `kept: ${k.skipped} (${String(k.existing)})` : k.existing !== undefined ? `replaces ${String(k.existing)}` : "new"}</td></tr>)}</tbody>
          </table>
        </>}
      </div>
    </div>
  );
}

/** Food security and the age structure at the time cursor. */
function AtCursor({ vault, note, over, sim, cursor }: { vault: Vault; note: NoteRecord; over?: PopulationOverrides; sim: Simulation; cursor: Cursor }) {
  const t = cursor ?? vault.present();
  const pt = t === null ? undefined : sim.points.find((p) => p.day >= t) ?? sim.points.at(-1);
  if (!pt || t === null) return null;
  const c = resolveCoefficients(vault.population, noteInputs(vault, note, t), over);
  const fs = foodSecurity(pt.P, pt.K, pt.K0 ?? pt.K, c.values.get("variance")!.value, c.values.get("storage")!.value, c.year.months);
  // a stable population: the age structure of the span's natural increase, not of one famine year
  const span = sim.spans.find((sp) => t >= sp.from.day && t <= sp.to.day);
  const base = span && span.fitted !== "migration" ? span.rate : vault.population.growth.rate;
  const human: SpeciesDef = vault.population.species.get("human") ?? { id: "human", label: "Everyone", kcal: 1, growth: 1, life: 35, maturity: 16 };
  const peoples = sim.species.map((s) => vault.population.species.get(s.id) ?? { ...human, label: s.label });
  return (
    <div className="pop-at" data-testid="pop-at-cursor">
      <div>
        <h4>At {vault.calendars.format(Math.floor(t), "year")}</h4>
        <div className="small">{Math.round(pt.P).toLocaleString("en-US")} people; the land and imports feed {Math.round(pt.K).toLocaleString("en-US")}{pt.K0 !== undefined && pt.K0 < pt.K - 1 ? ` (${Math.round(pt.K0).toLocaleString("en-US")} from its own land)` : ""}.</div>
        <div className="small" data-testid="food-security">Food security: {fs.words} <span className="muted">(harvests swing {round(fs.cv * 100)} %, {round(fs.storage, 1)} months in store)</span></div>
        {(pt.famine ?? 0) > 0 && <div className="small warn-text">Hungry now: about {Math.round(pt.famine!).toLocaleString("en-US")} people a year die or leave.</div>}
      </div>
      <div className="pyramids">{peoples.map((sp, k) => <PyramidChart key={sp.id} sp={sp} rate={Math.max(-0.03, Math.min(0.03, base * (sim.species[k]?.growth ?? 1)))} />)}</div>
    </div>
  );
}
