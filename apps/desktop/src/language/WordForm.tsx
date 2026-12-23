/** One word: what it means, how it is said, where it comes from and what came of it (LANGUAGES.md §9.1, §9.3). */
import { useEffect, useMemo, useState } from "react";
import {
  classesOf, deriveFrom, descendantsOf, ETYMON_KINDS, etymologyOf, etymologyText, lensInfo, parseEtymology, paradigms, PARTS_OF_SPEECH, partOfSpeech, saidOf, stageOf, usesOf, wordNote,
  type DescendantNode, type Entry, type EtymologyNode, type FormCell, type Sense, type Word, type WordIssue,
} from "@worldbuilder/core";
import { TextField } from "./fields.tsx";
import { History } from "./History.tsx";
import { ParadigmTable, Sentence } from "./Paradigm.tsx";
import type { TabProps } from "./LanguageEditor.tsx";

const list = (t: string) => { const l = t.split(/[,\n]/).map((x) => x.trim()).filter(Boolean); return l.length ? l : undefined; };

export function WordForm({ p, word, issues, fieldNames, onPut, onAdd, onDrop, onRestore, onWord, onNote }: {
  p: TabProps; word: Word; issues: WordIssue[]; fieldNames: string[]; onPut: (label: string, e: Entry) => void; onAdd: (e: Entry) => void; onDrop: () => void; onRestore: () => void;
  onWord: (lang: string, id: string) => void; onNote: () => void;
}) {
  const { vault, version } = p, e = word.entry, said = saidOf(p.sounds, e), note = wordNote(vault, word), stage = stageOf(vault, p.path), [open, setOpen] = useState(false), can = word.own || open;
  const [cell, setCell] = useState<FormCell>(), [making, setMaking] = useState(false);
  useEffect(() => { setOpen(false); setCell(undefined); setMaking(false); }, [p.path, e.id]);
  const tables = useMemo(() => paradigms(vault, p.path, word), [vault, version, p.path, word]), uses = useMemo(() => usesOf(vault, p.path, e.id), [vault, version, p.path, e.id]), made = useMemo(() => (making ? deriveFrom(vault, p.path, word) : []), [vault, version, p.path, word, making]), classes = classesOf(vault, p.path, e.pos), rules = !!p.sounds.grammar?.derivation?.length;
  // it is borrowed or put together, so its form can follow from there
  const follows = !word.base && word.own && ["loan", "compound", "derived"].includes(e.etymon?.kind ?? "") && !!e.etymon?.from?.some((r) => r.id);
  const from = useMemo(() => etymologyOf(vault, word), [vault, version, word]), into = useMemo(() => descendantsOf(vault, word), [vault, version, word]);   // eslint-disable-line react-hooks/exhaustive-deps
  const put = (label: string, change: Partial<Entry>) => { const next = { ...e, ...change }; for (const k of Object.keys(next) as (keyof Entry)[]) if (next[k] === undefined) delete next[k]; onPut(`${label} of ${e.form}`, next); };
  const sense = (i: number, change: Partial<Sense>) => { const next = { ...(e.senses[i] ?? { gloss: "" }), ...change }; for (const k of Object.keys(next) as (keyof Sense)[]) if (next[k] === undefined) delete next[k]; put("Meaning", { senses: e.senses.length ? e.senses.map((s, j) => (j === i ? next : s)) : [next] }); };
  const setForm = (key: string, v: string | undefined) => { const next = { ...(e.irregular ?? {}) }; for (const k of Object.keys(next)) if (k.toLowerCase().split(/[\s.,]+/).sort().join() === key.split(".").sort().join()) delete next[k]; if (v) next[key] = v; put(`${key.replace(/\./g, " ")} form`, { irregular: Object.keys(next).length ? next : undefined }); setCell(undefined); };
  const text = (v: string) => v.trim() || undefined, senses = e.senses.length ? e.senses : [{ gloss: "" }];
  const link = (n: EtymologyNode | { word: Word; form?: string }) => (n.word ? <button className="linkish" onClick={() => onWord(n.word!.lang, n.word!.entry.id)}><b>{n.word.entry.form}</b></button> : <b>{(n as EtymologyNode).form}</b>);
  const name = (l?: string) => (l && l !== p.path ? vault.get(l)?.title + " " : "");
  const up = (n: EtymologyNode, k: string) => <ul key={k}>{n.from.map((x, i) => <li key={i}><span className="muted">{name(x.lang)}{x.text ? x.text + " " : ""}</span>{link(x)}{x.gloss && <span className="muted"> "{x.gloss}"</span>}{x.attested && <span className="muted"> · {x.attested}</span>}{x.loop ? <span className="le-issue"> comes from itself</span> : x.kind && <span className="muted"> · {ETYMON_KINDS[x.kind] || x.text}</span>}{x.from.length > 0 && up(x, k + i)}</li>)}</ul>;
  const down = (ns: DescendantNode[], k: string) => <ul key={k}>{ns.map((x) => <li key={x.word.lang + x.word.entry.id}><span className="muted">{name(x.word.lang)}</span>{link(x)}{x.word.entry.senses[0]?.gloss && <span className="muted"> "{x.word.entry.senses[0].gloss}"</span>}{x.into.length > 0 && down(x.into, k + x.word.entry.id)}</li>)}</ul>;

  return (
    <div className="le-word" data-testid="word-form" key={e.id}>
      <div className="le-line"><h3>{e.form}</h3>{said && <span className="muted">/{said.ipa}/{said.sure ? "" : " or another way"}</span>}{e.secret && <span className="gm">GM</span>}</div>
      {!can && <div className="banner info"><span>{word.computed ? `Comes from ${stage?.up ? vault.get(stage.up)?.title : "the language before"}, through the sound changes.` : `A word of ${vault.get(word.lang)?.title}.`}</span><button onClick={() => setOpen(true)} data-testid="word-own">Change it here</button></div>}
      {word.base && word.own && !word.computed && stage?.evolves && <div className="banner info"><span>{e.locked ? "Kept as it is" : "Typed here"}. The sound changes give {word.base.form}.</span><button onClick={() => { const { locked: _l, ipa: _i, ...x } = e; onPut(`${e.form} follows the sound changes`, { ...x, form: word.base!.form }); }} data-testid="word-follow">Use {word.base.form}</button></div>}
      {issues.map((i) => <div key={i.message} className="le-issue">{i.message}</div>)}
      <fieldset disabled={!can}>
        <div className="le-form">
          <label>Word <TextField label="Word" value={e.form} onSave={(v) => { if (v.trim()) put("Spelling", { form: v.trim().normalize("NFC") }); }} data-testid="word-form-form" /></label>
          <label title="How it is said, in the sounds of the language. Empty: read from the spelling">Sounds <TextField label="Sounds" placeholder={said && !e.ipa ? said.ipa : "from the spelling"} value={e.ipa ?? ""} onSave={(v) => put("Sounds", { ipa: text(v.replace(/^[/[]|[/\]]$/g, "")) })} /></label>
          <label>Kind <TextField label="Part of speech" list="le-pos" placeholder="n, v, adj…" value={e.pos ?? ""} onSave={(v) => put("Part of speech", { pos: v.trim() ? partOfSpeech(v) ?? v.trim() : undefined })} data-testid="word-form-pos" /></label>
          {(classes.length > 0 || e.class) && <label title="Which table of forms it goes by">Class <TextField label="Class" list="le-class" placeholder={tables.find((x) => x.guessed)?.class ? `${tables.find((x) => x.guessed)!.class}, by its form` : "none"} value={e.class ?? ""} onSave={(v) => put("Class", { class: text(v) })} data-testid="word-class" /></label>}
          {senses.map((s, i) => (
            <div key={i} className="le-sense">
              <label>{senses.length > 1 ? `Meaning ${i + 1}` : "Meaning"} <TextField label={`Meaning ${i + 1}`} value={s.gloss} onSave={(v) => sense(i, { gloss: v.trim() })} data-testid={`word-gloss-${i}`} /></label>
              <label>More <TextField area={2} label={`Explanation ${i + 1}`} placeholder="explain it, if it needs that" value={s.definition ?? ""} onSave={(v) => sense(i, { definition: text(v) })} /></label>
              <label>About <TextField label={`About ${i + 1}`} list="le-fields" placeholder="sea, food/bread" value={(s.fields ?? []).join(", ")} onSave={(v) => sense(i, { fields: list(v) })} /></label>
              <label>Used as <TextField label={`Register ${i + 1}`} list="le-register" placeholder="everyday" value={s.register ?? ""} onSave={(v) => sense(i, { register: text(v) })} /></label>
              <label title="When it came to mean this, and when it stopped">Meant <span className="le-line"><TextField label={`Since ${i + 1}`} placeholder="since" value={s.since ?? ""} onSave={(v) => sense(i, { since: text(v) })} /><TextField label={`Until ${i + 1}`} placeholder="until" value={s.until ?? ""} onSave={(v) => sense(i, { until: text(v) })} /></span></label>
              {senses.length > 1 && <button className="linkish small" onClick={() => put("Remove a meaning", { senses: e.senses.filter((_, j) => j !== i) })}>Remove this meaning</button>}
            </div>
          ))}
          {e.senses.length > 0 && <div><button onClick={() => put("Another meaning", { senses: [...e.senses, { gloss: "" }] })}>+ Another meaning</button></div>}
          <label title="stan + ford · loan Thessan láfa · from Old Aldic hlaif · calque Thessan … · coined by Queen Isra · sound · unknown">Origin <TextField label="Origin" placeholder="stan + ford, loan Thessan láfa…" value={etymologyText(vault, e.etymon, word.lang)} onSave={(v) => put("Origin", { etymon: parseEtymology(vault, p.path, v) })} data-testid="word-origin" /></label>
          {follows && <label className="chk"><span /><span><input type="checkbox" checked={!!e.computed} onChange={(x) => put(x.target.checked ? "Form follows the origin" : "Form is typed", { computed: x.target.checked || undefined })} data-testid="word-computed" /> Its form follows from its origin{e.computed && !e.attested ? "; say when it was first used, and later sound changes reach it" : ""}</span></label>}
          {word.computed && (!word.own || word.base) && <div className="wk-actions"><button onClick={() => put("Keep the form", { locked: true })}>Keep this form for good</button></div>}
          <label>First used <TextField label="First used" placeholder="a year" value={e.attested ?? ""} onSave={(v) => put("First use", { attested: text(v) })} /></label>
          <label>Last used <TextField label="Last used" placeholder="still in use" value={e.obsolete ?? ""} onSave={(v) => put("Last use", { obsolete: text(v) })} /></label>
          <label>Also written <TextField label="Other spellings" value={(e.variants ?? []).join(", ")} onSave={(v) => put("Other spellings", { variants: list(v) })} /></label>
          <label>Tags <TextField label="Tags" value={(e.tags ?? []).join(", ")} onSave={(v) => put("Tags", { tags: list(v) })} /></label>
          <label>Notes <TextField area={2} label="Notes" value={e.notes ?? ""} onSave={(v) => put("Notes", { notes: text(v) })} /></label>
          <label className="chk"><span /><span><input type="checkbox" checked={!!e.secret} onChange={(x) => put("Secrecy", { secret: x.target.checked || undefined })} data-testid="word-secret" /> GM only: players don't see it</span></label>
          <label title="The session in which players learn it: from then on they know what it means, also when it is GM only">Learned in <TextField label="Learned in" list="le-sessions" placeholder="a session" value={(e.revealed ?? "").replace(/^\[\[|\]\]$/g, "")} onSave={(v) => put("Learning", { revealed: v.trim() ? `[[${v.trim().replace(/^\[\[|\]\]$/g, "")}]]` : undefined })} data-testid="word-revealed" /></label>
        </div>
      </fieldset>
      {tables.length > 0 && <><h4>Its forms</h4><div data-testid="word-forms">{tables.map((x) => <ParadigmTable key={x.table.id} p={x} onCell={setCell} on={cell?.key} />)}</div>
        {cell && <div className="le-step" data-testid="word-cell"><div className="muted small">{cell.values.map((v) => v.label).join(", ")}{cell.ipa && ` · /${cell.ipa}/`}: {cell.how}{cell.typed && cell.regular && `; the rules give ${cell.regular}`}</div>
          <fieldset disabled={!can}><div className="le-line" key={cell.key}><TextField label="This word's own form" placeholder="another form, or none" value={cell.form} onSave={(v) => setForm(cell.key, text(v))} data-testid="word-cell-form" />{cell.typed && <button onClick={() => setForm(cell.key, undefined)} data-testid="word-cell-regular">Use {cell.regular || "the rules"}</button>}</div></fieldset></div>}</>}
      {rules && <div className="wk-actions"><button onClick={() => setMaking(!making)} aria-expanded={making} data-testid="word-derive">Make a new word from it…</button></div>}
      {making && <table className="le-history" data-testid="word-derived"><tbody>{made.map((d) => <tr key={d.rule.line}><td><b>{d.entry.form}</b></td><td className="muted">{d.entry.senses[0].gloss}</td><td>{d.had ? <button className="linkish" onClick={() => onWord(p.path, d.had!.entry.id)}>there is one</button> : <button onClick={() => onAdd(d.entry)}>Add</button>}</td></tr>)}{!made.length && <tr><td className="muted">No rule makes one from a {PARTS_OF_SPEECH[e.pos ?? ""]?.label ?? "word without a kind"}.</td></tr>}</tbody></table>}
      {stage?.evolves && <History vault={vault} lang={p.path} id={e.id} />}
      {from.from.length > 0 && <><h4>Comes from <span className="muted">{e.etymon && ETYMON_KINDS[e.etymon.kind]}</span></h4><div className="le-tree" data-testid="word-from">{up(from, "u")}</div></>}
      {into.length > 0 && <><h4>What came of it</h4><div className="le-tree" data-testid="word-into">{down(into, "d")}</div></>}
      {uses.length > 0 && <><h4>Used in <span className="muted">{uses.length} sentence{uses.length === 1 ? "" : "s"}</span></h4><div data-testid="word-uses">{uses.slice(0, 5).map((u, i) => <div key={i}><button className="linkish small" onClick={() => p.onOpen(u.note)}>{vault.get(u.note)?.title}</button><Sentence s={u.sentence} /></div>)}</div></>}
      <div className="wk-actions">
        {note ? <button onClick={() => p.onOpen(note.path)} data-testid="word-note">Open its note</button> : <button onClick={onNote} title="For a word with a story: a note of its own" data-testid="word-note">Give it a note</button>}
        {word.changed && <button onClick={onRestore}>Undo {p.title}'s changes to it</button>}
        <button onClick={onDrop} data-testid="word-drop">{word.own && !word.changed ? "Remove" : `Not used in ${p.title}`}</button>
      </div>
      <datalist id="le-pos">{Object.entries(PARTS_OF_SPEECH).map(([k, x]) => <option key={k} value={k}>{x.label}</option>)}</datalist>
      <datalist id="le-sessions">{lensInfo(vault, {}).sessions.map((s) => <option key={s.path} value={s.title} />)}</datalist>
      <datalist id="le-class">{classes.map((c) => <option key={c} value={c} />)}</datalist>
      <datalist id="le-fields">{fieldNames.map((f) => <option key={f} value={f} />)}</datalist>
      <datalist id="le-register">{["formal", "slang", "poetic", "taboo", "old-fashioned", "religious"].map((f) => <option key={f} value={f} />)}</datalist>
    </div>
  );
}
