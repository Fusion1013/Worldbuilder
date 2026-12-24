/** Grammar: tables of forms, how sentences go, how new words are made, and sentences word by word (LANGUAGES.md §8). */
import { useEffect, useMemo, useState } from "react";
import {
  CATEGORIES, compileGrammar, corpus, entryOf, glossBlock, glossText, grammarMutations, languageFile, languageIndex, lexicon, newId, newTextMutations, noteHeadings, paradigms, parseWordLine, partOfSpeech, PARTS_OF_SPEECH, retell, soundsOf, storeWords, textsIn, tryTable, TYPOLOGY, wordsOf,
  type FormCell, type Grammar, type GrammarProblem, type InflectionTable,
} from "@worldbuilder/core";
import { SoundKeys, TextField } from "../fields.tsx";
import { Inherited, type TabProps } from "../LanguageEditor.tsx";
import { FormsTable, useAsText } from "../LineForms.tsx";
import { ParadigmTable, Sentence } from "../Paradigm.tsx";
import { Numbers, Phrase } from "./PhraseTools.tsx";

const VIEWS = { forms: "Forms", sentences: "How sentences go", words: "New words", texts: "Sentences and texts", phrase: "Draft a phrase", numbers: "Numbers" } as const;
type View = keyof typeof VIEWS;
const lines = (t: string) => { const l = t.replace(/\s+$/, "").split("\n").map((x) => x.trimEnd()); return l.length === 1 && !l[0] ? [] : l; };
/** Tables to start from. */
const STARTS: { label: string; pos: string; axes: string[]; categories: string[]; rules: string[] }[] = [
  { label: "Nouns: one and many", pos: "n", axes: ["number"], categories: ["number: sg, pl"], rules: ["sg: 0", "pl: -s"] },
  { label: "Nouns: case and number", pos: "n", axes: ["case", "number"], categories: ["case: nom, acc, gen, dat", "number: sg, pl"], rules: ["nom sg: 0", "acc sg: -n", "gen sg: -s", "dat sg: -e", "pl: -en"] },
  { label: "Verbs: time and person", pos: "v", axes: ["tense", "person", "number"], categories: ["tense: prs, pst", "person: 1, 2, 3", "number: sg, pl"], rules: ["prs: 0", "prs 3 sg: -s", "pst: -ed"] },
  { label: "Adjectives: gender and number", pos: "adj", axes: ["gender", "number"], categories: ["gender: m, f, n", "number: sg, pl"], rules: ["m: 0", "f: -a", "n: -o", "pl: -i"] },
  { label: "Adjectives: more and most", pos: "adj", axes: ["degree"], categories: ["degree: pos, cmpr, sup"], rules: ["pos: 0", "cmpr: -er", "sup: -est"] },
  { label: "An empty table", pos: "n", axes: ["number"], categories: ["number: sg, pl"], rules: ["sg: 0"] },
];
const idOf = (line: string) => line.split(":")[0].trim().toLowerCase().replace(/\s+/g, "-");
const nameOf = (t: InflectionTable) => t.label ?? `${(PARTS_OF_SPEECH[t.pos]?.label ?? t.pos).replace(/^./, (c) => c.toUpperCase())}s${t.class ? `, ${t.class}` : ""}`;

/** Lines that are read as they are typed and saved on leaving. */
function Lines({ value, onDraft, onSave, label, rows, placeholder, testid }: { value: string[]; onDraft: (l: string[]) => void; onSave: (l: string[]) => void; label: string; rows: number; placeholder?: string; testid: string }) {
  const saved = value.join("\n"), [text, setText] = useState(saved);
  useEffect(() => setText(saved), [saved]);
  const save = () => { if (lines(text).join("\n") !== saved) onSave(lines(text)); else if (text !== saved) setText(saved); };
  return <textarea className="le-rules" rows={Math.max(rows, Math.min(22, text.split("\n").length + 1))} spellCheck={false} aria-label={label} placeholder={placeholder} value={text} onChange={(e) => { setText(e.target.value); onDraft(lines(e.target.value)); }} onBlur={save} onKeyDown={(e) => { if (e.key === "Escape") { setText(saved); onDraft(value); } if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) save(); }} data-testid={testid} />;
}
const Problems = ({ list }: { list: GrammarProblem[] }) => <>{list.map((x, i) => <div key={i} className="le-issue">{x.line === undefined ? "" : `Line ${x.line + 1}: `}{x.message}</div>)}</>;

