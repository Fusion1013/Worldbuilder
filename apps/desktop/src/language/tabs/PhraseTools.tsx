/** A first draft of a phrase, and counting (LANGUAGES.md §13.3, §13.8). */
import { useEffect, useMemo, useState } from "react";
import {
  englishNumber, entryOf, languageSounds, lexicon, newId, newTextMutations, numberWords, NUMBER_STARTS, PARTS_OF_SPEECH, parseWordLine, readNumberRules, sayNumber, storeWords, suggestWords, translate, type Mutation,
} from "@worldbuilder/core";
import { Inherited, isOwn, type TabProps } from "../LanguageEditor.tsx";

const POS: Record<string, string> = { noun: "n", verb: "v", name: "name", adj: "adj", adv: "adv", prep: "prep", pron: "pron", num: "num", conj: "conj" };

export function Phrase({ p }: { p: TabProps }) {
  const { vault, version, path, title } = p, [text, setText] = useState(""), [pick, setPick] = useState<Record<number, string>>({}), [add, setAdd] = useState<string>(), [seed, setSeed] = useState(1), [name, setName] = useState<string>(), [copied, setCopied] = useState(false), [year, setYear] = useState("");
  const when = year.trim() ? vault.calendars.parse(year) : null, t = when && !("error" in when) ? when.from : null;
  const r = useMemo(() => translate(vault, path, text, { t, choose: pick }), [vault, version, path, text, pick, t]);
  // another phrase: the words chosen by their place no longer fit
  useEffect(() => setPick({}), [text]);
  const draft = add === undefined ? null : parseWordLine(add);
  const put = () => { if (draft && typeof draft !== "string") { const e = entryOf(vault, path, draft, newId()); void p.save(`Add ${e.form}`, { lexicon: storeWords(vault, path, [e]) }).then((ok) => ok && setAdd(undefined)); } };
  const make = (m: { meaning: string; kind: string }, n: number) => { const pos = POS[m.kind], form = suggestWords(languageSounds(vault, path), { pos, count: 1, seed: n, taken: lexicon(vault, path).map((w) => w.entry.form) })[0]?.form ?? ""; setAdd(`${form} ${pos}. ${m.meaning}`); };
  const code = `\`\`\`gloss lang="${title}"${t !== null ? ` at=${year.trim()}` : ""}\n${r.block}\n\`\`\`\n`;
  const copy = () => void navigator.clipboard.writeText(code).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); });
  const text2 = () => { if (!name?.trim()) return; const { path: at, ms } = newTextMutations(vault, path, name); void p.run(`Text ${name.trim()}`, ms.map((m): Mutation => (m.kind === "create" && m.path === at ? { ...m, text: m.text + code } : m))).then((ok) => { if (ok) { setName(undefined); p.onOpen(at); } }); };
  return (
    <div className="le-cols">
      <div>
        <h4>In plain English</h4>
        <textarea rows={3} placeholder="We swear over stone and blood." aria-label="A phrase in English" value={text} onChange={(e) => setText(e.target.value)} data-testid="tr-text" />
        <div className="le-line"><input placeholder="as in the year…" aria-label="Year" value={year} onChange={(e) => setYear(e.target.value)} style={{ width: 130 }} />{when && "error" in when && <span className="le-issue">{year} isn't a date</span>}</div>
        <p className="muted small">Short sentences work best: who does what, to what, and where. It is a first draft to work on, not a translation to trust.</p>
        {r.missing.length > 0 && <><h4>No word for</h4><div className="le-line" data-testid="tr-missing">{r.missing.map((m) => <button key={m.at} className="chip" title={`Make a ${PARTS_OF_SPEECH[POS[m.kind]]?.label ?? "word"} for it`} onClick={() => { setSeed(seed + 1); make(m, seed); }}>+ {m.meaning}</button>)}</div></>}
        {add !== undefined && <><div className="le-line"><input className="grow" autoFocus value={add} aria-label="Add a word" onChange={(e) => setAdd(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") put(); if (e.key === "Escape") setAdd(undefined); }} data-testid="tr-add" /><button onClick={() => { const d = typeof draft === "object" ? draft : null; setSeed(seed + 1); if (d) make({ meaning: d.senses[0]?.gloss ?? "", kind: Object.keys(POS).find((k) => POS[k] === d.pos) ?? "noun" }, seed + 1); }} title="Another word that fits the sounds">🎲</button><button className="primary" disabled={!draft || typeof draft === "string"} onClick={put} data-testid="tr-put">Add</button></div>{typeof draft === "string" && <div className="muted small">{draft}</div>}</>}
      </div>
      <div>
        <h4>In {title}</h4>
        {!r.pieces.length && <p className="muted">The draft comes here, word for word.</p>}
        {r.pieces.length > 0 && <>
          <p className="tr-text" data-testid="tr-out">{r.text}</p>
          <div className="gloss-words">{r.pieces.map((x, i) => (
            <span key={i} className={`gloss-word ${x.state === "missing" ? "unknown" : ""}`}>
              {x.choices.length > 1 ? <select value={x.word?.entry.id} aria-label={`Word for ${x.meaning}`} onChange={(e) => setPick({ ...pick, [x.at]: e.target.value })} data-testid="tr-choice">{x.choices.map((w) => <option key={w.entry.id} value={w.entry.id}>{w === x.word ? x.text : w.entry.form} · {w.entry.senses[0]?.gloss}</option>)}</select>
                : x.word ? <button className="linkish" onClick={() => p.onWord(x.word!.entry.id)}>{x.text}</button> : <span>{x.text}</span>}
              <span className="gloss-under">{x.gloss || x.meaning}</span>
            </span>))}</div>
          {r.notes.map((n) => <p key={n} className="muted small">{n.replace(/^./, (c) => c.toUpperCase())}.</p>)}
          <div className="wk-actions"><button onClick={copy} title="A gloss block to paste into any note" data-testid="tr-copy">{copied ? "Copied" : "Copy for a note"}</button>
            {name === undefined ? <button onClick={() => setName("")} data-testid="tr-new">New text…</button> : <><input autoFocus placeholder="Its title" aria-label="Title of the text" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") text2(); if (e.key === "Escape") setName(undefined); }} /><button className="primary" disabled={!name.trim()} onClick={text2}>Make</button></>}</div>
        </>}
      </div>
    </div>
  );
}

const SHOWN = [...Array.from({ length: 21 }, (_, i) => i + 1), 30, 40, 50, 60, 70, 80, 90, 99, 100, 144, 200, 365, 1000, 1040];
export function Numbers({ p }: { p: TabProps }) {
  const { vault, version, path, title, sounds } = p, saved = sounds.numbers ?? [], key = saved.join("\n"), [text, setText] = useState(key), [n, setN] = useState(""), own = isOwn(p, "numbers");
  useEffect(() => setText(key), [key]);
  const lines = useMemo(() => text.replace(/\s+$/, "").split("\n").filter((l, i, a) => l.trim() || a.length > 1), [text]), read = readNumberRules(lines), words = useMemo(() => numberWords(vault, path), [vault, version, path]);
  const save = (l: string[]) => void p.save("Numbers", { numbers: l.length ? l : undefined }), one = Number(n.trim());
  const said = useMemo(() => SHOWN.map((x) => ({ x, r: sayNumber(vault, path, x, null, lines) })), [vault, version, path, lines]), gaps = said.filter((x) => !x.r.text);
  return (
    <>
      <Inherited p={p} part="numbers" what="way of counting" />
      <div className="le-cols">
        <fieldset disabled={!own}>
          <h4>How numbers are put together</h4>
          <textarea className="le-rules" rows={Math.max(6, lines.length + 1)} spellCheck={false} aria-label="Lines for numbers" placeholder={"13-19: {n-10}tene\nx10: {x}tig\n+: {big} {small}"} value={text} onChange={(e) => setText(e.target.value)} onBlur={() => { if (text.trimEnd() !== key) save(lines); }} data-testid="num-rules" />
          {read.problems.map((x) => <div key={x.line} className="le-issue">Line {x.line + 1}: {x.message}</div>)}
          {!text.trim() && <div className="le-line"><span className="muted">Start with:</span>{NUMBER_STARTS.map((s) => <button key={s.label} className="chip" onClick={() => save(s.lines)}>{s.label}</button>)}</div>}
          <p className="muted small"><code>x10: {"{x}"}tig</code> makes the tens, <code>13-19: {"{n-10}"}tene</code> the teens, <code>+: {"{big} {small}"}</code> joins what is left, and <code>11: endleof</code> is a number of its own. <code>x20</code> counts by twenties.</p>
          <h4>Words in the lexicon</h4>
          {words.size ? <p>{[...words].sort((a, b) => a[0] - b[0]).map(([k, w]) => `${k} ${w}`).join(", ")}</p> : <p className="muted">None yet. Words that mean “one”, “two” and so on are found by their meaning.</p>}
        </fieldset>
        <div>
          <h4>Say a number</h4>
          <div className="le-line"><input inputMode="numeric" placeholder="1040" aria-label="A number" value={n} onChange={(e) => setN(e.target.value)} style={{ width: 100 }} data-testid="num-say" />{n.trim() && <span data-testid="num-said">{(() => { const s = sayNumber(vault, path, one, null, lines); return s.text ? <><b>{s.text}</b> <span className="muted">{englishNumber(one)}</span></> : <span className="le-issue">{s.missing}</span>; })()}</span>}</div>
          <h4>Counting in {title}</h4>
          <div className="num-list" data-testid="num-list">{said.filter((x) => x.r.text).map(({ x, r }) => <div key={x}><span className="muted">{x}</span> {r.text}</div>)}</div>
          {gaps.length > 0 && <p className="muted small">Not yet: {gaps.map((x) => x.x).join(", ")}</p>}
        </div>
      </div>
    </>
  );
}
