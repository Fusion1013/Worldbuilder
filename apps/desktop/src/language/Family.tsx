/** The family tree along time, how alike languages are, and what they borrowed (LANGUAGES.md §11). */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  chartTicks, CONCEPT_LISTS, ENOUGH_MEANINGS, followMutation, followWords, languageChart, languageContacts, languageGroups, languageIndex, likeness, likenessTable, meaningPairs, saidToFollow,
  type Contact, type Cursor, type LikenessBy, type Mutation, type Vault,
} from "@worldbuilder/core";
import { TextField } from "./fields.tsx";

type Run = (label: string, ms: Mutation[]) => Promise<boolean>;
const ROW = 26, HEAD = 22, BAND = 15;

/** Languages as bars along time, each hanging from the one it grew out of. */
export function FamilyChart({ vault, version, cursor, family, mark, loans, onOpen }: { vault: Vault; version: number; cursor: Cursor; family?: string; /** The one to point out. */ mark?: string | null; loans?: boolean; onOpen: (path: string) => void }) {
  const box = useRef<HTMLDivElement>(null), [width, setWidth] = useState(640), [group, setGroup] = useState<string>();
  useEffect(() => { const el = box.current; if (!el) return; const o = new ResizeObserver(() => el.clientWidth && setWidth(el.clientWidth)); o.observe(el); return () => o.disconnect(); }, []);
  const c = useMemo(() => languageChart(vault, family), [vault, version, family]), groups = useMemo(() => languageGroups(vault, cursor).filter((g) => g.kind !== "genetic" && g.members.some((m) => c.rows.some((r) => r.lang.note.path === m))), [vault, version, cursor, c]);
  const contacts = useMemo(() => (loans ? languageContacts(vault, cursor) : []), [vault, version, cursor, loans]);
  if (!c.rows.length) return <div className="empty">No languages yet.</div>;
  const names = Math.min(170, Math.max(96, width * 0.3)), right = 14, W = Math.max(250, width), sx = (t: number) => names + ((Math.min(c.to, Math.max(c.from, t)) - c.from) / (c.to - c.from || 1)) * (W - names - right);
  // a branch's name stands above its first row
  let y = HEAD;
  const tops = c.rows.map((_, i) => { y += c.bands.filter((b) => b.first === i).length * BAND; const at = y; y += ROW; return at; }), H = y + 6, mid = (i: number) => tops[i] + ROW / 2, row = new Map(c.rows.map((r, i) => [r.lang.note.path, i]));
  const ticks = c.undated ? [] : chartTicks(vault, c.from, c.to, Math.max(2, Math.floor((W - names) / 90))), marked = new Set(groups.find((g) => g.note.path === group)?.members);
  const year = (t: number) => vault.calendars.format(t, "year");
  const about = (i: number) => { const r = c.rows[i], from = r.up.map((u) => `${{ descends: "from", dialect: "dialect of", mixed: "mixed from" }[u.kind]} ${vault.get(u.lang)!.title}`).join(", "); return [r.lang.note.title, from, !c.undated && `${r.guessedStart ? "began at an unknown date" : `since ${year(r.from)}`}${r.open ? "" : `, until ${r.guessedEnd ? "an unknown date" : year(r.to)}`}`].filter(Boolean).join("\n"); };
  return (
    <div ref={box} className="fc">
      <svg width={W} height={H} role="img" aria-label="Family tree of languages along time" data-testid="family-chart">
        {ticks.map((k) => <g key={k.at}><line x1={sx(k.at)} x2={sx(k.at)} y1={HEAD - 4} y2={H} className="fc-tick" /><text x={sx(k.at)} y={12} textAnchor={sx(k.at) > W - 30 ? "end" : "middle"} className="fc-year">{k.label}</text></g>)}
        {c.bands.map((b, i) => { const above = c.bands.filter((x) => x.first === b.first).length - c.bands.slice(0, i).filter((x) => x.first === b.first).length, top = tops[b.first] - above * BAND, deep = c.bands.filter((x) => x !== b && x.first <= b.first && x.last >= b.last && x.last - x.first > b.last - b.first).length; return <g key={b.group} data-testid="family-band"><rect x={2 + deep * 5} y={top + 1} width={W - 4 - deep * 10} height={tops[b.last] + ROW - top - 2 - deep * 2} rx={7} className="fc-band" style={{ fill: languageIndex(vault).byPath.get(c.rows[b.first].lang.note.path)!.color }} /><text x={W - right - 6} y={top + 12} textAnchor="end" className="fc-group" onClick={() => onOpen(b.group)}>{vault.get(b.group)!.title}</text></g>; })}
        {c.rows.map((r, i) => r.up.map((u) => { const p = row.get(u.lang); if (p === undefined) return null; const x = sx(r.from), end = sx(c.rows[p].to); return <g key={u.lang + i} className={`fc-line${u.kind === "mixed" ? " mixed" : ""}${u.main ? "" : " minor"}`}>{end < x - 1 && <line x1={end} x2={x} y1={mid(p)} y2={mid(p)} strokeDasharray="2 3" />}<line x1={x} x2={x} y1={mid(p)} y2={mid(i)} /></g>; }))}
        {c.rows.map((r, i) => {
          const p = r.lang.note.path, dim = group && !marked.has(p), here = cursor === null || c.undated || (cursor >= r.from && cursor <= r.to);
          return (
            <g key={p} className={`fc-row${mark === p ? " on" : ""}${dim ? " dim" : ""}`} data-testid="family-row" role="button" tabIndex={0} onClick={() => onOpen(p)} onKeyDown={(e) => { if (e.key === "Enter") onOpen(p); }}>
              <title>{about(i)}</title>
              <rect x={0} y={tops[i]} width={W} height={ROW} className="fc-hit" />
              {r.spans.map((s) => <rect key={s.from} x={sx(s.from)} width={Math.max(3, sx(s.to) - sx(s.from))} y={mid(i) - (s.native ? 5 : 2)} height={s.native ? 10 : 4} rx={2} fill={r.lang.color} opacity={s.native ? 1 : 0.55} />)}
              {r.guessedStart && !c.undated && <circle cx={sx(r.from)} cy={mid(i)} r={4} className="fc-guess" />}
              <text x={10 + r.depth * 9} y={mid(i) + 4} className={`fc-name${here ? "" : " gone"}${r.dialect ? " dialect" : ""}`}>{clip(r.lang.note.title, (names - 14 - r.depth * 9) / 6.6)}</text>
            </g>);
        })}
        {contacts.map((k) => { const a = row.get(k.from), b = row.get(k.to); if (a === undefined || b === undefined) return null; const x = sx(Math.max(c.rows[a].from, c.rows[b].from)) + 14, bow = 18 + Math.abs(a - b) * 5; return <path key={k.from + k.to} d={`M${x} ${mid(a)} C${x + bow} ${mid(a)} ${x + bow} ${mid(b)} ${x} ${mid(b)}`} className="fc-loan" strokeWidth={Math.min(5, 1 + Math.sqrt(k.words.length) / 1.5)}><title>{contactText(vault, k)}</title></path>; })}
        {cursor !== null && !c.undated && cursor >= c.from && cursor <= c.to && <line x1={sx(cursor)} x2={sx(cursor)} y1={HEAD - 6} y2={H} className="fc-now" data-testid="family-now" />}
      </svg>
      {c.undated && <p className="muted small">None of these has a date, so they stand in the order they came from each other. Give one a <code>fc-date</code> to see years.</p>}
      {!c.undated && c.rows.some((r) => r.guessedStart) && <p className="muted small">○ no date in its note: placed between those round it.</p>}
      {groups.length > 0 && <div className="wk-chips"><span className="muted small">Also grouped:</span>{groups.map((g) => <button key={g.note.path} className={group === g.note.path ? "on" : ""} aria-pressed={group === g.note.path} title={g.members.map((m) => vault.get(m)!.title).join(", ")} onClick={() => setGroup(group === g.note.path ? undefined : g.note.path)}>{g.note.title}</button>)}</div>}
    </div>
  );
}
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, Math.max(2, Math.floor(n) - 1))}…` : s);

const contactText = (vault: Vault, k: Contact) => `${vault.get(k.to)!.title} has ${k.words.length ? `${k.words.length} word${k.words.length === 1 ? "" : "s"}` : k.said === "substrate" ? "traces" : "borrowings"} from ${vault.get(k.from)!.title}${k.fields.length ? `: ${k.fields.slice(0, 3).map((f) => f.field).join(", ")}` : ""}`;

const BY: Record<LikenessBy, string> = { all: "every meaning both have", core: CONCEPT_LISTS.find((l) => l.id === "core")!.name.toLowerCase(), basic: CONCEPT_LISTS.find((l) => l.id === "basic")!.name.toLowerCase() };
export interface AlikePrefs { by?: LikenessBy; show?: "words" | "follow"; pair?: [string, string] }
/** Every pair of languages: how many words they share, or how well one's speakers follow the other. */
export function Alike({ vault, version, cursor, prefs, onPrefs, onOpen, onWord, run }: { vault: Vault; version: number; cursor: Cursor; prefs: AlikePrefs; onPrefs: (p: AlikePrefs) => void; onOpen: (path: string) => void; onWord?: (lang: string, id: string) => void; run?: Run }) {
  const by = prefs.by ?? "all", follow = prefs.show !== "words", t = useMemo(() => likenessTable(vault, cursor, by), [vault, version, cursor, by]);
  const title = (p: string) => vault.get(p)?.title ?? p, [a, b] = prefs.pair ?? [], ok = a && b && t.langs.includes(a) && t.langs.includes(b);
  if (t.langs.length < 2) return <div className="empty">Two languages with words in their lexicons are needed to compare them.</div>;
  return (
    <div data-testid="alike">
      <div className="wk-chips">
        <div className="seg" role="group" aria-label="What to compare"><button className={follow ? "on" : ""} onClick={() => onPrefs({ ...prefs, show: "follow" })}>Understanding</button><button className={follow ? "" : "on"} onClick={() => onPrefs({ ...prefs, show: "words" })} data-testid="alike-words">Shared words</button></div>
        <label className="small muted">by <select value={by} onChange={(e) => onPrefs({ ...prefs, by: e.target.value as LikenessBy })}>{(Object.keys(BY) as LikenessBy[]).map((k) => <option key={k} value={k}>{BY[k]}</option>)}</select></label>
      </div>
      <p className="muted small">{follow ? "How much of the language above the speakers of the one on the left follow, in percent. Slanted numbers are worked out from the words; a note's own are upright." : "Percent of meanings whose words go back to the same older word."} Pale: fewer than {ENOUGH_MEANINGS} meanings to go by.</p>
      <div className="wk-grid-box"><table className="wk-grid" data-testid="alike-grid">
        <thead><tr><td />{t.langs.map((p) => <th key={p} scope="col"><span>{title(p)}</span></th>)}</tr></thead>
        <tbody>{t.langs.map((x) => <tr key={x}><th scope="row"><button className="linkish" onClick={() => onOpen(x)}>{title(x)}</button></th>{t.langs.map((y) => {
          if (x === y) return <td key={y} className="muted">·</td>;
          const l = t.cell(x, y)!, said = follow ? saidToFollow(vault, x, y, cursor) : undefined, n = said ?? (follow ? l.follow : l.cognate);
          return <td key={y} style={n === undefined ? undefined : { background: `rgba(127,176,105,${((said === undefined && l.shared < ENOUGH_MEANINGS ? 0.35 : 0.75) * n) / 100})` }}><button className={`al-cell${follow && said === undefined ? " guess-it" : ""}${a === x && b === y ? " on" : ""}`} title={n === undefined ? `${title(x)} and ${title(y)}: no meaning both have a word for` : follow ? `Speakers of ${title(x)} follow ${title(y)}: ${followWords(n)}, ${said === undefined ? `by ${l.shared} meanings` : "as its note says"}` : `${title(x)} and ${title(y)}: ${l.cognate}% of ${l.shared} meanings, ${l.related}% with borrowed words`} onClick={() => onPrefs({ ...prefs, pair: a === x && b === y ? undefined : [x, y] })} data-testid="alike-cell" data-pair={`${title(x)}|${title(y)}`}>{n === undefined ? "–" : Math.round(n)}</button></td>;
        })}</tr>)}</tbody>
      </table></div>
      {ok && <Pair key={a + b} {...{ vault, version, cursor, a, b, by, onWord, run }} />}
      {t.hints.length > 0 && <><h4>Worth a look</h4><ul className="le-plain" data-testid="alike-hints">{t.hints.slice(0, 12).map((h) => <li key={h.a + h.b}><button className="linkish" onClick={() => onPrefs({ ...prefs, pair: [h.a, h.b] })}>{h.message}</button></li>)}</ul></>}
      {t.without.length > 0 && <p className="muted small">No words to compare: {t.without.map(title).join(", ")}.</p>}
    </div>
  );
}
/** Two languages side by side, and how well each follows the other. */
export function Pair({ vault, version, cursor, a, b, by, onWord, run }: { vault: Vault; version: number; cursor: Cursor; a: string; b: string; by: LikenessBy; onWord?: (lang: string, id: string) => void; run?: Run }) {
  const ps = useMemo(() => meaningPairs(vault, a, b, cursor, by).sort((x, y) => y.alike - x.alike), [vault, version, a, b, cursor, by]), l = useMemo(() => likeness(vault, a, b, cursor, by), [vault, version, a, b, cursor, by]), [all, setAll] = useState(false);
  const title = (p: string) => vault.get(p)!.title, KIN = { same: "one word", loan: "borrowed", none: "" };
  const word = (p: string, id: string, form: string) => (onWord ? <button className="linkish" onClick={() => onWord(p, id)}>{form}</button> : form);
  return (
    <div className="wk-card" data-testid="alike-pair">
      <h4>{title(a)} and {title(b)}</h4>
      <div className="muted small">{l.shared ? `${l.cognate}% of ${l.shared} meanings have the same word at heart${l.related! > l.cognate! ? `, ${l.related}% with borrowed ones` : ""}.` : "No meaning both have a word for."}</div>
      {[[a, b], [b, a]].map(([x, y]) => <Follow key={x} {...{ vault, cursor, x, y, guess: l.follow, run }} />)}
      {ps.length > 0 && <table className="le-history"><thead><tr><td /><td className="muted">{title(a)}</td><td className="muted">{title(b)}</td><td /></tr></thead><tbody>{ps.slice(0, all ? undefined : 12).map((p) => <tr key={p.meaning}><td className="muted">{p.meaning}</td><td>{word(a, p.a.entry.id, p.formA)}</td><td>{word(b, p.b.entry.id, p.formB)}</td><td className="muted small">{KIN[p.kin]}</td></tr>)}</tbody></table>}
      {ps.length > 12 && !all && <button className="linkish small" onClick={() => setAll(true)}>all {ps.length}</button>}
    </div>
  );
}
function Follow({ vault, cursor, x, y, guess, run }: { vault: Vault; cursor: Cursor; x: string; y: string; guess?: number; run?: Run }) {
  const said = saidToFollow(vault, x, y, cursor), n = said ?? guess, title = (p: string) => vault.get(p)!.title;
  const save = (v: string) => { const p = v.trim().replace(/%$/, ""), k = p === "" ? undefined : Number(p); if (k !== undefined && !(k >= 0 && k <= 100)) return; void run!(`How well speakers of ${title(x)} follow ${title(y)}`, [followMutation(vault, x, y, k, cursor)]); };
  return <div className="le-line"><span>Speakers of {title(x)} follow <b>{n === undefined ? "?" : followWords(n)}</b> in {title(y)}</span>{run ? <TextField label={`How much of ${title(y)} speakers of ${title(x)} follow, in percent`} placeholder={guess === undefined ? "%" : `about ${guess}%`} value={said === undefined ? "" : `${said}%`} onSave={save} data-testid={`follow-${title(x)}`} /> : n !== undefined && <span className="muted">{said === undefined ? "about " : ""}{n}%</span>}</div>;
}

/** Who took words from whom. */
export function Borrowed({ vault, version, cursor, only, onOpen, onWord }: { vault: Vault; version: number; cursor: Cursor; /** Only what this one took or gave. */ only?: string; onOpen: (path: string) => void; onWord?: (lang: string, id: string) => void }) {
  const list = useMemo(() => languageContacts(vault, cursor).filter((c) => !only || c.to === only || c.from === only), [vault, version, cursor, only]), most = Math.max(1, ...list.map((c) => c.words.length)), [open, setOpen] = useState<string>();
  const name = (p: string) => <button className="linkish" onClick={() => onOpen(p)}>{vault.get(p)!.title}</button>;
  if (!list.length) return <p className="muted">{only ? `${vault.get(only)!.title} has borrowed nothing and lent nothing yet.` : "No language has borrowed from another yet."} In the Lexicon, a word's origin can be <code>loan Thessan laiva</code>; a language's <code>borrows-from</code> says it without words.</p>;
  return (
    <div data-testid="borrowed">{list.map((c) => { const k = `${c.to}|${c.from}`; return (
      <div key={k} className="wk-row" data-testid="contact">
        <div className="wk-head"><span>{name(c.to)} <span className="muted">from</span> {name(c.from)}</span>{c.words.length > 0 ? <button className="chip" aria-expanded={open === k} onClick={() => setOpen(open === k ? undefined : k)}>{c.words.length} word{c.words.length === 1 ? "" : "s"}</button> : <span className="muted small">{c.said === "substrate" ? "left traces" : "no words written down yet"}</span>}<span className="muted small">{c.fields.slice(0, 4).map((f) => `${f.field}${f.count > 1 ? ` ${f.count}` : ""}`).join(", ")}</span></div>
        {c.words.length > 0 && <div className="wk-bar"><span style={{ width: `${(100 * c.words.length) / most}%` }} /></div>}
        {open === k && <div className="le-line">{c.words.map((w) => <span key={w.entry.id}>{onWord ? <button className="linkish" onClick={() => onWord(c.to, w.entry.id)}>{w.entry.form}</button> : w.entry.form} <span className="muted small">{w.entry.senses[0]?.gloss}</span></span>)}</div>}
      </div>); })}</div>
  );
}