export function GrammarTab(p: TabProps) {
  const { vault, path, title } = p, saved: Grammar = p.sounds.grammar ?? {}, [view, setView] = useState<View>("forms"), [typing, setTyping] = useState<Partial<Grammar>>({});
  const own = !p.sounds.from.grammar || p.sounds.from.grammar === path, g: Grammar = { ...saved, ...typing };
  useEffect(() => setTyping({}), [p.sounds.grammar]);
  const save = (label: string, change: Partial<Grammar>) => { const next: Grammar = { ...(languageFile(vault, path).data.grammar ?? {}), ...change }; for (const k of Object.keys(next) as (keyof Grammar)[]) { const v = next[k]; if (v === undefined || (Array.isArray(v) ? !v.length : typeof v === "object" && !Object.keys(v).length)) delete next[k]; } return p.save(label, { grammar: Object.keys(next).length ? next : undefined }); };
  const sounds = soundsOf(vault, p.sounds.from.grammar ?? path);
  const read = useMemo(() => compileGrammar(g, p.sounds.from.grammar ?? path, sounds, (t) => { const d = vault.calendars.parse(t); return "error" in d ? undefined : d.from; }), [saved, typing, sounds.phonology, sounds.orthographies, vault, path]);   // eslint-disable-line react-hooks/exhaustive-deps
  const book = () => { const { path: at, ms } = grammarMutations(vault, path); void p.run(`Grammar note of ${title}`, ms).then((ok) => ok && p.onOpen(at)); };
  const part = { g, read, save, own, draft: (c: Partial<Grammar>) => setTyping({ ...typing, ...c }) };
  return (
    <div data-testid="le-grammar">
      <div className="le-line">
        <div className="seg" role="group" aria-label="Part of the grammar">{(Object.keys(VIEWS) as View[]).map((v) => <button key={v} className={view === v ? "on" : ""} onClick={() => setView(v)} data-testid={`gr-${v}`}>{VIEWS[v]}</button>)}</div>
        <span className="spacer" />
        <button onClick={book} title="Everything here and what the note says, as one note to read" data-testid="gr-book">Make a grammar note</button>
      </div>
      {view !== "phrase" && view !== "numbers" && <Inherited p={p} part="grammar" what="grammar" />}
      {view === "forms" ? <Forms p={p} {...part} /> : view === "sentences" ? <Settings p={p} {...part} /> : view === "words" ? <NewWords p={p} {...part} /> : view === "texts" ? <Texts p={p} /> : view === "phrase" ? <Phrase p={p} /> : <Numbers p={p} />}
    </div>
  );
}
interface Part { p: TabProps; g: Grammar; read: ReturnType<typeof compileGrammar>; save: (label: string, change: Partial<Grammar>) => Promise<boolean>; own: boolean; draft: (c: Partial<Grammar>) => void }

