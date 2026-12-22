/** On the board's side: how two people are related (RELATIONS.md §10.5), and who is next in line for a title (§10.6). */
import { useEffect, useMemo, useState } from "react";
import { kinship, RULE_WORDS, succession, SUCCESSION_KEY, SUCCESSION_RULES, titlesOf, type Cursor, type Mutation, type Vault } from "@worldbuilder/core";

/** What the panel wants lit up on the board. */
export interface Lit { path?: string[]; heir?: string }

export function KinshipPanel({ vault, version, from, at, perspective, names, onLit, onOpen }: { vault: Vault; version: number; from: string; at: Cursor; perspective: string; names: { id: string; title: string }[]; onLit: (ids: string[] | null) => void; onOpen: (p: string) => void }) {
  const [text, setText] = useState("");
  const other = useMemo(() => { const q = text.trim().toLowerCase(); return q ? names.find((n) => n.title.toLowerCase() === q)?.id ?? (vault.resolve(text.trim()) || undefined) : undefined; }, [text, names, vault, version]);   // eslint-disable-line react-hooks/exhaustive-deps
  const kin = useMemo(() => (other && other !== from ? kinship(vault, vault.relationGraph(null, perspective), from, other, at) : null), [vault, version, other, from, at, perspective]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { onLit(kin?.path.length ? kin.path : null); return () => onLit(null); }, [kin]);   // eslint-disable-line react-hooks/exhaustive-deps
  const title = (id: string) => vault.get(id)?.title ?? names.find((n) => n.id === id)?.title ?? id;
  return (
    <div className="bv-kinship" data-testid="board-kinship">
      <h4>How are they related?</h4>
      <label className="bv-scope">{title(from)} and
        <input value={text} list="kinship-names" placeholder="a name" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") setText(""); }} data-testid="kinship-other" /></label>
      <datalist id="kinship-names">{names.filter((n) => n.id !== from).map((n) => <option key={n.id} value={n.title} />)}</datalist>
      {kin && <div data-testid="kinship-words">{kin.sentence}</div>}
      {kin && kin.path.length > 2 && <div className="muted small">Through {kin.path.slice(1, -1).map((id, i) => <span key={id}>{i ? ", " : ""}{vault.get(id) ? <button className="linkish" onClick={() => onOpen(id)}>{title(id)}</button> : title(id)}</span>)}.</div>}
    </div>
  );
}

export function SuccessionPanel({ vault, version, of, at, perspective, readOnly, run, onHeir, onOpen }: { vault: Vault; version: number; of: string; at: Cursor; perspective: string; readOnly: boolean; run: (label: string, ms: Mutation[]) => Promise<boolean>; onHeir: (id: string | null) => void; onOpen: (p: string) => void }) {
  const titles = useMemo(() => titlesOf(vault, of, perspective), [vault, version, of, perspective]);   // eslint-disable-line react-hooks/exhaustive-deps
  const [pick, setPick] = useState("");
  const title = titles.includes(pick) ? pick : titles[0];
  const s = useMemo(() => (title ? succession(vault, title, at, perspective) : null), [vault, version, title, at, perspective]);   // eslint-disable-line react-hooks/exhaustive-deps
  const heir = s?.heirs[0]?.id;
  useEffect(() => { onHeir(heir ?? null); return () => onHeir(null); }, [heir]);   // eslint-disable-line react-hooks/exhaustive-deps
  if (!s) return null;
  const year = (d: number) => vault.calendars.format(d, "year"), name = vault.get(title)!.title;
  /** A date the notes give, not just the start or end of the holder's life. */
  const said = (d: number, id: string, end: "from" | "to") => { const n = vault.get(id); return Number.isFinite(d) && (!n || vault.time.noteTime(n)[end] !== d); };
  const link = (id: string, t: string) => (vault.get(id) ? <button className="linkish" onClick={() => onOpen(id)}>{t}</button> : t);
  return (
    <div className="bv-succession" data-testid="board-succession">
      <h4>Succession</h4>
      {titles.length > 1 ? <select value={title} onChange={(e) => setPick(e.target.value)} aria-label="Title" data-testid="succession-title">{titles.map((t) => <option key={t} value={t}>{vault.get(t)!.title}</option>)}</select> : <b>{name}</b>}
      <select value={s.stated ? s.rule : ""} disabled={readOnly} aria-label="Rule" data-testid="succession-rule"
        onChange={(e) => void run(`Succession of ${name}`, [e.target.value ? { kind: "setProperty", path: title, key: SUCCESSION_KEY, value: e.target.value } : { kind: "deleteProperty", path: title, key: SUCCESSION_KEY }])}>
        <option value="">Not set: {RULE_WORDS["male-preference"].toLowerCase()}</option>
        {SUCCESSION_RULES.map((r) => <option key={r} value={r}>{RULE_WORDS[r]}</option>)}
      </select>
      {s.holder ? <div>{s.vacant ? "Last held by " : "Held by "}{link(s.holder.id, s.holder.title)}{said(s.holder.from, s.holder.id, "from") && <span className="muted"> from {year(s.holder.from)}</span>}</div> : <div className="muted">Nobody holds it at this date.</div>}
      {s.heirs.length > 0 && <ol data-testid="succession-heirs">{s.heirs.slice(0, 6).map((h) => <li key={h.id}>{link(h.id, h.title)} <span className="muted">{h.words}</span></li>)}</ol>}
      {s.heirs.length > 6 && <div className="muted small">and {s.heirs.length - 6 + s.more} more in line</div>}
      {s.holder && !s.heirs.length && <div className="muted small">{s.rule === "elective" ? "Whoever is elected next." : "No living heir in the notes."}</div>}
      {s.holders.length > 1 && <details><summary className="small">Everyone who held it ({s.holders.length})</summary><ul>{s.holders.map((h, i) => <li key={i}>{link(h.id, h.title)} <span className="muted">{said(h.from, h.id, "from") ? year(h.from) : ""}{Number.isFinite(h.to) ? `–${year(h.to)}` : "–"}</span></li>)}</ul></details>}
    </div>
  );
}
