/** Names: styles of name, and a list of new ones to pick from (LANGUAGES.md §13.1). */
import { useMemo, useState } from "react";
import { canMake, DEFAULT_STYLES, fitWeights, lengthOf, mainSpelling, makeNames, namesInUse, stylesOf, takenNames, type MadeName, type NameStyle } from "@worldbuilder/core";
import { TextField } from "../fields.tsx";
import { Inherited, isOwn, type TabProps } from "../LanguageEditor.tsx";

const list = (t: string) => t.split(/[,\n]/).map((x) => x.trim()).filter(Boolean);
const KIND = { person: "characters", place: "places", other: "nothing by itself" };

export function NamesTab(p: TabProps) {
  const { vault, sounds } = p, styles = stylesOf(sounds), own = isOwn(p, "names");
  const [which, setWhich] = useState(styles[0].id), [seed, setSeed] = useState(() => Math.floor(Math.random() * 1e6)), [f, setF] = useState({ starts: "", contains: "", ends: "", length: "", count: 20 }), [kept, setKept] = useState<MadeName[]>([]), [said, setSaid] = useState("");
  const st = styles.find((s) => s.id === which) ?? styles[0], from = st.from ?? (sounds.phonology?.inventory.length ? "sounds" : "examples"), learns = from === "examples";
  const taken = takenNames(vault), able = canMake(sounds, st);
  const made = useMemo(() => (able ? makeNames(sounds, st, { ...f, seed, taken: new Set([...taken, ...kept.map((k) => k.name.toLowerCase())]) }) : []), [sounds, st, f, seed, taken, able, kept]);
  const use = useMemo(() => ({ person: namesInUse(vault, p.path, "person", p.cursor), place: namesInUse(vault, p.path, "place", p.cursor) }), [vault, p.version, p.path, p.cursor]);   // eslint-disable-line react-hooks/exhaustive-deps
  const inUse = st.kind === "person" ? use.person : st.kind === "place" ? use.place : [...new Set([...use.person, ...use.place])], fresh = inUse.filter((x) => !st.examples.includes(x));
  const save = (label: string, next: NameStyle[]) => p.save(label, { names: next.length ? next : undefined });
  const put = (label: string, change: Partial<NameStyle>) => void save(label, styles.map((s) => (s === st ? { ...s, ...change } : s)));
  const add = () => { let i = styles.length + 1; while (styles.some((s) => s.id === `names-${i}`)) i++; const id = `names-${i}`; void save("Add a kind of name", [...styles, { ...DEFAULT_STYLES[1], id, label: `Names ${i}`, kind: "other" }]).then((ok) => ok && setWhich(id)); };
  const fit = () => {
    const ph = sounds.phonology!, r = fitWeights(ph, mainSpelling(ph, sounds.orthographies), st.examples);
    setSaid(r.read ? `Learnt from ${r.read} of ${st.examples.length}${r.unread.length ? `; can't be read with its sounds: ${r.unread.slice(0, 6).join(", ")}` : ""}` : "None of these can be read with its sounds and spelling");
    if (r.read) void p.save("Sounds as common as in the examples", { phonology: r.phonology });
  };
  const copy = () => void navigator.clipboard?.writeText([...kept, ...made].map((x) => x.name).join("\n")).then(() => setSaid("Copied"), () => setSaid("Couldn't copy"));
  const row = (m: MadeName, keep: boolean) => (
    <li key={m.name} className={keep ? "on" : ""}>
      <button className="icon" aria-pressed={keep} title={keep ? "Let it go" : "Keep it while making more"} onClick={() => setKept(keep ? kept.filter((x) => x !== m) : [...kept, m])}>{keep ? "★" : "☆"}</button>
      <b>{m.name}</b> <span className="muted">{m.ipa ?? m.meaning}</span>
      <button className="linkish" onClick={() => p.onNew({ name: m.name, type: st.kind === "person" ? "character" : st.kind === "place" ? "city" : "note" })}>New note</button>
    </li>
  );

  return (
    <div className="le-names">
      <Inherited p={p} part="names" what="name styles" />
      <div className="wk-chips">{styles.map((s) => <button key={s.id} className={s === st ? "on" : ""} onClick={() => { setWhich(s.id); setSaid(""); }}>{s.label}</button>)}{own && <button onClick={add} data-testid="le-add-style">+ Another kind</button>}</div>
      <div className="le-cols">
        <section>
          <div className="le-line le-filter">
            <button className="primary" disabled={!able} onClick={() => setSeed(seed + 1)} data-testid="le-make">🎲 Make names</button>
            <label>starts <input value={f.starts} onChange={(e) => setF({ ...f, starts: e.target.value })} data-testid="le-starts" /></label>
            <label>has <input value={f.contains} onChange={(e) => setF({ ...f, contains: e.target.value })} /></label>
            <label>ends <input value={f.ends} onChange={(e) => setF({ ...f, ends: e.target.value })} /></label>
            <label title="Syllables, without the parts: 2 or 1-3">syllables <input className={f.length && !lengthOf(f.length) ? "bad" : ""} placeholder="1-3" value={f.length} onChange={(e) => setF({ ...f, length: e.target.value })} /></label>
            <select value={f.count} aria-label="How many" onChange={(e) => setF({ ...f, count: Number(e.target.value) })}>{[10, 20, 50].map((x) => <option key={x} value={x}>{x}</option>)}</select>
            <button onClick={copy} disabled={!made.length && !kept.length}>Copy the list</button>
          </div>
          {said && <div className="muted" role="status">{said}</div>}
          <ul className="le-made" data-testid="le-made">{kept.map((m) => row(m, true))}{made.map((m) => row(m, false))}</ul>
          {!able && <p className="muted">{from === "words" ? <>It needs a few more words in the <button className="linkish" onClick={() => p.onTab("lexicon")}>Lexicon</button>: some a place can be, such as ford or hill, and some that tell places apart, such as old, red or wolf.</> : learns ? "Give it at least three example names to learn from." : <>It needs sounds first: pick some in <button className="linkish" onClick={() => p.onTab("overview")}>Overview</button>, or learn from examples.</>}</p>}
          {able && !made.length && <p className="muted">No name fits. Ask for less, or look at the sounds.</p>}
        </section>
        <fieldset disabled={!own}>
          <div className="le-form">
            <label>Called <TextField label="Name of this kind" value={st.label} onSave={(v) => put("Name a kind of name", { label: v.trim() || st.id })} /></label>
            <label>Names <select value={st.kind ?? "other"} onChange={(e) => put("What a style names", { kind: e.target.value as NameStyle["kind"] })}>{Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
            <label title="Put names together: {name} is a new one, {Families} one of another kind">Pattern <TextField label="Pattern" placeholder="{name}" value={st.pattern ?? ""} onSave={(v) => put("Pattern of names", { pattern: v.trim() || undefined })} data-testid="le-pattern" /></label>
            <label>Made from <select value={from} onChange={(e) => put("What names are made from", { from: e.target.value as NameStyle["from"] })} data-testid="le-from"><option value="sounds">its sounds</option><option value="examples">example names</option><option value="words">two of its words</option></select></label>
            <label>Syllables <TextField label="Syllables" placeholder="as its words" value={st.length ?? ""} onSave={(v) => put("Length of names", { length: v.trim() || undefined })} /></label>
            <label>First parts <TextField area={2} label="First parts" placeholder="Porto = harbour" value={st.starts.join(", ")} onSave={(v) => put("First parts", { starts: list(v) })} /></label>
            <label>Last parts <TextField area={2} label="Last parts" placeholder="ford = river crossing, mere = lake" value={st.ends.join(", ")} onSave={(v) => put("Last parts", { ends: list(v) })} data-testid="le-ends" /></label>
            <div className="muted small">A part with a capital stays a word of its own. {(st.starts.length > 0 || st.ends.length > 0) && <label>In <input type="number" min={0} max={100} step={5} defaultValue={st.parts ?? 50} key={st.id + (st.parts ?? 50)} onBlur={(e) => { const v = Math.max(0, Math.min(100, Number(e.target.value) || 0)); if (v !== (st.parts ?? 50)) put("How often parts are used", { parts: v }); }} aria-label="How often parts are used, in percent" />% of names.</label>}</div>
            <label>Examples <TextField area={5} label="Example names" placeholder="Varn, Hesk, Brask" value={st.examples.join(", ")} onSave={(v) => put("Example names", { examples: [...new Set(list(v))] })} data-testid="le-examples" /></label>
            <div className="wk-actions">
              {fresh.length > 0 && <button onClick={() => put("Examples from this world", { examples: [...st.examples, ...fresh] })} title={fresh.join(", ")} data-testid="le-in-use">Add {fresh.length} in use: {fresh.slice(0, 3).join(", ")}{fresh.length > 3 ? "…" : ""}</button>}
              {sounds.phonology && st.examples.length > 0 && isOwn(p, "phonology") && <button onClick={fit} title="Set how common each sound is, and how long words are, from these names">Make its sounds as common as in these</button>}
              {styles.length > 1 && <button onClick={() => { void save("Remove a kind of name", styles.filter((s) => s !== st)); setWhich(styles.find((s) => s !== st)!.id); }}>Remove this kind</button>}
            </div>
          </div>
        </fieldset>
      </div>
    </div>
  );
}