function Forms({ p, g, read, save, own, draft }: Part) {
  const [asText, asTextButtons] = useAsText();
  const { vault, path, title } = p, tables = g.tables ?? [], [pick, setPick] = useState<string>(), [sample, setSample] = useState(""), [cell, setCell] = useState<FormCell>();
  const t = tables.find((x) => x.id === pick) ?? tables[0], members = t ? wordsOf(vault, path, t.id) : [], word = sample.trim() || (own ? members.find((w) => !w.entry.irregular) : members[0])?.entry.form || "";
  const made = t ? tryTable(read, t.id, word) : [], axes = (read.tables.find((x) => x.table.id === t?.id)?.axes ?? []).map((a) => ({ ...a, values: a.values.filter((v) => v.until === undefined) })), now = cell && made.find((c) => c.key === cell.key);
  // a member that comes from the language before can have other forms than the table gives
  const real = !sample.trim() && t && !own && members[0] ? paradigms(vault, path, members[0]).find((x) => x.table.id === t.id) : undefined;
  const change = (label: string, c: Partial<InflectionTable>) => { const next = { ...t!, ...c }; for (const k of Object.keys(next) as (keyof InflectionTable)[]) if (next[k] === undefined || next[k] === "") delete next[k]; return save(`${label} (${nameOf(next)})`, { tables: (languageFile(vault, path).data.grammar?.tables ?? []).map((x) => (x.id === t!.id ? next : x)) }); };
  const add = (i: number) => {
    const s = STARTS[i], cats = g.categories ?? [], has = new Set(cats.map(idOf));
    let id = s.pos, n = 2;
    while (tables.some((x) => x.id === id)) id = `${s.pos}-${n++}`;
    // its lines may name what the language's own list doesn't have; those are said, not guessed at
    void save(`Table for ${s.label.toLowerCase()}`, { categories: [...cats, ...s.categories.filter((c) => !has.has(idOf(c)))], tables: [...tables, { id, pos: s.pos, axes: s.axes, rules: s.rules }] }).then((ok) => ok && setPick(id));
  };
  return (
    <fieldset disabled={!own}><div className="le-cols">
      <div>
        <h4>What words can say <span className="muted">by their form</span></h4>
        <Lines value={p.sounds.grammar?.categories ?? []} label="Categories" rows={3} placeholder={"case: nom, acc, gen\nnumber: sg, pl"} onDraft={(l) => draft({ categories: l })} onSave={(l) => void save("Categories", { categories: l })} testid="gr-categories" />
        <Problems list={read.problems.filter((x) => x.part === "categories")} />
        <details><summary>Usual ones, with their short names</summary><dl className="le-samples">{Object.entries(CATEGORIES).map(([k, c]) => <div key={k}><dt>{k}</dt><dd className="small">{Object.entries(c.values).map(([v, l]) => `${v} ${l}`).join(", ")}</dd></div>)}</dl><p className="muted small">Others: <code>shape: rnd = round, flt = flat</code>. One that went out of use: <code>dat [until 0880]</code>.</p></details>
        <h4>Tables</h4>
        <div className="le-line">
          {tables.map((x) => <button key={x.id} className={`chip${x === t ? " active" : ""}`} aria-pressed={x === t} onClick={() => { setPick(x.id); setCell(undefined); setSample(""); }}>{nameOf(x)}</button>)}
          <select value="" aria-label="Add a table" onChange={(e) => add(Number(e.target.value))} data-testid="gr-add-table"><option value="" disabled>+ Add a table…</option>{STARTS.map((s, i) => <option key={s.label} value={i}>{s.label}</option>)}</select>
        </div>
        {t && <div key={t.id}>
          <div className="le-form">
            <label>Name <TextField label="Name of the table" placeholder={nameOf({ ...t, label: undefined })} value={t.label ?? ""} onSave={(v) => void change("Name", { label: v.trim() || undefined })} /></label>
            <label>For <TextField label="Kind of word" list="gr-pos" value={t.pos} onSave={(v) => { if (v.trim()) void change("Kind of word", { pos: partOfSpeech(v) ?? v.trim() }); }} /></label>
            <label title="Case, then number: the last goes across">Goes by <TextField label="Categories of the table" placeholder="case, number" value={t.axes.join(", ")} onSave={(v) => void change("Categories of the table", { axes: v.split(/[,\s]+/).map((x) => x.trim().toLowerCase()).filter(Boolean) })} data-testid="gr-axes" /></label>
            <label title="Only words of this class use the table; a word says its class in the Lexicon">Only class <TextField label="Class" placeholder="all of them" value={t.class ?? ""} onSave={(v) => void change("Class", { class: v.trim() || undefined })} data-testid="gr-class" /></label>
            <label title="Words that look like this use the table without being told">Looks like <TextField label="Looks like" placeholder="-a, -e" value={t.fits ?? ""} onSave={(v) => void change("Looks like", { fits: v.trim() || undefined })} data-testid="gr-fits" /></label>
          </div>
          <div className="le-line">{asTextButtons}</div>
          {asText || !axes.length ? <Lines value={p.sounds.grammar?.tables?.find((x) => x.id === t.id)?.rules ?? []} label="Lines of the table" rows={7} placeholder={"nom sg: 0\nacc sg: -n\npl: -en"} onDraft={(l) => draft({ tables: tables.map((x) => (x.id === t.id ? { ...x, rules: l } : x)) })} onSave={(l) => void change("Forms", { rules: l })} testid="gr-rules" />
            : <FormsTable axes={axes} rules={p.sounds.grammar?.tables?.find((x) => x.id === t.id)?.rules ?? []} onSave={(l) => void change("Forms", { rules: l })} onText={<><b>Text</b> shows all of them.</>} />}
          <Problems list={read.problems.filter((x) => x.part === "tables" && x.table === t.id)} />
          {asText && <>
          <SoundKeys symbols={(p.sounds.phonology?.inventory ?? []).map((x) => x.symbol).filter((x) => !/^[a-z]$/.test(x))} extra={["∅"]} />
          <details><summary>How to write them</summary><div className="muted small le-help">
            <p><code>acc pl: -um</code> an ending; <code>ge- -t</code> goes around the word; <code>-um-</code> goes inside it; <code>0</code> leaves it as it is; <code>none</code> says there is no such form.</p>
            <p><code>pl: -en</code> is for every plural that has no closer line. <code>1/2 sg: -e</code> is for either.</p>
            <p><code>a {">"} e | -er</code> changes the word first, as in Evolution, then adds the ending. <code>CV~</code> says its first sounds twice, <code>~</code> all of it.</p>
            <p><code>past = i {">"} a</code> names a stem, used as <code>{"{past} -on"}</code>. <code>stem = an {">"} 0 / _#</code> is what all lines start from, and <code>{"{word}"}</code> the word itself. A word of its own: <code>pst: hav {"{past}"}</code>, or <code>"went"</code> for another word altogether.</p>
            <p><code>[0880] dat: none</code> from then on, <code>[until 0880]</code> before.</p>
          </div></details>
          </>}
          <button className="linkish small" onClick={() => void save(`Remove the table ${nameOf(t)}`, { tables: tables.filter((x) => x.id !== t.id) })}>Remove this table</button>
        </div>}
        <h4>Where parts meet <span className="muted">for all endings</span></h4>
        <Lines value={p.sounds.grammar?.joins ?? []} label="Changes where parts meet" rows={2} placeholder={"a + e > e\nb > p / _+s"} onDraft={(l) => draft({ joins: l })} onSave={(l) => void save("Where parts meet", { joins: l })} testid="gr-joins" />
        <Problems list={read.problems.filter((x) => x.part === "joins")} />
        <datalist id="gr-pos">{Object.entries(PARTS_OF_SPEECH).map(([k, x]) => <option key={k} value={k}>{x.label}</option>)}</datalist>
      </div>
      <div>
        {t ? <>
          <h4>{word || "Try it on a word"}</h4>
          <input value={sample} placeholder={word ? "Try another word…" : "Try it on a word…"} aria-label="Try the table on a word" spellCheck={false} onChange={(e) => setSample(e.target.value)} data-testid="gr-sample" />
          {word && axes.length > 0 && <ParadigmTable p={real ?? { axes, cells: made }} onCell={setCell} on={cell?.key} />}
          {(real ? cell : now) && <p className="muted small" data-testid="gr-how"><b>{(real ? cell! : now!).form || "–"}</b>{(real ? cell! : now!).ipa && ` /${(real ? cell! : now!).ipa}/`}: {(real ? cell! : now!).how}{!real && now!.line !== undefined && `, by line ${now!.line + 1}`}</p>}
          {made.some((c) => c.missing) && <p className="le-issue">No line says what goes where there is a ?.</p>}
          <h4>Words that go by it <span className="muted">{members.length}</span></h4>
          <div className="le-line">{members.slice(0, 40).map((w) => <button key={w.entry.id} className="linkish" title={w.entry.senses[0]?.gloss} onClick={() => p.onWord(w.entry.id)}>{w.entry.form}{w.entry.irregular ? "*" : ""}</button>)}{members.length > 40 && <span className="muted">and {members.length - 40} more</span>}{!members.length && <span className="muted">None in {title} yet{t.class ? `: a word says its class in the Lexicon${t.fits ? ", or looks like it" : ""}` : ""}.</span>}</div>
          {members.some((w) => w.entry.irregular) && <p className="muted small">* has forms of its own</p>}
        </> : <p className="muted">Add a table to make the forms of {title}'s words: how one becomes many, or what a verb looks like in the past. Every word of that kind then has them.</p>}
        <InNote p={p} />
      </div>
    </div></fieldset>
  );
}
/** What the language's note says about its grammar. */
function InNote({ p }: { p: TabProps }) {
  const hs = noteHeadings(p.vault.get(p.path)!).filter((h) => h.text !== p.title);
  if (!hs.length) return null;
  const top = Math.min(...hs.map((h) => h.level));
  return <><h4>In its note <button className="linkish" onClick={() => p.onOpen(p.path)}>open</button></h4><div className="muted small">{hs.slice(0, 30).map((h, i) => <div key={i} style={{ paddingLeft: (h.level - top) * 14 }}>{h.text}</div>)}</div></>;
}

function Settings({ p, g, save, own }: Part) {
  const typ = g.typology ?? {};
  return (
    <fieldset disabled={!own}><div className="le-cols">
      <div className="le-form le-typology">{Object.entries(TYPOLOGY).map(([k, t]) => { const v = typ[k] ?? "", odd = v && !t.options[v]; return (
        <label key={k}>{t.label} <select value={v} onChange={(e) => { const next = { ...typ }; if (e.target.value) next[k] = e.target.value; else delete next[k]; void save(t.label, { typology: next }); }} data-testid={`gr-set-${k}`}><option value="">not said</option>{odd && <option value={v}>{v}</option>}{Object.entries(t.options).map(([o, l]) => <option key={o} value={o}>{k === "order" && o !== "free" ? `${o}: ${l}` : l}</option>)}</select></label>); })}</div>
      <div><p className="muted">For you and other readers: they stand in the Overview and in the grammar note. Nothing is reordered by them yet.</p><InNote p={p} /></div>
    </div></fieldset>
  );
}

function NewWords({ p, read, save, own, draft }: Part) {
  const mine = read.derivation, words = lexicon(p.vault, p.path);
  return (
    <fieldset disabled={!own}><div className="le-cols">
      <div>
        <h4>Rules for new words</h4>
        <Lines value={p.sounds.grammar?.derivation ?? []} label="Rules for new words" rows={6} placeholder={'n > adj: -ig "full of {}"\nv > n: -er "one who {}s"'} onDraft={(l) => draft({ derivation: l })} onSave={(l) => void save("Rules for new words", { derivation: l })} testid="gr-derivation" />
        <Problems list={read.problems.filter((x) => x.part === "derivation")} />
        <p className="muted small">From one kind of word to another, how, and what it then means: <code>{'n > adj: -ig "full of {}"'}</code>. The {"{}"} is the meaning of the word it is made from. Stems change here as they do in Forms.</p>
      </div>
      <div>
        <h4>What they do</h4>
        {mine.map((d) => { const n = words.filter((w) => d.from === "any" || w.entry.pos === d.from).length; return <p key={d.line}><code>{d.how}</code> <span className="muted">for {n} {PARTS_OF_SPEECH[d.from]?.label ?? "word"}{n === 1 ? "" : "s"}</span></p>; })}
        <p className="muted">{mine.length ? "Open a word in the Lexicon and choose “Make a new word from it”. The new word follows the old one when that changes." : "No rules yet."}</p>
      </div>
    </div></fieldset>
  );
}

function Texts({ p }: { p: TabProps }) {
  const { vault, version, path, title } = p, [text, setText] = useState(""), [free, setFree] = useState(""), [to, setTo] = useState(path), [year, setYear] = useState(""), [add, setAdd] = useState<string>(), [name, setName] = useState<string>(), [copied, setCopied] = useState(false);
  const code = text.trim() ? `${text.trim().replace(/\n\s*\n/g, "\n")}` : "", b = useMemo(() => (code ? glossBlock(vault, path, "", code.split("\n").join("\n\n")) : null), [vault, version, path, code]);
  const ss = b && typeof b !== "string" ? b.sentences.map((s, i, l) => (i === l.length - 1 && free.trim() ? { ...s, translation: free.trim() } : s)) : [];
  const when = year.trim() ? vault.calendars.parse(year) : null, t = when && !("error" in when) ? when.from : null, texts = textsIn(vault, path), uses = corpus(vault).filter((u) => u.lang === path), notes = [...new Set([...texts.map((n) => n.path), ...uses.map((u) => u.note)])];
  const unknown = [...new Set(ss.flatMap((s) => s.tokens.filter((x) => x.state === "unknown").map((x) => x.text.replace(/-/g, "").toLowerCase())))];
  const seen = new Map<string, { form: string; n: number; gloss: string }>();
  for (const u of uses) for (const k of u.sentence.tokens) if (k.pick) { const e = k.pick.word.entry, h = seen.get(e.id); if (h) h.n++; else seen.set(e.id, { form: e.form, n: 1, gloss: e.senses[0]?.gloss ?? "" }); }
  const wrong = uses.filter((u) => u.sentence.tokens.some((x) => x.state === "differs" || x.state === "unknown")), draft = add === undefined ? null : parseWordLine(add);
  const put = () => { if (draft && typeof draft !== "string") { const e = entryOf(vault, path, draft, newId()); void p.save(`Add ${e.form}`, { lexicon: storeWords(vault, path, [e]) }).then((ok) => ok && setAdd(undefined)); } };
  const make = () => { if (name?.trim()) { const { path: at, ms } = newTextMutations(vault, path, name); void p.run(`Text ${name.trim()}`, ms).then((ok) => { if (ok) { setName(undefined); p.onOpen(at); } }); } };
  const copy = () => void navigator.clipboard.writeText(`\`\`\`gloss lang="${title}"\n${ss.map(glossText).join("\n\n")}\n\`\`\`\n`).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); });
  return (
    <div className="le-cols">
      <div>
        <h4>Try a sentence</h4>
        <textarea rows={3} spellCheck={false} placeholder={`A sentence in ${title}`} aria-label={`A sentence in ${title}`} value={text} onChange={(e) => setText(e.target.value)} data-testid="gr-sentence" />
        <input className="le-wide" placeholder="What it means, in your own words" aria-label="Translation" value={free} onChange={(e) => setFree(e.target.value)} />
        {ss.map((s, i) => <Sentence key={i} s={s} onWord={(id) => p.onWord(id)} />)}
        {unknown.length > 0 && <div className="le-line"><span className="muted">Not in the lexicon:</span>{unknown.map((u) => <button key={u} className="chip" onClick={() => setAdd(`${u} n. `)} data-testid="gr-unknown">+ {u}</button>)}</div>}
        {add !== undefined && <><div className="le-line"><input className="grow" autoFocus value={add} aria-label="Add a word" onChange={(e) => setAdd(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") put(); if (e.key === "Escape") setAdd(undefined); }} data-testid="gr-add-word" /><button className="primary" disabled={!draft || typeof draft === "string"} onClick={put}>Add</button></div>{typeof draft === "string" && <div className="muted small">{draft}</div>}</>}
        {ss.length > 0 && <div className="wk-actions"><button onClick={copy} title="A gloss block to paste into any note" data-testid="gr-copy">{copied ? "Copied" : "Copy for a note"}</button></div>}
        {ss.length > 0 && <>
          <h4>The same in another age</h4>
          <div className="le-line"><select value={to} aria-label="Language to say it in" onChange={(e) => setTo(e.target.value)} data-testid="gr-retell">{[...languageIndex(vault).byPath.values()].map((l) => <option key={l.note.path} value={l.note.path}>{l.note.title}</option>)}</select><input placeholder="as in the year…" aria-label="Year" value={year} onChange={(e) => setYear(e.target.value)} style={{ width: 120 }} /></div>
          {when && "error" in when && <div className="le-issue">{year} isn't a date</div>}
          {ss.map((s, i) => { const r = retell(vault, s, to, t); return <p key={i} data-testid="gr-retold">{r.map((x, k) => <span key={k} className={x.form ? "" : "le-issue"} title={x.other ? "Another word with this meaning" : x.form ? undefined : "This word or form isn't there"}>{x.form ?? `[${x.text}]`} </span>)}</p>; })}
          <p className="muted small">Word for word, in the same order. A word that is lost gives way to another with its meaning; [ ] is what isn't there.</p>
        </>}
      </div>
      <div>
        <h4>Texts in {title}</h4>
        {notes.length > 0 ? <ul className="le-plain">{notes.map((n) => <li key={n}><button className="linkish" onClick={() => p.onOpen(n)}>{vault.get(n)!.title}</button> <span className="muted">{uses.filter((u) => u.note === n).length || "no"} sentence{uses.filter((u) => u.note === n).length === 1 ? "" : "s"}</span>{wrong.some((u) => u.note === n) && <span className="le-issue"> has words that don't match the lexicon</span>}</li>)}</ul> : <p className="muted">None yet. A sentence in a note is a <code>gloss</code> block: the text, and what it means in quotes below it.</p>}
        {name === undefined ? <button onClick={() => setName("")} data-testid="gr-new-text">New text…</button> : <div className="le-line"><input className="grow" autoFocus placeholder="Its title" aria-label="Title of the text" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") make(); if (e.key === "Escape") setName(undefined); }} /><button className="primary" disabled={!name.trim()} onClick={make}>Make</button><button onClick={() => setName(undefined)}>Cancel</button></div>}
        {seen.size > 0 && <><h4>Words in them</h4><table className="le-history"><tbody>{[...seen].sort((a, b) => b[1].n - a[1].n).slice(0, 30).map(([id, x]) => <tr key={id}><td><button className="linkish" onClick={() => p.onWord(id)}>{x.form}</button></td><td className="muted">{x.gloss}</td><td>{x.n}</td></tr>)}</tbody></table></>}
      </div>
    </div>
  );
}
