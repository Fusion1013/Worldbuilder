/** Older words worked out from the languages that came of this one (LANGUAGES.md §10.7). It suggests; nothing is written until asked. */
import { useMemo, useState } from "react";
import { cognateSets, daughtersOf, LIKELY, newId, oldWordMutations, reconstruct } from "@worldbuilder/core";
import type { TabProps } from "./LanguageEditor.tsx";

export function Reconstruct({ p }: { p: TabProps }) {
  const { vault, version, path, title } = p, daughters = useMemo(() => daughtersOf(vault, path), [vault, version, path]);
  const [off, setOff] = useState<string[]>([]), [picked, setPicked] = useState<Record<string, boolean>>({}), [chosen, setChosen] = useState<Record<string, string>>({}), [said, setSaid] = useState(""), [all, setAll] = useState(false);
  const langs = daughters.filter((l) => !off.includes(l)), key = langs.join("|");
  const sets = useMemo(() => cognateSets(vault, langs), [vault, version, key]), on = (s: (typeof sets)[number]) => picked[s.key] ?? (s.same || s.alike >= LIKELY), used = sets.filter(on);   // eslint-disable-line react-hooks/exhaustive-deps
  const r = useMemo(() => reconstruct(vault, langs, used, chosen), [sets, picked, chosen]), name = (l: string) => vault.get(l)?.title ?? l, sounds = [...new Set([...r.sounds, ...langs.flatMap((l) => used.flatMap((s) => s.words.get(l)?.sounds ?? []))])].sort();   // eslint-disable-line react-hooks/exhaustive-deps
  const old = new Map(r.words.map((w) => [w.set.key, w.sounds.join("")])), odd = r.correspondences.filter((c) => c.count === 1).length, rows = all ? r.correspondences : r.correspondences.filter((c) => c.count > 1 || c.chosen);
  const add = () => { const m = oldWordMutations(vault, path, r.words, () => newId()); if (typeof m === "string") { setSaid(m); return; } void p.run(`Add ${m.added} older words to ${title}`, m.ms).then((ok) => ok && setSaid(`${m.added} words added to ${title}, and its daughters' words now say they come from them. In a daughter's own Evolution tab, take its words from ${title} and paste its changes.`)); };
  return (
    <div data-testid="le-reconstruct">
      <p>What words of {title} may have been like, going by the languages that came of it. Words that mean the same are laid beside each other, and the sounds that answer to each other show what was there before. <span className="muted">It is a suggestion to work on.</span></p>
      <div className="wk-chips">{daughters.map((l) => <button key={l} className={off.includes(l) ? "" : "on"} aria-pressed={!off.includes(l)} onClick={() => setOff(off.includes(l) ? off.filter((x) => x !== l) : [...off, l])}>{name(l)}</button>)}</div>
      {!sets.length ? <p className="muted" data-testid="rec-none">{langs.length < 2 ? "Choose two languages or more." : "They have no words with the same meaning yet."}</p> : <div className="le-cols">
        <div>
          <h4>Words <span className="muted">{used.length} of {sets.length} taken as one word</span></h4>
          <div className="md-table-wrap rec-words"><table className="md-table" data-testid="rec-words"><thead><tr><th /><th>Meaning</th><th>{title}</th>{langs.map((l) => <th key={l}>{name(l)}</th>)}</tr></thead>
            <tbody>{sets.map((s) => <tr key={s.key} className={on(s) ? "" : "faded"}><td><input type="checkbox" checked={on(s)} aria-label={`${s.meaning} is one word`} onChange={(e) => setPicked({ ...picked, [s.key]: e.target.checked })} /></td><td>{s.meaning}</td><td>{on(s) && <b>*{old.get(s.key)}</b>}</td>{langs.map((l) => <td key={l}>{s.words.get(l)?.form ?? <span className="muted">–</span>}</td>)}</tr>)}</tbody></table></div>
          <div className="le-line"><button className="primary" disabled={!used.length} onClick={add} data-testid="rec-add">Add these to {title}</button></div>
          {said && <p role="status" data-testid="rec-said">{said}</p>}
        </div>
        <div>
          <h4>What answers to what</h4>
          <table className="le-history" data-testid="rec-sounds"><thead><tr><th>{title}</th>{langs.map((l) => <th key={l}>{name(l)}</th>)}<th /></tr></thead><tbody>{rows.map((c) => <tr key={c.key}><td><select value={c.proto} aria-label={`The older sound of ${c.key}`} className={c.chosen ? "on" : ""} onChange={(e) => setChosen({ ...chosen, [c.key]: e.target.value })}>{["", ...sounds].map((s) => <option key={s} value={s}>{s || "nothing"}</option>)}</select></td>{langs.map((l) => <td key={l}>{c.by.has(l) ? c.by.get(l) || "–" : ""}</td>)}<td className="muted" title={c.examples.join(", ")}>{c.count}× {c.examples.slice(0, 2).join(", ")}</td></tr>)}</tbody></table>
          {odd > 0 && <button className="linkish" onClick={() => setAll(!all)}>{all ? "Hide those seen once" : `Show ${odd} seen once`}</button>}
          {Object.keys(chosen).length > 0 && <> <button className="linkish" onClick={() => setChosen({})}>Forget my choices</button></>}
          {[...r.rules].map(([l, x]) => <div key={l} data-testid="rec-rules"><h4>From {title} to {name(l)} <span className={x.right === x.total ? "muted" : "le-issue"}>{x.right} of {x.total} words come out right</span></h4>
            {x.lines.length ? <><pre className="md-code"><code>{x.lines.join("\n")}</code></pre><button onClick={() => void navigator.clipboard.writeText(x.lines.join("\n")).then(() => setSaid(`The changes to ${name(l)} are copied.`), () => setSaid("They couldn't be copied."))}>Copy these changes</button></> : <p className="muted">No regular change.</p>}
            {x.wrong.length > 0 && <details><summary className="muted">What they get wrong</summary><ul className="le-plain">{x.wrong.slice(0, 20).map((w) => <li key={w.meaning}>{w.meaning}: *{w.old} gives {w.got || "nothing"}, not {w.want}</li>)}</ul></details>}</div>)}
        </div>
      </div>}
    </div>
  );
}
