/** Lexicon: the language's words, searched both ways, added a line at a time (LANGUAGES.md §9). */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  entryAt, stageOf, storeWords, wordNote, byForm, dictionaryMutations, dropWord, entryOf, fieldCounts, FIELDS, fieldsOf, goneWords, inField, lexicon, lexiconCsv, liftText, lexiconIssues, newId, ownWords, parseWordLine, parseWordQuery, PARTS_OF_SPEECH, saidOf, searchWords, suggestWords,
  wordAt, wordNoteMutations, wordNoteSync, WORD_ISSUES, type Entry, type Word, type WordIssueKind,
} from "@worldbuilder/core";
import { download } from "../../battle/common.ts";
import { Gaps } from "../Gaps.tsx";
import { ImportWords } from "../ImportWords.tsx";
import type { TabProps } from "../LanguageEditor.tsx";
import { WordForm } from "../WordForm.tsx";

const ROW = 26;
const SORTS = { form: "by word", gloss: "by meaning", field: "by what it's about", date: "by first use", new: "newest first" } as const;

/** Only the rows in view are drawn, so ten thousand words scroll as ten do. */
function Rows({ words, render, focus }: { words: Word[]; render: (w: Word) => React.ReactNode; focus: string | undefined }) {
  const ref = useRef<HTMLDivElement>(null), [top, setTop] = useState(0), [h, setH] = useState(500);
  useEffect(() => { const el = ref.current!, ro = new ResizeObserver(() => setH(el.clientHeight)); ro.observe(el); return () => ro.disconnect(); }, []);
  // a word opened from elsewhere is brought into view
  useEffect(() => { const i = words.findIndex((w) => w.entry.id === focus), el = ref.current!; if (i >= 0 && (i * ROW < el.scrollTop || (i + 1) * ROW > el.scrollTop + el.clientHeight)) el.scrollTop = Math.max(0, i * ROW - el.clientHeight / 3); }, [focus, words]);
  const first = Math.max(0, Math.floor(top / ROW) - 8), last = Math.min(words.length, Math.ceil((top + h) / ROW) + 8);
  return <div className="le-rows" ref={ref} onScroll={(e) => setTop(e.currentTarget.scrollTop)} data-testid="lexicon-rows"><div style={{ height: words.length * ROW, position: "relative" }}>{words.slice(first, last).map((w, i) => <div key={w.entry.id} className="le-row-at" style={{ top: (first + i) * ROW, height: ROW }}>{render(w)}</div>)}</div></div>;
}

