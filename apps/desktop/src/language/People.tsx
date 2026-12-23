/** What people speak (LANGUAGES.md §13.2): who understands whom, the languages of one person, and the editor for their `languages`. */
import { useMemo } from "react";
import {
  alsoFollows, commonLanguages, FLUENCY, followWords, GETS_BY, hasSpeakers, heardKey, heardWords, knownLanguages, languageIndex, lensInfo, lexicon, partyOf, partyReads, splitEntry,
  type Cursor, type Fluency, type Follows, type NoteRecord, type Vault,
} from "@worldbuilder/core";
import { asLink, linkName, LinkPicker } from "../PropertyInputs.tsx";

const Swatch = ({ vault, lang }: { vault: Vault; lang?: string }) => <span className="lg-swatch" style={{ background: lang ? languageIndex(vault).byPath.get(lang)?.color : undefined }} />;

/** The `languages` of a person or a group: each with how well they know it. */
export function SpeaksInput({ vault, from, k, value, target, disabled, onSet, onDelete, onOpen }: {
  vault: Vault; from: string; k: string; value: unknown; target?: string[]; disabled?: boolean; onSet: (v: unknown) => void; onDelete: () => void; onOpen?: (path: string) => void;
}) {
  const list = (Array.isArray(value) ? value : value === null || value === undefined || value === "" ? [] : [value]).map(String), person = vault.schemas.isA(vault.get(from)?.type ?? "", "character");
  const put = (i: number, x: string | null) => { const next = list.flatMap((y, j) => (j === i ? (x === null ? [] : [x]) : [y])); if (next.length) onSet(next); else onDelete(); };
  return (
    <div className="lg-input">
      {list.map((raw, i) => {
        const e = splitEntry(raw), p = vault.resolve(linkName(raw)), name = linkName(raw), words = (e?.words ?? "").split(/[\s,]+/).filter(Boolean), said = words.find((w) => Object.hasOwn(FLUENCY, w.toLowerCase())), secret = words.some((w) => w.toLowerCase() === "secret");
        const set = (f: string, s: boolean) => put(i, [e!.link, f, s && "secret"].filter(Boolean).join(" "));
        return (
          <div key={i} className={"lg-entry" + (p ? "" : " unresolved")} data-testid="speaks-language">
            <Swatch vault={vault} lang={p} />
            {p && onOpen ? <button className="chip-open" onClick={() => onOpen(p)} title={`Open ${name}`}>{name}</button> : <span title="No language with this name">{name}</span>}
            {e && person && <select className="wide" disabled={disabled} value={said?.toLowerCase() ?? ""} aria-label={`How well they know ${name}`} onChange={(x) => set(x.target.value, secret)}><option value="">speaks it</option>{(Object.keys(FLUENCY) as Fluency[]).map((f) => <option key={f} value={f}>{FLUENCY[f].label}</option>)}</select>}
            {e && <label className="chk small" title="Players don't get to see that they know it"><input type="checkbox" disabled={disabled} checked={secret} onChange={(x) => set(said ?? "", x.target.checked)} /> GM</label>}
            {!disabled && <button className="icon" title={`Remove ${name}`} aria-label={`Remove ${name}`} onClick={() => put(i, null)}>×</button>}
          </div>
        );
      })}
      {!disabled && <LinkPicker vault={vault} from={from} target={target ?? ["language"]} value="" placeholder="add a language…" label={`Add to ${k}`} keepOnPick
        onPick={(t) => { const l = asLink(t); if (l && !list.some((x) => linkName(x).toLowerCase() === linkName(l).toLowerCase())) onSet([...list, person && !list.length ? `${l} native` : l]); }} />}
    </div>
  );
}

/** What someone speaks, and follows without having learned it, in their note's panel. */
export function NoteSpeaks({ vault, version, note, cursor, onOpen }: { vault: Vault; version: number; note: NoteRecord; cursor: Cursor; onOpen: (path: string) => void }) {
  const on = hasSpeakers(vault, note) && languageIndex(vault).byPath.size > 0;
  const { known, also } = useMemo(() => (on ? { known: knownLanguages(vault, note, cursor), also: alsoFollows(vault, note, cursor, 20) } : { known: [], also: [] }), [vault, version, note, cursor, on]);
  if (!known.length) return null;
  const link = (l: string) => <button className="linkish" onClick={() => onOpen(l)}>{vault.get(l)?.title}</button>;
  return (
    <section className="note-time" data-testid="note-speaks">
      <h3>Languages</h3>
      {known.map((k) => <div key={k.lang} className="time-row"><Swatch vault={vault} lang={k.lang} />{link(k.lang)}<span className="muted">{k.guessed ? "probably: what people speak where they are from" : FLUENCY[k.fluency].label}</span>{k.secret && <span className="gm">GM</span>}</div>)}
      {also.map((x) => <div key={x.lang} className="time-row" data-testid="also-follows"><Swatch vault={vault} lang={x.lang} />{link(x.lang)}<span className="muted">follows {followWords(x.follows.percent)}, through {vault.get(x.follows.by!)?.title}</span></div>)}
    </section>
  );
}

