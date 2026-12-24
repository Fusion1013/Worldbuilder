/** Evolution: the sound changes that make this language's words out of its ancestor's (LANGUAGES.md §10). */
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import {
  adoptable, changeSounds, daughtersOf, evolutionReport, languageFile, lexicon, ownWords, parentsOf, previewChanges, ruleOrder, stageOf, startEvolving, storeWords,
  type Entry, type Evolution, type RuleReport,
} from "@worldbuilder/core";
import { ChangesForm, useAsText } from "../LineForms.tsx";
import { SoundKeys, TextField } from "../fields.tsx";
import { Reconstruct } from "../Reconstruct.tsx";
import { History, when } from "../History.tsx";
import type { TabProps } from "../LanguageEditor.tsx";

const lines = (t: string) => { const l = t.replace(/\s+$/, "").split("\n").map((x) => x.trimEnd()); return l.length === 1 && !l[0] ? [] : l; };
const MORE = 60;

export function EvolutionTab(p: TabProps) {
  const { vault, version, path } = p, daughters = useMemo(() => daughtersOf(vault, path).length, [vault, version, path]), up = parentsOf(vault, vault.get(path)!)[0], [older, setOlder] = useState(!up);
  if (daughters < 2) return <Changes {...p} />;
  return (
    <>
      <div className="le-line"><div className="seg" role="group" aria-label="Which way"><button className={older ? "" : "on"} onClick={() => setOlder(false)}>Its sound changes</button><button className={older ? "on" : ""} onClick={() => setOlder(true)} data-testid="evo-older">Work out older words</button></div></div>
      {older ? <Reconstruct p={p} /> : <Changes {...p} />}
    </>
  );
}
function Changes(p: TabProps) {
  const { vault, version, path, title } = p, s = stageOf(vault, path), up = parentsOf(vault, vault.get(path)!)[0], upTitle = up && vault.get(up)?.title;
  const ev: Evolution = languageFile(vault, path).data.evolution ?? { changes: [] }, saved = ev.changes.join("\n");
  const [text, setText] = useState(saved), [pick, setPick] = useState<{ rule?: number; word?: string }>({});
  const [asText, asTextButtons] = useAsText();
  useEffect(() => setText(saved), [saved]);
  const typing = useDeferredValue(text), draft = typing !== saved;
  const report = useMemo(() => evolutionReport(vault, path), [vault, version, path]);
  const preview = useMemo(() => (draft ? previewChanges(vault, path, lines(typing)) : null), [vault, version, path, typing, draft]);
  const at = pick.rule === undefined ? -1 : report.rules.findIndex((r) => r.rule.line === pick.rule), rule: RuleReport | undefined = report.rules[at];
  const order = useMemo(() => (at >= 0 ? ruleOrder(vault, path, at) : null), [vault, version, path, at]);

  if (!up || !s) return <p className="muted">Say in {title}'s note which language it descends from (<code>descends-from</code>) or is a dialect of. Then its words can come from there, through sound changes.</p>;
  if (!s.evolves) {
    const n = lexicon(vault, up).length, had = adoptable(vault, path);
    return (
      <div className="le-evo-start" data-testid="evo-start">
        <h4>Words from {upTitle}</h4>
        <p>{s.dialect ? `${title} has the words of ${upTitle} as they are. With sound changes of its own, they come out in its own way of speaking.` : `${title} can take its words from ${upTitle}, put through sound changes you write here. A word put right in ${upTitle} is then right in ${title} too.`}</p>
        <p className="muted">{n ? `${upTitle} has ${n.toLocaleString("en-US")} word${n === 1 ? "" : "s"}.` : `${upTitle} has no words yet; those it gets will come here.`}{had.length > 0 && ` ${had.length} of ${title}'s own already say${had.length === 1 ? "s" : ""} they come from there (${had.slice(0, 4).map((x) => x.entry.form).join(", ")}${had.length > 4 ? "…" : ""}): they keep the form they have, until you let the changes make it.`}</p>
        <button className="primary" onClick={() => { const ms = startEvolving(vault, path); if (typeof ms !== "string") void p.run(`${title} takes its words from ${upTitle}`, ms); }} data-testid="evo-begin">{s.dialect ? "Give it sound changes" : `Take its words from ${upTitle}`}</button>
      </div>
    );
  }

  const put = (label: string, change: Partial<Evolution>) => { const next = { ...ev, ...change }; if (!next.loans?.length) delete next.loans; if (!next.tests?.length) delete next.tests; return p.save(label, { evolution: next }); };
  const save = () => { if (text !== saved) void put("Sound changes", { changes: lines(text) }); };
  const errors = preview?.errors ?? s.changes.errors, seen = report.typed.filter((t) => t.same && !t.locked), away = report.typed.filter((t) => !t.same && !t.locked);
  const follow = (label: string, es: Entry[]) => void p.save(label, { lexicon: storeWords(vault, path, es) });
  const loose = (t: (typeof report.typed)[number]): Entry => { const { ipa: _i, locked: _l, ...e } = t.word.entry; return { ...e, form: t.word.base!.form }; };
  const move = (dir: -1 | 1) => { const l = [...ev.changes], i = rule!.rule.line, rows = report.rules.map((r) => r.rule.line).sort((a, b) => a - b), j = rows[rows.indexOf(i) + dir]; if (j === undefined) return; [l[i], l[j]] = [l[j], l[i]]; void put("Move a sound change", { changes: l }).then((ok) => ok && setPick({ rule: j })); };
  const cs = changeSounds(s.up ? stageOf(vault, s.up)?.sounds.phonology : undefined, s.sounds.phonology);
  const addSounds = () => { const ph = p.sounds.phonology ?? { inventory: [], classes: {}, syllables: [], words: {}, never: [], onsets: [], codas: [], stress: "none" as const }, top = Math.max(...report.strange.map((x) => x.count)); void p.save("Sounds its words have", { phonology: { ...ph, inventory: [...ph.inventory, ...report.strange.map((x) => ({ symbol: x.symbol, weight: Math.max(1, Math.round((x.count / top) * 8)) }))] } }); };
  const n = lexicon(vault, path), came = n.filter((w) => w.computed || w.base).length, own = ownWords(vault, path);

  return (
    <div className="le-evo" data-testid="le-evolution">
      <div className="le-cols">
        <div>
          <h4>Sound changes <span className="muted">from {upTitle}, in the order they happened</span></h4>
          <div className="le-line">{asTextButtons}</div>
          {asText ? <textarea className="le-rules" rows={Math.max(9, Math.min(24, text.split("\n").length + 2))} spellCheck={false} aria-label="Sound changes" placeholder={"[0720] k > tʃ / _[i e]\n[0750–0800] {p t k} > {b d g} / V_V\ne > 0 / _#"} value={text} onChange={(e) => setText(e.target.value)} onBlur={save} onKeyDown={(e) => { if (e.key === "Escape") setText(saved); if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) save(); }} data-testid="evo-rules" />
            : <ChangesForm lines={ev.changes} onDraft={(l) => setText(l.join("\n"))} onSave={(l) => { if (l.join("\n") !== saved) void put("Sound changes", { changes: l }); }} />}
          {errors.map((e, i) => <div key={i} className="le-issue">Line {e.line + 1}: {e.message}</div>)}
          <SoundKeys symbols={cs.known.filter((x) => !/^[a-z]$/.test(x))} extra={["∅", "ː", "ə", "ʃ", "θ", "ŋ"].filter((x) => !cs.known.includes(x))} />
          {asText && <details><summary>How to write them</summary><div className="muted small le-help">
            <p><code>k {">"} tʃ / _[i e]</code> k becomes tʃ before i or e. The <code>_</code> stands where the sound is, <code>#</code> is the edge of the word, <code>$</code> of a syllable.</p>
            <p><code>V</code> is any vowel, <code>C</code> any consonant, and other capitals are the classes in Sounds. <code>{"{p t k} > {b d g}"}</code> changes each to the one in its place; <code>[+stop -voice] {">"} [+fricative]</code> goes by what sounds are like.</p>
            <p><code>e {">"} 0</code> loses a sound, <code>0 {">"} e / s_t</code> puts one in, <code>VC {">"} CV</code> swaps them. <code>(C)</code> may be there or not; <code>a {">"} e; e {">"} i</code> happen at once.</p>
            <p><code>[0720]</code> or <code>[0700–0750]</code> in front says when. Changes without a date are spread over the time around them. <code>! hlaf, tag:formal</code> at the end leaves words alone, and <code>! _a</code> places. What follows <code>//</code> is a note.</p>
          </div></details>}
          <h4>Test words <span className="muted">to see when a change breaks one</span></h4>
          <TextField area={Math.max(2, Math.min(8, (ev.tests?.length ?? 0) + 1))} className="le-rules" label="Test words" placeholder="hlaif > hlaf" value={(ev.tests ?? []).join("\n")} onSave={(v) => void put("Test words", { tests: lines(v) })} data-testid="evo-tests" />
          {report.tests.length > 0 && <ul className="le-plain" data-testid="evo-test-list">{report.tests.map((t) => <li key={t.line} className={t.ok ? "" : "le-issue"}>{t.problem ? `${t.word}: ${t.problem}` : t.ok ? <>✓ {t.word} gives <b>{t.got}</b></> : <>{t.word} gives <b>{t.got}</b>, not {t.want}</>}</li>)}</ul>}
          <h4>Borrowed words <span className="muted">how foreign sounds are fitted in, first of all</span></h4>
          <TextField area={Math.max(2, Math.min(8, (ev.loans?.length ?? 0) + 1))} className="le-rules" label="Changes to borrowed words" placeholder="ʎ > l" value={(ev.loans ?? []).join("\n")} onSave={(v) => void put("Fitting in borrowed words", { loans: lines(v) })} data-testid="evo-loans" />
          {s.loans.errors.map((e, i) => <div key={i} className="le-issue">Line {e.line + 1}: {e.message}</div>)}
          <div className="muted small">A sound {title} doesn't have becomes the nearest it has. This works on words set to follow their origin, in the Lexicon.</div>
        </div>
        <div>
          {preview ? <>
            <h4 data-testid="evo-preview">{preview.changed.length ? `Would change ${preview.changed.length} of ${preview.total} words` : "No word would change"} <span className="muted">not saved yet</span></h4>
            <table className="le-history"><tbody>{preview.changed.slice(0, MORE).map((c) => <tr key={c.id}><td>{c.before}</td><td>→ <b>{c.after}</b></td><td className="muted">{c.gloss}{c.typed ? " (typed here, so it stays)" : ""}</td></tr>)}</tbody></table>
            {preview.changed.length > MORE && <p className="muted">and {preview.changed.length - MORE} more</p>}
          </> : <>
            {report.rules.length > 0 && <><h4>What each does</h4><ul className="le-steps" data-testid="evo-steps">{report.rules.map((r) => <li key={r.rule.line}><button className={rule === r ? "on" : ""} onClick={() => setPick(rule === r ? {} : { rule: r.rule.line })}><span className="muted">{when(vault, r.at, r.guessed)}</span><code>{r.rule.text.replace(/^\[\s*[^\]]*\d[^\]]*\]\s*/, "").replace(/\s+\/\/.*$/, "")}</code><span className={r.words.length ? "muted" : "le-issue"}>{r.words.length || (came ? "does nothing" : "")}</span></button></li>)}</ul></>}
            {rule && <div className="le-step" data-testid="evo-step">
              <div className="le-line"><b>{rule.words.length} word{rule.words.length === 1 ? "" : "s"}</b><span className="spacer" />{rule.rule.at === undefined && <><button disabled={at === 0} onClick={() => move(-1)}>Earlier</button><button disabled={at === report.rules.length - 1} onClick={() => move(1)}>Later</button></>}</div>
              {rule.late && <div className="le-issue">It is written after a later change; its date decides.</div>}
              {rule.rule.note && <p>{rule.rule.note}</p>}
              {order?.feeds.map((x) => <div key={"f" + x.rule.line} className="muted small"><code>{x.rule.text}</code> makes way for it in {x.words}</div>)}
              {order?.bleeds.map((x) => <div key={"b" + x.rule.line} className="muted small"><code>{x.rule.text}</code> takes {x.words} from it</div>)}
              <table className="le-history"><tbody>{rule.words.slice(0, MORE).map((w) => <tr key={w.id}><td>{w.before}</td><td>→ <button className="linkish" onClick={() => setPick({ ...pick, word: w.id })}><b>{w.after}</b></button></td><td className="muted">{w.gloss}</td></tr>)}</tbody></table>
              {rule.words.length > MORE && <p className="muted">and {rule.words.length - MORE} more</p>}
            </div>}
            <h4>A word on its way</h4>
            <select value={pick.word ?? ""} aria-label="Follow a word" onChange={(e) => setPick({ ...pick, word: e.target.value || undefined })} data-testid="evo-word"><option value="">Follow a word…</option>{n.filter((w) => w.base || w.computed).map((w) => <option key={w.entry.id} value={w.entry.id}>{w.entry.form} · {w.entry.senses[0]?.gloss ?? ""}</option>)}</select>
            {pick.word && <><History vault={vault} lang={path} id={pick.word} /><button className="linkish" onClick={() => p.onWord(pick.word)}>Open it in the Lexicon</button></>}
            <h4>To look at</h4>
            {seen.length > 0 && <div className="le-line" data-testid="evo-same"><span>{seen.length === 1 ? <><b>{seen[0].word.entry.form}</b> is typed here, and the changes give the same.</> : <>{seen.length} forms typed here are what the changes give: {seen.slice(0, 6).map((t) => t.word.entry.form).join(", ")}{seen.length > 6 ? "…" : ""}.</>}</span><button onClick={() => follow("Follow the sound changes", seen.map(loose))} data-testid="evo-follow-same">Let the changes make {seen.length === 1 ? "it" : "them"}</button></div>}
            {away.length > 0 && <><p>{away.length} typed here {away.length === 1 ? "is" : "are"} not what the changes give:</p><table className="le-history" data-testid="evo-away"><tbody>{away.slice(0, MORE).map((t) => <tr key={t.word.entry.id}><td><button className="linkish" onClick={() => setPick({ ...pick, word: t.word.entry.id })}><b>{t.word.entry.form}</b></button></td><td>not {t.rules}</td><td><button onClick={() => follow(`${t.word.entry.form} follows the sound changes`, [loose(t)])}>Use {t.rules}</button> <button title="Keep this form, whatever the changes give" onClick={() => follow(`Keep ${t.word.entry.form}`, [{ ...t.word.entry, locked: true }])}>Keep</button></td></tr>)}</tbody></table></>}
            {report.strange.length > 0 && <div className="le-line" data-testid="evo-strange"><span>Its words have {report.strange.slice(0, 12).map((x) => x.symbol).join(", ")}{report.strange.length > 12 ? "…" : ""}, which {report.strange.length === 1 ? "isn't" : "aren't"} among its sounds.</span><button onClick={addSounds} data-testid="evo-add-sounds">Add {report.strange.length === 1 ? "it" : "them"}</button></div>}
            {report.merged.slice(0, 12).map((m) => <p key={m.ipa}>Now sound the same: {m.words.map((w) => `${w.entry.form} "${w.entry.senses[0]?.gloss ?? ""}"`).join(", ")}</p>)}
            {report.lost.length > 0 && <div className="le-line"><span>{report.lost.length} word{report.lost.length === 1 ? "" : "s"} here changed or followed a word that is gone.</span><button onClick={() => { const no = new Set(report.lost.map((e) => e.id)); void p.save("Remove what is left of lost words", { lexicon: own.filter((e) => !no.has(e.id)) }); }}>Remove what is left</button></div>}
            {!seen.length && !away.length && !report.strange.length && !report.merged.length && !report.lost.length && <p className="muted">Nothing. {came.toLocaleString("en-US")} words come from {upTitle}.</p>}
          </>}
        </div>
      </div>
    </div>
  );
}