export function LexiconTab(p: TabProps) {
  const { vault, version, path, sounds, title } = p, all = lexicon(vault, path);
  const [view, setView] = useState<"words" | "gaps">("words"), [find, setFind] = useState(""), [pos, setPos] = useState(""), [field, setField] = useState(""), [look, setLook] = useState<WordIssueKind | "all" | "">(""), [sort, setSort] = useState<keyof typeof SORTS>("form"), [now, setNow] = useState(false);
  const [quick, setQuick] = useState(""), [bring, setBring] = useState<string | null>(null), rolled = useRef(""), quickRef = useRef<HTMLInputElement>(null);
  const issues = useMemo(() => lexiconIssues(vault, path), [vault, all, sounds, version]);   // eslint-disable-line react-hooks/exhaustive-deps
  const fields = useMemo(() => fieldCounts(all), [all]), evolves = !!stageOf(vault, path)?.evolves, gone = goneWords(vault, path);
  const query = useMemo(() => parseWordQuery(find), [find]);
  const kinds = [...new Set(all.map((w) => w.entry.pos).filter((x): x is string => !!x))].sort(), marked = new Set(issues.filter((i) => look === "all" || i.kind === look).map((i) => i.id));
  const shown = useMemo(() => {
    const pool = all.filter((w) => (!pos || (w.entry.pos ?? "?") === pos) && (!field || (field === "?" ? !fieldsOf(w.entry).length : fieldsOf(w.entry).some((f) => inField(f, field)))) && (!look || marked.has(w.entry.id)) && (!now || wordAt(vault, w.entry, p.cursor) === "used"));
    const hits = searchWords(vault, pool, query);
    if (query.text) return hits;
    const key = (w: Word) => (sort === "gloss" ? w.entry.senses[0]?.gloss.replace(/^(to|a|an|the) /, "") || "\uffff" : sort === "field" ? fieldsOf(w.entry)[0] ?? "\uffff" : sort === "date" ? w.entry.attested ?? "\uffff" : "");
    return [...hits].sort(sort === "new" ? (a, b) => (a.entry.id < b.entry.id ? 1 : -1) : (a, b) => byForm.compare(key(a), key(b)) || byForm.compare(a.entry.form.replace(/^-/, ""), b.entry.form.replace(/^-/, "")));
  }, [all, vault, query, pos, field, look, issues, sort, now, p.cursor]);   // eslint-disable-line react-hooks/exhaustive-deps
  const word = all.find((w) => w.entry.id === p.word), draft = quick.trim() ? parseWordLine(quick) : null;
  const like = draft && typeof draft !== "string" ? all.filter((w) => w.entry.form.toLowerCase() === draft.form.toLowerCase()) : [];

  const saveWords = (label: string, put: Entry[]) => p.save(label, { lexicon: storeWords(vault, path, put) }, wordNoteSync(vault, put, path));
  const saveAll = (label: string, next: Entry[]) => p.save(label, { lexicon: next.length ? next : undefined });
  const add = () => {
    if (!draft || typeof draft === "string") return;
    const e = entryOf(vault, path, draft, newId());
    void saveWords(`Add ${e.form}`, [e]).then((ok) => { if (ok) { setQuick(""); rolled.current = ""; p.onWord(e.id); } });
  };
  /** A new word at the start of the line; again, another in its place. */
  const roll = () => {
    const was = rolled.current && quick.startsWith(rolled.current) ? rolled.current : "", rest = (was ? quick.slice(was.length) : quick.replace(/^\?/, "")).trimStart(), d = parseWordLine("x " + rest);
    const [s] = suggestWords(sounds, { pos: typeof d === "string" ? undefined : d.pos, count: 1, seed: Math.floor(Math.random() * 1e9), taken: all.map((w) => w.entry.form) });
    if (s) { rolled.current = s.form; setQuick(`${s.form} ${rest}`); quickRef.current?.focus(); }
  };
  const makeNote = (w: Word) => { const { path: at, ms } = wordNoteMutations(vault, w); void p.run(`Note about ${w.entry.form}`, ms).then((ok) => ok && p.onOpen(at)); };
  const secrets = all.some((w) => w.entry.secret), hidden = (l: string) => { const n = vault.get(l); return !n || vault.isSecret(n); };
  const out = (how: string) => {
    if (how === "csv") download(`${title} words.csv`, new Blob(["\uFEFF" + lexiconCsv(vault, shown)], { type: "text/csv" }));
    else if (how === "lift") download(`${title} words.lift`, new Blob([liftText(vault, path, shown)], { type: "application/xml" }));
    else if (how) { const { path: at, ms } = dictionaryMutations(vault, path, { secrets: how === "gm", hidden }); void p.run(`Dictionary of ${title}`, ms).then((ok) => ok && p.onOpen(at)); }
  };
  const row = (w: Word) => {
    const e = now ? entryAt(vault, path, w, p.cursor) : w.entry, said = saidOf(sounds, e), when = wordAt(vault, e, p.cursor);
    return (
      <button className={"le-entry" + (w === word ? " on" : "") + ((w.own || w.computed) && when === "used" ? "" : " faded")} onClick={() => p.onWord(e.id)} title={when === "later" ? `First used ${e.attested}` : when === "gone" ? `Last used ${e.obsolete}` : w.own ? undefined : w.computed ? "Worked out from the language before" : `A word of ${vault.get(w.lang)?.title}`}>
        <b>{[e.form, ...(e.variants ?? [])].join(", ")}</b><span className="muted le-ipa">{said ? `/${said.ipa}/` : ""}</span><i className="muted">{e.pos}</i>
        <span className="le-gloss">{e.senses.map((s) => s.gloss).filter(Boolean).join("; ") || <span className="le-issue">no meaning</span>}</span>
        <span className="muted le-about">{fieldsOf(e).join(", ")}</span>{e.secret && <span className="gm">GM</span>}{wordNote(vault, w) && <span title="Has a note">📝</span>}
      </button>
    );
  };

  return (
    <div className="le-lex-box"><div className={"le-lex" + (view === "words" && word ? " with-word" : "")} data-testid="le-lexicon">
      <div className="le-lex-top">
        <div className="le-line">
          <div className="seg" role="group" aria-label="Lexicon view"><button className={view === "words" ? "on" : ""} onClick={() => setView("words")}>Words <span className="muted">{all.length.toLocaleString("en-US")}</span></button><button className={view === "gaps" ? "on" : ""} onClick={() => setView("gaps")} data-testid="le-gaps-open">Gaps</button></div>
          {view === "words" && <input type="search" className="grow" placeholder="A word, a meaning, or pos = v and field = sea" title="Finds words by spelling, sound and meaning. Conditions: pos, field, from, tag, register, class, form, gloss, has, no" aria-label="Search the words" value={find} onChange={(e) => setFind(e.target.value)} data-testid="lexicon-find" />}
          {view === "gaps" && <span className="spacer" />}
          <button onClick={() => setBring("")} data-testid="words-import">Bring in…</button>
          <select value="" aria-label="Take out" disabled={!all.length} onChange={(e) => out(e.target.value)} data-testid="words-export"><option value="">Take out…</option><option value="csv">{shown.length === all.length ? "Spreadsheet (CSV)" : `Spreadsheet of these ${shown.length} (CSV)`}</option><option value="lift">For dictionary programs (LIFT)</option><option value="note">Dictionary note</option>{secrets && <option value="gm">Dictionary note with secret words</option>}</select>
        </div>
        {view === "words" && <>
          <div className="le-line">
            {sounds.phonology && <button onClick={roll} title="Make up a word" aria-label="Make up a word" data-testid="quick-roll">🎲</button>}
            <input ref={quickRef} className="grow" placeholder="Add a word: hlaf n. bread; loaf" aria-label="Add a word" spellCheck={false} value={quick} onChange={(e) => setQuick(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") add(); if (e.key === "Escape") setQuick(""); }}
              onPaste={(e) => { const t = e.clipboardData.getData("text"); if (/\n\s*\S/.test(t)) { e.preventDefault(); setBring(t); } }} data-testid="quick-word" />
            <button className="primary" disabled={!draft || typeof draft === "string"} onClick={add} data-testid="quick-add">Add</button>
          </div>
          {draft && <div className="muted small" data-testid="quick-preview" aria-live="polite">{typeof draft === "string" ? draft : <><b>{[draft.form, ...(draft.variants ?? [])].join(", ")}</b> {draft.ipa && `/${draft.ipa}/ `}<i>{draft.pos && (PARTS_OF_SPEECH[draft.pos]?.label ?? draft.pos)}</i> {draft.senses.map((s) => `"${s.gloss}"${s.fields ? ` (${s.fields.join(", ")})` : ""}${s.definition ? `: ${s.definition}` : ""}`).join(", ") || "no meaning yet"}{draft.etymology && ` ← ${draft.etymology}`}{draft.attested && `, from ${draft.attested}`}{like.length > 0 && <span className="le-issue"> There is a {like.map((w) => `${w.entry.form} "${w.entry.senses[0]?.gloss ?? ""}"`).join(", ")} already</span>}</>}</div>}
          {all.length > 0 && <div className="le-line le-filter">
            <select value={pos} aria-label="Part of speech" onChange={(e) => setPos(e.target.value)} data-testid="lexicon-pos"><option value="">every kind</option>{kinds.map((k) => <option key={k} value={k}>{PARTS_OF_SPEECH[k]?.label ?? k}</option>)}{all.some((w) => !w.entry.pos) && <option value="?">no kind given</option>}</select>
            <select value={field} aria-label="What it is about" onChange={(e) => setField(e.target.value)} data-testid="lexicon-field"><option value="">about anything</option>{fields.map((f) => <option key={f.field} value={f.field}>{"\u2003".repeat(f.field.split("/").length - 1)}{f.field.split("/").at(-1)} · {f.count}</option>)}{all.some((w) => !fieldsOf(w.entry).length) && <option value="?">not said</option>}</select>
            <select value={sort} aria-label="Order" disabled={!!query.text} onChange={(e) => setSort(e.target.value as keyof typeof SORTS)}>{Object.entries(SORTS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
            {issues.length > 0 && <select value={look} aria-label="Things to look at" onChange={(e) => setLook(e.target.value as WordIssueKind | "all" | "")} data-testid="lexicon-issues"><option value="">to look at…</option><option value="all">Anything · {new Set(issues.map((i) => i.id)).size}</option>{(Object.keys(WORD_ISSUES) as WordIssueKind[]).filter((k) => issues.some((i) => i.kind === k)).map((k) => <option key={k} value={k}>{WORD_ISSUES[k]} · {new Set(issues.filter((i) => i.kind === k).map((i) => i.id)).size}</option>)}</select>}
            {p.cursor !== null && (evolves || all.some((w) => w.entry.attested || w.entry.obsolete)) && <label className="chk"><input type="checkbox" checked={now} onChange={(e) => setNow(e.target.checked)} data-testid="lexicon-now" /> {evolves ? "As they were in" : "Only those in use at"} {vault.calendars.format(Math.floor(p.cursor), "year")}</label>}
            {shown.length !== all.length && <span className="muted" data-testid="lexicon-count">{shown.length} of {all.length}</span>}
          </div>}
          {query.error && <div className="le-issue">{query.error}</div>}
        </>}
      </div>
      {view === "gaps" ? <Gaps p={p} words={all} onSave={saveWords} onWord={(id) => { setView("words"); p.onWord(id); }} /> : <>
        {shown.length ? <Rows words={shown} render={row} focus={word?.entry.id} /> : <div className="empty">{all.length ? "No word fits." : <>{title} has no words yet. Add one above, bring in a list, or start with <button className="linkish" onClick={() => setView("gaps")}>the core words</button>.</>}</div>}
        {word && <aside className="le-side">
          <button className="icon le-close" aria-label="Close the word" onClick={() => p.onWord(undefined)}>×</button>
          <WordForm p={p} word={word} issues={issues.filter((i) => i.id === word.entry.id)} fieldNames={[...new Set([...fields.map((f) => f.field), ...FIELDS])]} onPut={(l, e) => void saveWords(l, [e])} onAdd={(e) => void saveWords(`Add ${e.form}`, [e]).then((ok) => ok && p.onWord(e.id))}
            onDrop={() => void saveAll(`Remove ${word.entry.form}`, dropWord(vault, path, word.entry.id)).then((ok) => ok && p.onWord(undefined))} onRestore={() => void saveAll(`${word.entry.form} without changes`, ownWords(vault, path).filter((e) => e.id !== word.entry.id))}
            onWord={(l, id) => p.onWord(id, l)} onNote={() => makeNote(word)} />
        </aside>}
      </>}
      {view === "words" && gone.length > 0 && <details className="le-gone"><summary className="muted">Not used in {title} ({gone.length})</summary>{gone.map((w) => <button key={w.entry.id} className="chip" title="Use it again" onClick={() => void saveAll(`Use ${w.entry.form} again`, ownWords(vault, path).filter((e) => e.id !== w.entry.id))}>{w.entry.form} ↺</button>)}</details>}
      {bring !== null && <ImportWords p={p} start={bring} onSave={saveWords} onClose={() => setBring(null)} />}
    </div></div>
  );
}
