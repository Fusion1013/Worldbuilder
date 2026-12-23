/** Sounds: the IPA charts, sound classes, how syllables are built, what never occurs, and stress (LANGUAGES.md §6). */
import { useMemo, useState } from "react";
import {
  BACKNESS, cleanIpa, compileSounds, CONSONANTS, DEFAULT_WEIGHT, describeSound, HEIGHTS, isVowel, mainSpelling, MANNERS, PLACES, pronounce, sampleWords, soundInfo, spell, STRESS_RULES, VOWEL_CHART, weightOf,
  type Phonology,
} from "@worldbuilder/core";
import { SoundKeys, TextField, Weight } from "../fields.tsx";
import { EMPTY, Inherited, isOwn, type TabProps } from "../LanguageEditor.tsx";

const STRESS = { none: "None", first: "First syllable", last: "Last syllable", penultimate: "Last but one", weight: "Near the end, on a heavy syllable" };
const words = (t: string) => t.split(/[\s,]+/).filter(Boolean);

export function SoundsTab(p: TabProps) {
  const ph = p.sounds.phonology ?? EMPTY, own = isOwn(p, "phonology"), c = compileSounds(ph);
  const [sel, setSel] = useState<string | null>(null), [typed, setTyped] = useState(""), [seed, setSeed] = useState(1), [cls, setCls] = useState("");
  const save = (label: string, change: Partial<Phonology>) => void p.save(label, { phonology: { ...ph, ...change } });
  const has = new Set(ph.inventory.map((x) => x.symbol)), at = (w: string) => c.issues.filter((i) => i.where === w);
  const add = (symbol: string) => { save(`Add ${symbol}`, { inventory: [...ph.inventory, { symbol }] }); setSel(symbol); };
  const press = (symbol: string) => { if (has.has(symbol)) setSel(sel === symbol ? null : symbol); else if (own) add(symbol); };
  const key = (symbol: string) => <button key={symbol} className={"ipa" + (has.has(symbol) ? " in" : "") + (sel === symbol ? " sel" : "")} aria-pressed={has.has(symbol)} title={`${symbol}: ${describeSound(symbol)}`} disabled={!own && !has.has(symbol)} onClick={() => press(symbol)}>{symbol}</button>;
  const charted = new Set([...CONSONANTS, ...VOWEL_CHART].map((x) => x.symbol)), others = ph.inventory.filter((x) => !charted.has(x.symbol));
  const it = ph.inventory.find((x) => x.symbol === sel), o = mainSpelling(ph, p.sounds.orthographies);
  const sample = useMemo(() => sampleWords(ph, 14, seed), [ph, seed]);
  const uses = it ? [...Object.keys(ph.classes).filter((k) => c.classes.get(k)?.(it.symbol)).map((k) => `class ${k}`), ...c.templates.filter((t) => t.items.some((i) => i.test(it.symbol))).map((t) => t.pattern)] : [];
  const Issues = ({ of }: { of: string }) => <>{at(of).map((i, k) => <div key={k} className="le-issue">{i.message}</div>)}</>;
  const syll = (xs: Phonology["syllables"], label: string) => save(label, { syllables: xs });

  return (
    <div className="le-sounds">
      <Inherited p={p} part="phonology" what="sounds" />
      <fieldset disabled={!own}>
      <section>
        <h4>Consonants <span className="muted">click to add; click one it has to see more</span></h4>
        <div className="wk-grid-box"><table className="ipa-chart" data-testid="ipa-consonants">
          <thead><tr><td />{PLACES.map((x) => <th key={x} scope="col">{x}</th>)}</tr></thead>
          <tbody>{MANNERS.map((m) => <tr key={m}><th scope="row">{m}</th>{PLACES.map((pl) => <td key={pl}>{CONSONANTS.filter((x) => x.manner === m && x.place === pl).map((x) => key(x.symbol))}</td>)}</tr>)}</tbody>
        </table></div>
      </section>
      <div className="le-cols">
        <section>
          <h4>Vowels</h4>
          <table className="ipa-chart vowels" data-testid="ipa-vowels">
            <thead><tr><td />{BACKNESS.map((x) => <th key={x} scope="col">{x}</th>)}</tr></thead>
            <tbody>{HEIGHTS.map((h) => <tr key={h}><th scope="row">{h}</th>{BACKNESS.map((b) => <td key={b}>{VOWEL_CHART.filter((x) => x.height === h && x.back === b).map((x) => key(x.symbol))}</td>)}</tr>)}</tbody>
          </table>
        </section>
        <section>
          <h4>Long, gliding and other sounds</h4>
          <div className="le-line">{others.map((x) => key(x.symbol))}{!others.length && <span className="muted">none</span>}</div>
          <form className="le-line" onSubmit={(e) => { e.preventDefault(); const s = cleanIpa(typed.trim()); if (s && !has.has(s) && !/[\s#[\](){}/_>A-Z]/.test(s)) { add(s); setTyped(""); } }}>
            <input value={typed} placeholder="aː, ai, kʰ, tɬ" aria-label="Another sound" onChange={(e) => setTyped(e.target.value)} data-testid="le-add-sound" /><button disabled={!typed.trim() || has.has(cleanIpa(typed.trim()))}>Add</button>
          </form>
          <div className="muted small">After a letter, : makes it long. Two vowels make one that glides.</div>
          <SoundKeys symbols={["ː", "ʰ", "ʷ", "ʲ", "ʼ", "\u0303"]} />
          {it && <div className="wk-card" data-testid="le-sound">
            <h4><span className="ipa in">{it.symbol}</span> {describeSound(it.symbol)}</h4>
            <div className="muted small">{[...soundInfo(it.symbol).features].join(", ")}</div>
            <label className="le-line">How common <Weight value={weightOf(it)} label={`How common ${it.symbol} is`} onSave={(v) => save(`How common ${it.symbol} is`, { inventory: ph.inventory.map((x) => (x === it ? { ...x, weight: v === DEFAULT_WEIGHT ? undefined : v } : x)) })} /></label>
            <div className="muted small">{uses.length ? `In ${uses.join(", ")}` : "Not in any class or syllable"}</div>
            <button onClick={() => { save(`Remove ${it.symbol}`, { inventory: ph.inventory.filter((x) => x !== it) }); setSel(null); }} data-testid="le-remove-sound">Remove</button>
          </div>}
        </section>
      </div>
      <Issues of="inventory" />
      <section>
        <h4>Classes <span className="muted">C is every consonant, V every vowel</span></h4>
        {Object.entries(ph.classes).map(([k, v]) => <div key={k} className="le-line"><b className="le-class">{k}</b><TextField className="grow" label={`Class ${k}`} value={v} onSave={(t) => save(`Class ${k}`, { classes: { ...ph.classes, [k]: t } })} /><button className="icon" title={`Remove class ${k}`} aria-label={`Remove class ${k}`} onClick={() => save(`Remove class ${k}`, { classes: Object.fromEntries(Object.entries(ph.classes).filter(([x]) => x !== k)) })}>×</button></div>)}
        <form className="le-line" onSubmit={(e) => { e.preventDefault(); const m = /^\s*([A-Z])\s*=?\s*(.+)$/.exec(cls); if (m) { save(`Class ${m[1]}`, { classes: { ...ph.classes, [m[1]]: m[2].trim() } }); setCls(""); } }}>
          <input className="grow" value={cls} placeholder="S = p t k    or    Z = [+voice -sonorant]" aria-label="New class" onChange={(e) => setCls(e.target.value)} data-testid="le-add-class" /><button disabled={!/^\s*[A-Z]\s*=?\s*\S/.test(cls)}>Add</button>
        </form>
        <Issues of="classes" />
      </section>
      <section>
        <h4>Syllables <span className="muted">(R) may be left out; (R:30) is there 30% of the time</span></h4>
        {ph.syllables.map((t, i) => <div key={i} className="le-line"><TextField className="grow" label={`Syllable ${i + 1}`} value={t.pattern} onSave={(v) => syll(v.trim() ? ph.syllables.map((x, k) => (k === i ? { ...x, pattern: v.trim() } : x)) : ph.syllables.filter((_, k) => k !== i), "Change a syllable")} /><Weight value={weightOf(t)} label="How common" onSave={(v) => syll(ph.syllables.map((x, k) => (k === i ? { ...x, weight: v } : x)), "How common a syllable is")} /><button className="icon" title="Remove" aria-label={`Remove syllable ${t.pattern}`} onClick={() => syll(ph.syllables.filter((_, k) => k !== i), "Remove a syllable")}>×</button></div>)}
        <button onClick={() => syll([...ph.syllables, { pattern: "CV" }], "Add a syllable")} data-testid="le-add-syllable">Add a syllable</button>
        <Issues of="syllables" />
      </section>
      <div className="le-cols">
        <section>
          <h4>Syllables in a word</h4>
          {[1, 2, 3, 4, 5, 6].map((k) => <label key={k} className="le-line"><span className="le-num">{k}</span><Weight value={ph.words[k] ?? (Object.keys(ph.words).length ? 0 : c.words.find((w) => w[0] === k)?.[1] ?? 0)} label={`Words of ${k}`} onSave={(v) => save("Length of words", { words: Object.fromEntries(Object.entries<number>({ ...(Object.keys(ph.words).length ? ph.words : Object.fromEntries(c.words)), [k]: v }).filter(([, w]) => w > 0)) })} /></label>)}
          <label className="le-line">Stress <select value={ph.stress} onChange={(e) => save("Stress", { stress: e.target.value as Phonology["stress"] })}>{STRESS_RULES.map((x) => <option key={x} value={x}>{STRESS[x]}</option>)}</select></label>
        </section>
        <section>
          <h4>Never <span className="muted">tl, ŋ# at an end, #ŋ at a start</span></h4>
          <TextField area={3} label="What never occurs" value={ph.never.join("  ")} onSave={(v) => save("What never occurs", { never: v.match(/(?:\[[^\]]*\]|[^\s,[])+/g) ?? [] })} data-testid="le-never" />
          <Issues of="never" />
          <h4>Only these clusters <span className="muted">empty: any the syllables give</span></h4>
          <label className="le-line">Start <TextField className="grow" label="Clusters at the start" placeholder="st kr bl" value={ph.onsets.join(" ")} onSave={(v) => save("Clusters at the start", { onsets: words(v) })} /></label>
          <label className="le-line">End <TextField className="grow" label="Clusters at the end" placeholder="rn sk" value={ph.codas.join(" ")} onSave={(v) => save("Clusters at the end", { codas: words(v) })} /></label>
          <Issues of="clusters" />
        </section>
      </div>
      </fieldset>
      <section>
        <h4>Words it makes <button className="linkish" onClick={() => setSeed(seed + 1)}>more</button></h4>
        {sample.length ? <div className="le-words" data-testid="le-words">{sample.map((w, i) => <span key={i}><b>{spell(ph, o, w)}</b> <span className="muted">{pronounce(ph, w)}</span></span>)}</div>
          : <p className="muted">{!ph.inventory.length ? "Add some sounds, or start from a ready-made one in Overview." : !ph.syllables.length ? "Add a syllable, such as (C)V(C)." : "Nothing: a syllable has something wrong with it, or everything it gives is ruled out."}{ph.inventory.length > 0 && !ph.inventory.some((x) => isVowel(x.symbol)) ? " It needs a vowel." : ""}</p>}
      </section>
    </div>
  );
}
