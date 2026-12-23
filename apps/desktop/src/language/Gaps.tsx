/** Meanings a language has no word for yet, each with a new word to take, change or roll again (LANGUAGES.md §9.2). */
import { useMemo, useRef, useState } from "react";
import { CONCEPT_LISTS, conceptWords, newId, ownWords, readSpelling, mainSpelling, suggestWords, type Concept, type Entry, type Word, type WordSuggestion } from "@worldbuilder/core";
import type { TabProps } from "./LanguageEditor.tsx";

export function Gaps({ p, words, onSave, onWord }: { p: TabProps; words: Word[]; onSave: (label: string, put: Entry[]) => Promise<boolean>; onWord: (id: string) => void }) {
  const { sounds } = p, ph = sounds.phonology;
  const [id, setId] = useState(CONCEPT_LISTS[0].id), [typed, setTyped] = useState<Record<string, string>>({}), [round, setRound] = useState(0);
  const l = CONCEPT_LISTS.find((x) => x.id === id)!, all = useMemo(() => conceptWords(words, l), [words, l]), missing = all.filter((c) => !c.words.length);
  // a suggestion stays until it is taken or rolled again, whatever happens to the others
  const made = useRef(new Map<string, WordSuggestion>()), of = useRef(ph), seed = useRef(Math.floor(Math.random() * 1e6));
  if (of.current !== ph) { made.current.clear(); of.current = ph; }
  const taken = () => [...words.flatMap((w) => [w.entry.form, ...(w.entry.variants ?? [])]), ...[...made.current.values()].map((s) => s.form), ...ownWords(p.vault, p.path).map((e) => e.form)].filter(Boolean);
  const roll = (cs: Concept[]) => { for (const pos of new Set(cs.map((c) => c.pos))) { const mine = cs.filter((c) => c.pos === pos); suggestWords(sounds, { pos, count: mine.length, seed: seed.current++, taken: taken() }).forEach((s, i) => made.current.set(mine[i].gloss, s)); } };
  useMemo(() => roll(missing.map((c) => c.concept).filter((c) => !made.current.has(c.gloss))), [missing.map((c) => c.concept.gloss).join("|"), ph, round]);   // eslint-disable-line react-hooks/exhaustive-deps
  const entry = (c: Concept): Entry | null => {
    const own = typed[c.gloss]?.trim(), s = made.current.get(c.gloss), form = own ?? s?.form;
    if (!form) return null;
    const r = !own && s && ph ? readSpelling(ph, mainSpelling(ph, sounds.orthographies), form) : undefined;
    return { id: newId(), form, ...(!own && s && !(r?.sure && r.word.join(" ") === s.word.join(" ")) && { ipa: s.ipa.replace(/\//g, "") }), pos: c.pos, senses: [{ gloss: c.pos === "v" ? `to ${c.gloss}` : c.gloss, fields: [c.field] }] };
  };
  const take = (cs: Concept[]) => { const es = cs.flatMap((c) => entry(c) ?? []); if (es.length) void onSave(es.length === 1 ? `Add ${es[0].form}` : `Add ${es.length} words`, es).then((ok) => { if (ok) { for (const c of cs) made.current.delete(c.gloss); setTyped((t) => Object.fromEntries(Object.entries(t).filter(([k]) => !cs.some((c) => c.gloss === k)))); } }); };
  const again = (cs: Concept[]) => { for (const c of cs) made.current.delete(c.gloss); setTyped((t) => Object.fromEntries(Object.entries(t).filter(([k]) => !cs.some((c) => c.gloss === k)))); setRound(round + 1); };
  const ready = missing.filter((c) => typed[c.concept.gloss]?.trim() || (typed[c.concept.gloss] === undefined && made.current.has(c.concept.gloss)));
  return (
    <div className="le-gaps" data-testid="le-gaps">
      <div className="le-line">
        <select value={id} aria-label="List of meanings" onChange={(e) => setId(e.target.value)} data-testid="gaps-list">{CONCEPT_LISTS.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
        <span className="muted" data-testid="gaps-count">{all.length - missing.length} of {all.length} have a word</span>
        <span className="spacer" />
        {ph && missing.length > 0 && <button onClick={() => again(missing.map((c) => c.concept))} data-testid="gaps-reroll">🎲 All again</button>}
        {ready.length > 0 && <button className="primary" onClick={() => take(ready.map((c) => c.concept))} data-testid="gaps-take-all">Add all {ready.length}</button>}
      </div>
      <p className="muted small">{l.about}.{!ph && missing.length > 0 ? " Give the language sounds, and new words are suggested here." : ""}</p>
      {missing.length > 0 ? <ul className="le-gap-list">{missing.map(({ concept: c }) => {
        const s = made.current.get(c.gloss);
        return <li key={c.gloss}><span className="le-gap-gloss">{c.pos === "v" ? "to " : ""}{c.gloss} <i className="muted">{c.pos}.</i></span>
          <input value={typed[c.gloss] ?? s?.form ?? ""} aria-label={`Word for ${c.gloss}`} spellCheck={false} onChange={(e) => setTyped({ ...typed, [c.gloss]: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter") { const next = e.currentTarget.closest("li")?.nextElementSibling?.querySelector("input"); take([c]); next?.focus(); next?.select(); } }} />
          <span className="muted le-gap-ipa">{typed[c.gloss] === undefined ? s?.ipa : ""}</span>
          {ph && <button className="icon" title="Another word" aria-label={`Another word for ${c.gloss}`} onClick={() => again([c])}>🎲</button>}
          <button disabled={!(typed[c.gloss] ?? s?.form)?.trim()} onClick={() => take([c])}>Add</button></li>;
      })}</ul> : <p>Every meaning in this list has a word.</p>}
      {all.length > missing.length && <details><summary>Has a word ({all.length - missing.length})</summary><ul className="le-gap-has">{all.filter((c) => c.words.length).map((c) => <li key={c.concept.gloss}><span className="muted">{c.concept.gloss}</span> {c.words.slice(0, 3).map((w) => <button key={w.entry.id} className="linkish" onClick={() => onWord(w.entry.id)}>{w.entry.form}</button>)}</li>)}</ul></details>}
    </div>
  );
}
