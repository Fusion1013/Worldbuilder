/**
 * A settlement's trade (POPULATION.md §4.4): its access and import cap, where its grain comes from
 * over roads, rivers and the sea, who depends on it, and what a siege or blockade does at the cursor.
 */
import { useMemo } from "react";
import { blockedAt, round, tradeFor, type Cursor, type NoteRecord, type Vault } from "@worldbuilder/core";

interface Props { vault: Vault; version: number; cursor: Cursor; note: NoteRecord; onSelect: (path: string) => void }

const fmt = (x: number) => Math.round(x).toLocaleString("en-US");
const MODE: Record<string, string> = { sea: "by sea", river: "by river", road: "by road", land: "overland", portal: "through a portal" };

export function TradePanel({ vault, version, cursor, note, onSelect }: Props) {
  const t = cursor ?? vault.present() ?? 0;
  const r = useMemo(() => tradeFor(vault, note, t), [vault, version, note, t]);   // eslint-disable-line react-hooks/exhaustive-deps
  const blocks = useMemo(() => [...blockedAt(vault, t).values()], [vault, version, t]);   // eslint-disable-line react-hooks/exhaustive-deps
  const title = (p: string) => vault.get(p)?.title ?? p;
  const node = r.node;
  const link = (p: string) => <button className="linkish" onClick={() => onSelect(p)}>{title(p)}</button>;
  const got = node && node.need > 0 ? r.flowsIn.reduce((a, f) => a + f.people, 0) / node.need : 1;
  return (
    <div className="trade-panel" data-testid="trade-panel">
      {!node ? <div className="muted">{note.title} has no place or population at this date.</div> : <>
        <div className="cards">
          <div className="card"><span>Access</span><b className="big">{node.access.replace("-", " ")}</b><span className="muted">{node.accessWhy}</span></div>
          <div className="card"><span>Import cap</span><b className="big">{round(node.cap * 100)} %</b><span className="muted">of its grain, at most</span></div>
          <div className="card"><span>Imports</span><b className="big" data-testid="trade-delivered">{node.need > 0 ? `${round(got * 100)} %` : "none"}</b><span className="muted">{node.need > 0 ? `of ${round(node.importShare * 100)} % of its grain arrives (${fmt(node.need * got)} people's worth)` : "it feeds itself"}</span></div>
          <div className="card"><span>Its land and imports feed</span><b className="big">{fmt(r.kWithImports)}</b><span className="muted">{fmt(r.kLocal)} from its own land; {fmt(r.kAsked)} with every import it asks for</span></div>
        </div>
        {node.blocked && <div className="banner warn slim" data-testid="trade-blocked">{node.blocked.title} closes {note.title}: no grain comes in, and none passes through.</div>}
        {r.hints.length > 0 && <ul className="calc-hints">{r.hints.map((h) => <li key={h}>{h}</li>)}</ul>}
        {node.population < r.kAsked && node.population > r.kWithImports && <ul className="calc-hints"><li>Hungry: {fmt(node.population)} people on food for {fmt(r.kWithImports)}. The Timeline shows what it does to them.</li></ul>}
        <h4>Where its grain comes from</h4>
        {r.flowsIn.length ? <table className="svc-table" data-testid="trade-sources"><tbody>{r.flowsIn.map((f) => (
          <tr key={f.from + f.cost}>
            <td>{f.fromSea ? <>The sea, landed at {link(f.from)}</> : <>{link(f.from)}'s exports</>}</td>
            <td className="num">{fmt(f.people)}</td>
            <td className="muted small">{f.route.length > 1 ? <>{f.route.map((p, i) => <span key={p}>{i ? " → " : ""}{title(p)}</span>)} · {f.modes.filter((m) => m !== "portal").map((m) => MODE[m]).join(", ")}{f.portals.map((p) => <span key={p}>{f.modes.length > f.portals.length || p !== f.portals[0] ? ", " : ""}through {link(p)}</span>)}</> : "here"} · cost {fmt(f.cost)}</td>
          </tr>
        ))}</tbody></table> : <div className="muted small">{node.need > 0 ? "Nothing reaches it." : "It imports nothing (set imports on the note to bring grain in)."}</div>}
        <h4>Who depends on it</h4>
        {r.dependents.length ? <table className="svc-table" data-testid="trade-dependents"><tbody>{r.dependents.map((d) => (
          <tr key={d.path}><td>{link(d.path)}</td><td className="num">{fmt(d.people)}</td><td className="muted small">people's worth of grain a year through {note.title}, {round(d.share * 100)} % of its food</td></tr>
        ))}</tbody></table> : <div className="muted small">No other settlement's grain passes through {note.title}.</div>}
        {blocks.length > 0 && <div className="muted small">Closed at this date: {blocks.map((b, i) => <span key={b.event}>{i ? ", " : ""}{link(b.node)} ({link(b.event)})</span>)}.</div>}
        <div className="muted small">Grain is carried {Object.entries(vault.population.trade.costs).map(([k, c]) => `${k} ${c}`).join(", ")} a km, up to {fmt(vault.population.trade.maxCost)}: the cheapest sources first. A port is a note tagged <code>port</code>; a note's <code>import-cap</code> overrides its cap. A siege or blockade at a settlement closes it to the trade that passes through. {vault.population.trade.portals ? <>Portals carry it too, unless one says <code>trade: false</code>.</> : <>It goes through no portal, unless one says <code>trade: true</code>.</>}</div>
      </>}
    </div>
  );
}