export interface PeoplePrefs { /** Who to look at; the party when none are chosen. */ who?: string[] }
/** Who understands whom: people beside each other, with each of their languages. */
export function People({ vault, version, cursor, prefs, onPrefs, onOpen, onWord }: { vault: Vault; version: number; cursor: Cursor; prefs: PeoplePrefs; onPrefs: (p: PeoplePrefs) => void; onOpen: (path: string) => void; onWord?: (lang: string, id: string) => void }) {
  const { sessions } = useMemo(() => lensInfo(vault, {}), [vault, version]), party = useMemo(() => partyOf(vault, sessions), [vault, version, sessions]);
  const who = (prefs.who ? prefs.who.flatMap((p) => vault.get(p) ?? []) : party).filter((n) => hasSpeakers(vault, n)), key = who.map((n) => n.path).join("|");
  const rows = useMemo(() => commonLanguages(vault, who, cursor), [vault, version, key, cursor]);   // eslint-disable-line react-hooks/exhaustive-deps
  const heard = useMemo(() => (vault.player ? new Map<string, string>() : heardWords(vault, sessions)), [vault, version, sessions]);
  const words = useMemo(() => [...languageIndex(vault).byPath.keys()].flatMap((l) => { const ws = lexicon(vault, l).filter((w) => heard.has(heardKey(l, w.entry.id))); return ws.length ? [{ l, ws }] : []; }), [vault, version, heard]);
  const best = rows.find((r) => r.least >= GETS_BY), set = (l: string[]) => onPrefs({ who: l });
  const add = (t: string) => { const p = vault.resolve(linkName(asLink(t) ?? t)); if (p && !who.some((n) => n.path === p)) set([...who.map((n) => n.path), p]); };
  const cell = (f: Follows) => <td key={f.by + String(f.percent)} className="pp-cell" style={{ "--p": `${f.percent}%` } as React.CSSProperties} title={f.percent ? `Follows ${followWords(f.percent)}${f.guessed ? "; a guess from where they are from" : ""}` : "Follows nothing of it"}>{f.percent ? `${f.percent}%${f.guessed ? "?" : ""}` : "–"}</td>;
  const unread = who.length ? [...languageIndex(vault).byPath.keys()].filter((l) => partyReads(vault, party, l, cursor) === false) : [];
  return (
    <div className="pad" data-testid="languages-people-view">
      <div className="le-line"><LinkPicker vault={vault} from="" target={["character", "faction"]} value="" placeholder="add someone…" label="Add someone" keepOnPick onPick={add} />
        {party.length > 0 && prefs.who && <button onClick={() => onPrefs({})} data-testid="people-party">The party</button>}
        {who.length > 0 && !prefs.who && <span className="muted">The party of {sessions.at(-1)?.title}</span>}</div>
      {!who.length && <div className="empty">Add the people in a scene to see which languages they share. The party is here from the start when a session's <code>party</code> names its characters or their group.</div>}
      {who.length > 0 && !rows.length && <div className="empty">Nobody here says what they speak. List it in <code>languages</code> on their notes.</div>}
      {rows.length > 0 && <>
        <p data-testid="people-best">{who.length < 2 ? "" : best ? <>They can all talk in <b>{vault.get(best.lang)?.title}</b>{best.least < 90 && `, though not everyone follows all of it`}.</> : "There is no language they all follow."}</p>
        <div className="md-table-wrap"><table className="md-table pp-table" data-testid="people-table">
          <thead><tr><th />{who.map((n) => <th key={n.path}><button className="linkish" onClick={() => onOpen(n.path)}>{n.title}</button> <button className="icon" title={`Take out ${n.title}`} aria-label={`Take out ${n.title}`} onClick={() => set(who.filter((x) => x !== n).map((x) => x.path))}>×</button></th>)}</tr></thead>
          <tbody>{rows.map((r) => <tr key={r.lang}><th scope="row"><Swatch vault={vault} lang={r.lang} /><button className="linkish" onClick={() => onOpen(r.lang)}>{vault.get(r.lang)?.title}</button></th>{r.each.map(cell)}</tr>)}</tbody>
        </table></div>
        <p className="muted small">How much each follows when it is spoken: from their <code>languages</code>, and for one they don't know, from how like their own it is.</p>
      </>}
      {!vault.player && !prefs.who && party.length > 0 && unread.length > 0 && <p data-testid="people-unread">Players see texts in {unread.map((l) => vault.get(l)?.title).join(", ")} without a translation, since none of them can read it. A text's <code>translated-in</code> names the session in which they find out.</p>}
      {words.length > 0 && <details data-testid="people-heard"><summary>Words the players have come across ({words.reduce((a, x) => a + x.ws.length, 0)})</summary>
        {words.map(({ l, ws }) => <div key={l} className="le-line"><span className="muted">{vault.get(l)?.title}</span>{ws.map((w) => <span key={w.entry.id} title={`From ${vault.get(heard.get(heardKey(l, w.entry.id))!)?.title}`}>{onWord ? <button className="linkish" onClick={() => onWord(l, w.entry.id)}>{w.entry.form}</button> : w.entry.form} <span className="muted">“{w.entry.senses[0]?.gloss}”</span></span>)}</div>)}
      </details>}
    </div>
  );
}
