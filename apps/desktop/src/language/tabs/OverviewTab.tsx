/** Overview: pick a sound to start from, nudge it, and hear what comes out. All a casual user needs. */
import { useMemo, useState } from "react";
import {
  compileSounds, compileSpelling, describeGrammar, describeSounds, languagePresets, mainSpelling, makeNames, speakerCounts, namingLanguages, nudge, NUDGES, presetMutations, sampleWords, spell, stylesOf, takenNames, canMake,
  type LanguageData, type Nudge,
} from "@worldbuilder/core";
import { TextField } from "../fields.tsx";
import { Inherited, isOwn, type TabProps } from "../LanguageEditor.tsx";

export function OverviewTab(p: TabProps) {
  const { vault, version, sounds, path, title } = p, n = vault.get(path)!, ph = sounds.phonology;
  const [from, setFrom] = useState(""), [seed, setSeed] = useState(1), [keep, setKeep] = useState<string | null>(null);
  const presets = useMemo(() => languagePresets(vault), [vault, version]);   // eslint-disable-line react-hooks/exhaustive-deps
  const others = useMemo(() => namingLanguages(vault).filter((x) => x.lang !== path && x.sounds.from.phonology === x.lang), [vault, version, path]);   // eslint-disable-line react-hooks/exhaustive-deps
  const sample = useMemo(() => (ph ? sampleWords(ph) : []), [ph]), o = ph && mainSpelling(ph, sounds.orthographies);
  const chosen: { data: LanguageData; name: string } | undefined = from.startsWith("lang:") ? (() => { const x = others.find((y) => "lang:" + y.lang === from); return x && { name: vault.get(x.lang)!.title, data: { phonology: x.sounds.phonology, orthographies: x.sounds.orthographies, ...(x.sounds.names && { names: x.sounds.names }) } }; })() : presets.find((x) => x.id === from);
  const taste = (d: LanguageData, k: number) => { const s = { phonology: d.phonology, orthographies: d.orthographies ?? [], names: d.names }, st = stylesOf(s).find((x) => canMake(s, x)); return st ? makeNames(s, st, { count: k, seed: 12 }).map((x) => x.name).join(", ") : ""; };
  const issues = ph ? compileSounds(ph).issues.map((i) => ({ tab: "sounds" as const, text: i.message })).concat(sounds.orthographies.flatMap((x) => compileSpelling(ph, x).errors.map((e) => ({ tab: "writing" as never, text: `${x.label ?? x.id}, line ${e.line + 1}: ${e.message}` })))) : [];
  const about = presets.find((x) => x.id === from)?.description;

  return (
    <div className="le-overview">
      <section>
        <h4>Start from a sound</h4>
        <div className="le-line">
          <select value={from} aria-label="Sound to start from" onChange={(e) => setFrom(e.target.value)} data-testid="le-preset">
            <option value="">{ph ? "Choose another sound…" : "Choose a sound…"}</option>
            {presets.some((x) => x.path) && <optgroup label="This world's">{presets.filter((x) => x.path).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</optgroup>}
            <optgroup label="Built in">{presets.filter((x) => !x.path).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</optgroup>
            {others.length > 0 && <optgroup label="Another language's">{others.map((x) => <option key={x.lang} value={"lang:" + x.lang}>{vault.get(x.lang)!.title}</option>)}</optgroup>}
          </select>
          <button className="primary" disabled={!chosen} onClick={() => void p.save(`Sound of ${chosen!.name}`, chosen!.data).then((ok) => ok && setFrom(""))} data-testid="le-preset-use">{sounds.from.phonology === path ? "Replace its sounds" : "Use"}</button>
        </div>
        {chosen && <p className="muted">{about ? about + ". " : ""}For example: {taste(chosen.data, 8)}{sounds.from.phonology === path ? ". This replaces its sounds, spelling and name styles; Undo brings them back." : ""}</p>}
        {!ph && !chosen && <p className="muted">{title} has no sounds yet, so it can't make names. You can also teach it from example names, under <button className="linkish" onClick={() => p.onTab("names")}>Names</button>.</p>}
      </section>
      <Inherited p={p} part="phonology" what="sounds" />
      {ph && o && <>
        <section>
          <h4>What it sounds like</h4>
          <ul className="le-plain" data-testid="le-describe">{describeSounds(ph, sample).map((x) => <li key={x}>{x}</li>)}</ul>
          <div className="wk-actions">{(Object.keys(NUDGES) as Nudge[]).map((k) => { const next = isOwn(p, "phonology") ? nudge(ph, k) : null; return <button key={k} disabled={!next} onClick={() => void p.save(NUDGES[k], { phonology: next! })} data-testid={`le-nudge-${k}`}>{NUDGES[k]}</button>; })}</div>
        </section>
        <section>
          <h4>Samples <button className="linkish" onClick={() => setSeed(seed + 1)} data-testid="le-samples-again">more</button></h4>
          <dl className="le-samples" data-testid="le-samples">
            <dt>Words</dt><dd>{sampleWords(ph, 12, seed + 100).map((w) => spell(ph, o, w)).join(", ") || "none: see below"}</dd>
            {stylesOf(sounds).filter((s) => canMake(sounds, s)).map((s) => <div key={s.id}><dt>{s.label}</dt><dd>{makeNames(sounds, s, { count: 10, seed, taken: takenNames(vault) }).map((x) => x.name).join(", ")}</dd></div>)}
          </dl>
          <button onClick={() => p.onTab("names")}>Make names…</button>
        </section>
        {issues.length > 0 && <section><h4>To look at</h4><ul className="le-plain">{issues.slice(0, 12).map((i, k) => <li key={k}><button className="linkish" onClick={() => p.onTab(i.tab)}>{i.text}</button></li>)}</ul></section>}
        <section className="le-line">
          {keep === null
            ? <button onClick={() => setKeep(title)}>Save this sound as a preset…</button>
            : <><input autoFocus value={keep} aria-label="Name of the preset" onChange={(e) => setKeep(e.target.value)} /><button className="primary" disabled={!keep.trim()} onClick={() => void p.run(`Save the preset ${keep.trim()}`, presetMutations(vault, keep, { phonology: ph, orthographies: sounds.orthographies, ...(sounds.names && { names: sounds.names }) }, `The sound of ${title}`)).then((ok) => ok && setKeep(null))}>{presets.some((x) => x.path && x.name.toLowerCase() === keep.trim().toLowerCase()) ? "Replace" : "Save"}</button><button onClick={() => setKeep(null)}>Cancel</button></>}
        </section>
      </>}
      {describeGrammar(sounds.grammar).length > 0 && <section><h4>How its sentences go <button className="linkish" onClick={() => p.onTab("grammar")}>Grammar</button></h4><ul className="le-plain" data-testid="le-describe-grammar">{describeGrammar(sounds.grammar).map((x) => <li key={x}>{x}</li>)}</ul></section>}
      <Speakers p={p} />
      <section>
        <h4>Its own name</h4>
        <TextField label="What its speakers call it" placeholder="what its speakers call it" value={typeof n.data["native-name"] === "string" ? n.data["native-name"] : ""} onSave={(v) => void p.run(`Set native-name of ${title}`, [v.trim() ? { kind: "setProperty", path, key: "native-name", value: v.trim() } : { kind: "deleteProperty", path, key: "native-name" }])} />
      </section>
    </div>
  );
}

/** How many speak it, counted from the populations of the places where it is spoken. */
function Speakers({ p }: { p: TabProps }) {
  const { vault, version, path, title } = p, n = vault.get(path)!, t = p.cursor === null ? null : Math.floor(p.cursor);
  const c = useMemo(() => speakerCounts(vault, t).by.get(path), [vault, version, path, t]);   // eslint-disable-line react-hooks/exhaustive-deps
  if (!c || c.towns + c.country < 1) return null;
  const said = vault.time.valueAt(n, "speakers", t), show = (x: number) => Math.round(x).toLocaleString("en"), all = Number((c.towns + c.country).toPrecision(2)), dated = Object.keys(n.data).some((k) => k.startsWith("speakers@"));
  return (
    <section data-testid="le-speakers">
      <h4>Speakers</h4>
      <p>About {show(all)}, counted from this world's populations: {show(c.towns)} in towns{c.country >= 1 && ` and ${show(c.country)} in the country`}. Most are in {c.places.slice(0, 3).map((x) => vault.get(x.note)?.title).join(", ")}.</p>
      {typeof said === "number" && said !== all && <p className="muted">Its note says {show(said)}. The count leaves out places without a population.</p>}
      {!dated && said !== all && <button onClick={() => void p.run(`Set speakers of ${title}`, [{ kind: "setProperty", path, key: "speakers", value: all }])} data-testid="le-speakers-use">Write {show(all)} in its note</button>}
    </section>
  );
}
