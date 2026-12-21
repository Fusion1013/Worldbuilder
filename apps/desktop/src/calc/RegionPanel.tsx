/**
 * A region's settlement system (POPULATION.md §9): what its land can feed against its settlements
 * and their farmers, the rank-size rule on a log-log chart, market-town spacing, and gravity migration.
 */
import { useMemo } from "react";
import { formatHa, regionReport, round, type Cursor, type NoteRecord, type PopulationOverrides, type Vault } from "@worldbuilder/core";

interface Props { vault: Vault; version: number; cursor: Cursor; note: NoteRecord; over: PopulationOverrides; onSelect: (path: string) => void }

const fmt = (x: number) => Math.round(x).toLocaleString("en-US");

function RankSize({ rows }: { rows: { title: string; population: number; rank: number; expected: number; flag?: string }[] }) {
  if (rows.length < 2) return null;
  const W = 360, H = 220, P = { l: 46, r: 10, t: 10, b: 26 };
  const maxP = Math.max(...rows.map((r) => Math.max(r.population, r.expected)));
  const minP = Math.max(1, Math.min(...rows.map((r) => r.population)) / 2);
  const lx = (rank: number) => P.l + (Math.log10(rank) / Math.log10(Math.max(2, rows.length))) * (W - P.l - P.r);
  const ly = (p: number) => H - P.b - ((Math.log10(Math.max(p, minP)) - Math.log10(minP)) / (Math.log10(maxP * 1.2) - Math.log10(minP))) * (H - P.t - P.b);
  const decades: number[] = [];
  for (let d = 10 ** Math.ceil(Math.log10(minP)); d <= maxP * 1.2; d *= 10) decades.push(d);
  return (
    <svg className="pop-chart small" viewBox={`0 0 ${W} ${H}`} data-testid="rank-size" role="img" aria-label="Rank-size chart">
      {decades.map((d) => <g key={d}><line x1={P.l} x2={W - P.r} y1={ly(d)} y2={ly(d)} className="grid" /><text x={P.l - 4} y={ly(d) + 4} textAnchor="end">{d >= 1000 ? `${d / 1000}k` : d}</text></g>)}
      {rows.map((r) => <text key={r.rank} x={lx(r.rank)} y={H - 8} textAnchor="middle">{r.rank}</text>)}
      <line x1={lx(1)} y1={ly(rows[0].population)} x2={lx(rows.length)} y2={ly(rows[0].population / rows.length)} className="k-line"><title>The rank-size rule: the n-th largest is 1/n of the largest</title></line>
      {rows.map((r) => <circle key={r.title} cx={lx(r.rank)} cy={ly(r.population)} r={4.5} className={"anchor" + (r.flag ? " flagged" : "")}><title>{r.rank}. {r.title}: {fmt(r.population)} (rule: {fmt(r.expected)}){r.flag ? `, ${r.flag} for its rank` : ""}</title></circle>)}
    </svg>
  );
}

export function RegionPanel({ vault, version, cursor, note, over, onSelect }: Props) {
  const t = cursor ?? vault.present() ?? 0;
  const r = useMemo(() => regionReport(vault, note, t, over), [vault, version, note, t, over]);   // eslint-disable-line react-hooks/exhaustive-deps
  const title = (p: string) => vault.get(p)?.title ?? p;
  const rs = vault.population.regions;
  return (
    <div className="region-panel" data-testid="region-panel">
      <div className="cards">
        <div className="card"><span>Its land can feed</span><b className="big" data-testid="region-capacity">{fmt(r.capacity)}</b><span className="muted">people, towns and farmers</span></div>
        <div className="card"><span>Usable land</span><b className="big">{formatHa(r.usableHa)}</b><span className="muted">of {formatHa(r.areaHa)}: {round(r.landShare * 100)} % land, fields {round(r.usableShare * 100)} % as good as open land</span></div>
        <div className="card"><span>Settlements and their farmers</span><b className="big">{fmt(r.fed)}</b><span className="muted">{fmt(r.towns)} in {r.settlements.length} settlements, {fmt(r.rural)} farming for them</span></div>
        <div className="card"><span>Of what it can feed</span><b className="big" data-testid="region-use">{r.capacity > 0 ? `${round(r.use * 100, r.use < 0.1 ? 1 : 0)} %` : "—"}</b><span className="muted">{r.use > 1 ? "more than the land feeds" : "the rest is room to grow, or villages not in the vault"}</span></div>
      </div>
      {r.hints.length > 0 && <ul className="calc-hints">{r.hints.map((h) => <li key={h}>{h}</li>)}</ul>}
      <div className="region-grid">
        <div>
          <h4>Rank and size</h4>
          <RankSize rows={r.settlements} />
          <div className="muted small">Real settlement systems roughly follow the rank-size rule: the second city half the first, the third a third. Flagged ones are more than {rs.rankTolerance}× off. A hint, not a rule.</div>
        </div>
        <table className="svc-table" data-testid="region-settlements">
          <thead><tr><th>#</th><th>Settlement</th><th className="num">People</th><th className="num">Farmers</th><th className="num">Rule</th><th className="num">Pull</th></tr></thead>
          <tbody>{r.settlements.map((s) => (
            <tr key={s.path} className={s.flag ? "flagged" : ""}>
              <td>{s.rank}</td><td><button className="linkish" onClick={() => onSelect(s.path)}>{s.title}</button>{s.secret && <span className="gm">GM</span>}</td>
              <td className="num">{fmt(s.population)}</td><td className="num muted">{s.rural ? fmt(s.rural) : "—"}</td>
              <td className="num muted">{s.rank > 1 ? `${fmt(s.expected)}${s.flag ? ` (${s.flag})` : ""}` : ""}</td>
              <td className="num" title={s.attractWhy.join("; ")}>{round(s.attract, 2)}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      <h4>Market towns</h4>
      {r.spacing.length ? <ul className="small" data-testid="region-spacing">{r.spacing.map((s) => (
        <li key={s.a + s.b}>{s.kind === "gap" ? "Gap" : "Overlap"}: <button className="linkish" onClick={() => onSelect(s.a)}>{title(s.a)}</button> and <button className="linkish" onClick={() => onSelect(s.b)}>{title(s.b)}</button> are {round(s.km)} km apart{s.kind === "gap" ? `; about ${Math.max(1, Math.round(s.km / rs.marketSpacingKm) - 1)} market town${Math.round(s.km / rs.marketSpacingKm) - 1 > 1 ? "s" : ""} could sit between them (around ${round(s.mid[0])}, ${round(s.mid[1])})` : `, closer than half a day's round trip: they compete for the same market`}.</li>
      ))}</ul> : <div className="muted small">Every market town is between {rs.marketSpacingKm / 2} and {rs.marketSpacingKm * 2} km from the next.</div>}
      <h4>Migration a year</h4>
      {r.migration.length ? <table className="svc-table" data-testid="region-migration"><tbody>{r.migration.slice(0, 12).map((m) => (
        <tr key={m.from + m.to} title={m.why}><td>{title(m.from)} → {title(m.to)}</td><td className="num">{fmt(m.people)}</td><td className="muted small">{m.why}</td></tr>
      ))}</tbody></table> : <div className="muted small">No settlement draws people from another.</div>}
      <div className="muted small">Pull is room to grow (1 − people ÷ what its land feeds), work (businesses per head) and safety (−0.5 after a war, sack or siege in the last five years), plus a note's own <code>attract</code>. People move toward a stronger pull in proportion to its size over distance squared, up to {round(rs.migrationRate * 100, 1)} % a year. {round(r.ms)} ms.</div>
    </div>
  );
}
