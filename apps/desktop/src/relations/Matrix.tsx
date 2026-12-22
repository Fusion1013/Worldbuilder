/** Matrix mode (RELATIONS.md §8.2): every pair of notes at a glance, and an empty cell to fill. */
import { useMemo, useState } from "react";
import { boardMatrix, pairValence, relationChoices, relationPlan, valenceColor, type BoardData, type BoardEdge, type Cursor, type Mutation, type Vault } from "@worldbuilder/core";

interface Props { vault: Vault; data: BoardData; cursor: Cursor; readOnly: boolean; run: (label: string, ms: Mutation[]) => Promise<boolean>; selected: string | null; onSelect: (path: string) => void; onEdge: (e: BoardEdge) => void; onHover: (e: BoardEdge | null) => void }

export function Matrix({ vault, data, cursor, readOnly, run, selected, onSelect, onEdge, onHover }: Props) {
  const m = useMemo(() => boardMatrix(data), [data]);
  const [add, setAdd] = useState<[string, string] | null>(null);
  const title = new Map(m.order.map((n) => [n.id, n.title]));
  if (!m.order.length) return null;
  return (
    <div className="bv-matrix" data-testid="board-matrix">
      <div className="muted small">{m.order.length} notes, friends next to each other. {m.empty} pair{m.empty === 1 ? " has" : "s have"} no relation here{readOnly ? "." : ": click an empty cell to add one."}{m.hidden > 0 && ` The ${m.hidden} least connected are left out.`}</div>
      <table>
        <thead><tr><td />{m.order.map((n) => <th key={n.id} scope="col"><div><span>{n.title}</span></div></th>)}</tr></thead>
        <tbody>{m.order.map((a, i) => (
          <tr key={a.id}>
            <th scope="row"><button className={"linkish" + (a.id === selected ? " on" : "")} disabled={!a.path} onClick={() => a.path && onSelect(a.path)}>{a.title}</button></th>
            {m.order.map((b, j) => {
              if (i === j) return <td key={b.id} className="self" />;
              const es = m.cell(a.id, b.id), first = es[0], v = pairValence(es);
              const words = es.map((e) => `${title.get(e.from)} ${e.label} ${title.get(e.to)}${e.secret ? " (GM)" : ""}`).join("\n");
              const can = first ? !first.mention : !readOnly && !!a.path && !!b.path;
              return (
                <td key={b.id} className={first ? "has" : ""} style={first ? { background: valenceColor(v) + (v === undefined ? "44" : "aa") } : undefined}>
                  <button disabled={!can} data-testid={first ? "matrix-cell" : "matrix-empty"} data-pair={`${a.title}|${b.title}`} title={words || `${a.title} and ${b.title}: nothing here`} aria-label={words || `Add a relation between ${a.title} and ${b.title}`}
                    onPointerEnter={() => first && onHover(first)} onPointerLeave={() => onHover(null)} onClick={() => (first ? onEdge(first) : setAdd([a.path!, b.path!]))}>
                    {first ? <>{first.label.replace(/^(at|the|has) /, "").split(" ")[0]}{es.length > 1 && <sup>{es.length}</sup>}</> : ""}
                  </button>
                </td>
              );
            })}
          </tr>
        ))}</tbody>
      </table>
      {add && <PairDialog key={add.join()} vault={vault} a={add[0]} b={add[1]} at={data.at ?? cursor} run={run} onClose={() => setAdd(null)} />}
    </div>
  );
}

function PairDialog({ vault, a, b, at, run, onClose }: { vault: Vault; a: string; b: string; at: Cursor; run: Props["run"]; onClose: () => void }) {
  const choices = useMemo(() => relationChoices(vault, a, b), [vault, a, b]);
  const [pick, setPick] = useState("");
  const [since, setSince] = useState("");
  const [secret, setSecret] = useState(false);
  const c = choices.find((x) => `${x.kind}|${x.reverse}` === pick) ?? choices[0];
  const plan = c ? relationPlan(vault, { a, b, kind: c.kind, reverse: c.reverse, since, secret }, at) : null;
  return (
    <form className="rl-dialog" role="dialog" aria-label="New relation" data-testid="pair-dialog" onSubmit={(e) => { e.preventDefault(); if (plan && !plan.error) void run(plan.label, plan.mutations).then((ok) => ok && onClose()); }}
      onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}>
      <div className="rl-head"><b>New relation</b><button type="button" className="icon" onClick={onClose} aria-label="Close">×</button></div>
      <b>{vault.get(a)?.title}</b>
      <select autoFocus value={c ? `${c.kind}|${c.reverse}` : ""} onChange={(e) => setPick(e.target.value)} aria-label="Relation">{choices.map((x) => <option key={x.kind + x.reverse} value={`${x.kind}|${x.reverse}`}>{x.label}</option>)}</select>
      <b>{vault.get(b)?.title}</b>
      <label>Since <input value={since} onChange={(e) => setSince(e.target.value)} placeholder="always (or a date: 1036)" /></label>
      <label className="chk"><input type="checkbox" checked={secret} onChange={(e) => setSecret(e.target.checked)} /> Secret (GM only)</label>
      <div className={!plan || plan.error ? "bv-error" : "muted small"}>{plan ? plan.summary : "These two can't be related."}</div>
      <div className="rl-actions"><button type="button" onClick={onClose}>Cancel</button><button className="primary" disabled={!plan || !!plan.error} data-testid="pair-add">Add</button></div>
    </form>
  );
}
