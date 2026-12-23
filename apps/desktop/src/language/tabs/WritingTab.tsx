/** Writing: how the sounds are spelled, in one or more ways (LANGUAGES.md §7.1). */
import { useMemo, useState } from "react";
import { compileSpelling, mainSpelling, pronounce, readForm, readSpelling, sameSpelling, sampleWords, spell, suggestRules, wordIssues, type Orthography } from "@worldbuilder/core";
import { Scripts } from "../Glyphs.tsx";
import { SoundKeys, TextField } from "../fields.tsx";
import { Inherited, isOwn, type TabProps } from "../LanguageEditor.tsx";

export function WritingTab(p: TabProps) {
  return (
    <>
      <div className="le-line"><div className="seg" role="group" aria-label="Spelling or scripts"><button className={p.script ? "" : "on"} onClick={() => p.onScript(undefined)} data-testid="wr-spelling">Spelling</button><button className={p.script ? "on" : ""} onClick={() => p.onScript("*")} data-testid="wr-scripts">Scripts</button></div></div>
      {p.script ? <Scripts {...p} /> : <Spelling {...p} />}
    </>
  );
}
function Spelling(p: TabProps) {
  const ph = p.sounds.phonology, all = p.sounds.orthographies, own = isOwn(p, "orthographies");
  const [which, setWhich] = useState<string | null>(null), [ipa, setIpa] = useState(""), [text, setText] = useState("");
  const o = all.find((x) => x.id === which) ?? (ph ? mainSpelling(ph, all) : undefined);
  const words = useMemo(() => (ph ? sampleWords(ph, 16, 5) : []), [ph]);
  if (!ph || !o) return <p className="muted">Give it sounds first, in <button className="linkish" onClick={() => p.onTab("overview")}>Overview</button> or <button className="linkish" onClick={() => p.onTab("sounds")}>Sounds</button>.</p>;
  const stored = all.includes(o), c = compileSpelling(ph, o), alike = sameSpelling(ph, o);
  const save = (label: string, next: Orthography[]) => p.save(label, { orthographies: next.length ? next : undefined });
  const put = (label: string, change: Partial<Orthography>) => void save(label, stored ? all.map((x) => (x === o ? { ...x, ...change } : x)) : [{ ...o, id: "latin", label: "Latin letters", default: true, ...change }]);
  const add = () => { const ids = new Set(all.map((x) => x.id)); let i = all.length + 1; while (ids.has(`spelling-${i}`)) i++; const id = `spelling-${i}`; void save("Add a spelling", [...(all.length ? all : [{ ...o, id: "latin", label: "Latin letters", default: true }]), { id, label: `Spelling ${i}`, rules: suggestRules(ph) }]).then((ok) => ok && setWhich(id)); };
  const typed = readForm(ph, ipa), read = text.trim() ? readSpelling(ph, o, text) : undefined, wrong = typed.length ? wordIssues(ph, typed) : [];

  return (
    <div className="le-writing">
      <Inherited p={p} part="orthographies" what="spelling" />
      <div className="wk-chips">{all.map((x) => <button key={x.id} className={x === o ? "on" : ""} onClick={() => setWhich(x.id)}>{x.label ?? x.id}{x === mainSpelling(ph, all) && all.length > 1 ? " ★" : ""}</button>)}{!stored && <span className="muted">Plain letters, until you change a rule</span>}{own && <button onClick={add} data-testid="le-add-spelling">+ Another spelling</button>}</div>
      <div className="le-cols">
        <fieldset disabled={!own}>
          {stored && <div className="le-line"><TextField className="grow" label="Name of the spelling" value={o.label ?? o.id} onSave={(v) => put("Name a spelling", { label: v.trim() || undefined })} />
            {all.length > 1 && <>{!o.script && <label className="chk"><input type="radio" checked={o === mainSpelling(ph, all)} onChange={() => void save("Main spelling", all.map((x) => ({ ...x, default: x === o ? true : undefined })))} /> main one</label>}{o.script && <span className="muted">how it goes into a script: what comes after {">"} is what a letter there writes</span>}<button onClick={() => { void save("Remove a spelling", all.filter((x) => x !== o)); setWhich(null); }}>Remove</button></>}</div>}
          <h4>Rules <span className="muted">the first that fits wins</span></h4>
          <TextField area={Math.max(10, Math.min(26, o.rules.length + 2))} className="le-rules" label="Spelling rules" value={o.rules.join("\n")} onSave={(v) => put("Spelling rules", { rules: v.replace(/\s+$/, "").split("\n").map((x) => x.trimEnd()) })} data-testid="le-rules" />
          {c.errors.map((e, i) => <div key={i} className="le-issue">Line {e.line + 1}: {e.message}</div>)}
          <SoundKeys symbols={ph.inventory.map((x) => x.symbol).filter((s) => !/^[a-z]$/.test(s))} extra={["á", "é", "â", "ö", "ø", "æ", "þ", "ð"].filter((x) => !ph.inventory.some((y) => y.symbol === x))} />
          <div className="muted small"><code>θ {">"} th</code> writes θ as th. <code>k {">"} c / _[aou]</code> only before a, o or u; <code>x {">"} h / #_</code> at the start of a word, <code>_#</code> at its end. <code>0</code> writes nothing. What follows <code>//</code> is a note. Sounds with no rule get plain letters.</div>
        </fieldset>
        <div>
          <h4>How words look</h4>
          <div className="le-words" data-testid="le-spelled">{words.map((w, i) => <span key={i}><b>{spell(ph, o, w)}</b> <span className="muted">{pronounce(ph, w)}</span></span>)}</div>
          {alike.length > 0 && <><h4>Written alike</h4><p className="muted">{alike.map((x) => `${x.symbols.join(" and ")} as ${x.out || "nothing"}`).join("; ")}. Reading those back is a guess.</p></>}
          <h4>Try it</h4>
          <label className="le-line">Sounds <input className="grow" value={ipa} placeholder="θoːr" onChange={(e) => setIpa(e.target.value)} data-testid="le-try-ipa" /></label>
          {typed.length > 0 && <p>is written <b data-testid="le-try-spelled">{spell(ph, o, typed)}</b> <span className="muted">{pronounce(ph, typed)}</span>{wrong.length > 0 && <span className="le-issue">{wrong.join("; ")}</span>}</p>}
          <label className="le-line">Spelling <input className="grow" value={text} placeholder="Thór" onChange={(e) => setText(e.target.value)} data-testid="le-try-text" /></label>
          {text.trim() && <p data-testid="le-try-read">{read ? <>is said <b>{pronounce(ph, read.word)}</b>{read.sure ? "" : ", or another way: some sounds are written alike"}</> : <span className="muted">can't be read with these sounds and rules</span>}</p>}
        </div>
      </div>
    </div>
  );
}
