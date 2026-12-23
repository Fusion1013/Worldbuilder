/**
 * World ▾ › Environment (GEOGRAPHY.md §4.1, §4.6): the attributes and their values, the rules that work
 * values out, travel costs, and the file itself. Every change is one undo step; renames follow into the notes.
 */
import { useEffect, useMemo, useState } from "react";
import {
  addRules, addValue, compiledRules, environmentText, ENVIRONMENT_PATH, fieldNotes, fieldAttr, fieldIssues, gridFor, LocalityGrid, parseEnvironment, removeValue, renameAttribute, renameValue, RULE_PRESETS, ruleCounts, setAttribute, setRule, STARTER_ENVIRONMENT, valueColors, valueUses,
  type AttributeDef, type Cursor, type Mutation, type Vault, type VocabularyEdit,
} from "@worldbuilder/core";
import { useEscape } from "../util.ts";

interface Props { vault: Vault; version: number; space: string; cursor: Cursor; run: (label: string, ms: Mutation[]) => Promise<boolean>; onOpen: (path: string) => void; onClose: () => void; onStatus: (text: string, kind?: "error") => void }
type Tab = { attr: string } | "rules" | "travel" | "file";

export function EnvironmentEditor({ vault, version, space, cursor, run, onOpen, onClose, onStatus }: Props) {
  useEscape(onClose);
  const voc = vault.environment, attrs = [...voc.attributes.values()], [tab, setTab] = useState<Tab>(() => (attrs[0] ? { attr: attrs[0].name } : "file")), [error, setError] = useState(""), [fresh, setFresh] = useState("");
  const attr = typeof tab === "object" ? voc.attributes.get(tab.attr) : undefined;
  /** Write an edit; true when it went through. */
  const edit = async (label: string, r: VocabularyEdit) => {
    if ("error" in r) { setError(r.error); return false; }
    setError("");
    if (!r.ms.length) return true;
    const ok = await run(label, r.ms);
    if (ok && r.notes) onStatus(`${label}: ${r.notes} note${r.notes === 1 ? "" : "s"} changed along`);
    return ok;
  };
  const addAttribute = async (type: "enum" | "number") => { const name = fresh.trim(); if (!name) return; if (voc.attributes.has(name)) return setError(`There is already an attribute ${name}`); if (await edit(`New attribute ${name}`, setAttribute(vault, name, { type }))) { setFresh(""); setTab({ attr: name }); } };
  const item = (id: Tab, label: React.ReactNode, on: boolean, testid?: string) => <button className={"cal-item" + (on ? " on" : "")} onClick={() => { setError(""); setTab(id); }} data-testid={testid}>{label}</button>;
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal wide calendar-editor env-editor" role="dialog" aria-label="Environment" data-testid="environment-editor">
        <div className="cal-side">
          <h3>Attributes</h3>
          {attrs.map((a) => <span key={a.name}>{item({ attr: a.name }, <>{a.name}{a.secret && <span className="badge">GM</span>}<span className="muted small">{a.type === "number" ? a.unit ?? "number" : `${a.parents.size} values`}</span></>, attr === a, `env-attr-${a.name}`)}</span>)}
          <div className="env-row"><input value={fresh} placeholder="New attribute" aria-label="New attribute" onChange={(e) => setFresh(e.target.value)} /></div>
          {fresh.trim() && <div className="env-row"><button onClick={() => void addAttribute("enum")}>Named values</button><button onClick={() => void addAttribute("number")}>Number</button></div>}
          <h3>The whole</h3>
          {item("rules", <>Rules{voc.rules.length > 0 && <span className="badge">{voc.rules.length}</span>}</>, tab === "rules", "env-rules")}
          {item("travel", "Travel", tab === "travel", "env-travel")}
          {item("file", "The file", tab === "file", "env-file")}
        </div>
        <div className="env-main">
          <div className="modal-head"><h3>{attr?.name ?? (tab === "rules" ? "Rules" : tab === "travel" ? "Travel" : ENVIRONMENT_PATH)}</h3><div className="spacer" /><button onClick={onClose} aria-label="Close">×</button></div>
          {voc.starter && <div className="muted">This world has no environment file yet, so it uses the starting one. The first change you make here writes it.</div>}
          {voc.errors.length > 0 && <div className="hint">{voc.errors.map((e) => <div key={e}>{e}</div>)}</div>}
          {error && <div className="hint" role="alert" data-testid="env-error">{error}</div>}
          {attr && <Attribute key={attr.name} vault={vault} version={version} a={attr} edit={edit} onOpen={onOpen} onRenamed={(name) => setTab({ attr: name })} />}
          {tab === "rules" && <Rules vault={vault} version={version} space={space} cursor={cursor} edit={edit} />}
          {tab === "travel" && <Travel vault={vault} />}
          {tab === "file" && <File vault={vault} version={version} edit={edit} />}
        </div>
      </div>
    </div>
  );
}
type Edit = (label: string, r: VocabularyEdit) => Promise<boolean>;

function Attribute({ vault, version, a, edit, onOpen, onRenamed }: { vault: Vault; version: number; a: AttributeDef; edit: Edit; onOpen: (p: string) => void; onRenamed: (name: string) => void }) {
  const [name, setName] = useState(a.name), [picked, setPicked] = useState<string | null>(null), [draft, setDraft] = useState(""), [add, setAdd] = useState(""), colors = useMemo(() => valueColors(vault, a.name), [vault, version, a]);
  const kids = new Map<string | undefined, string[]>();
  for (const [v, up] of a.parents) (kids.get(up) ?? kids.set(up, []).get(up)!).push(v);
  const uses = useMemo(() => (picked ? valueUses(vault, a.name, picked) : null), [vault, version, a, picked]);
  const rename = async () => { const to = name.trim(); if (to && to !== a.name && await edit(`Rename ${a.name} to ${to}`, renameAttribute(vault, a.name, to))) onRenamed(to); };
  const change = (x: Parameters<typeof setAttribute>[2]) => void edit(`Change ${a.name}`, setAttribute(vault, a.name, x));
  const pick = (v: string) => { setPicked(picked === v ? null : v); setDraft(v); setAdd(""); };
  const tree = (up: string | undefined): React.ReactNode => (kids.get(up)?.length ? <ul>{kids.get(up)!.map((v) => <li key={v}>
    <button className={"linkish" + (picked === v ? " on" : "")} onClick={() => pick(v)} data-testid={`env-value-${v}`}><span className="env-swatch" style={{ background: colors.get(v) }} />{v}</button>{tree(v)}</li>)}</ul> : null);
  const more = async (under?: string) => { if (add.trim() && await edit(`New ${a.name} ${add.trim()}`, addValue(vault, a.name, add.trim(), under))) setAdd(""); };
  const given = fieldNotes(vault).filter((n) => fieldAttr(n) === a.name);
  return (
    <>
      <div className="env-row">
        <label className="pick-row">Name <input value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void rename(); }} data-testid="env-attr-name" /></label>
        {name.trim() !== a.name && <button className="primary" onClick={() => void rename()}>Rename everywhere</button>}
        <label className="chk" title="Players never see it, nor what is worked out from it"><input type="checkbox" checked={a.secret} onChange={(e) => change({ secret: e.target.checked || undefined })} /> Only for the GM</label>
        {a.type === "enum" && <label className="chk" title="A place can have several at once, like bedrock and deposits"><input type="checkbox" checked={a.multi} onChange={(e) => change({ multi: e.target.checked || undefined })} /> Several at once</label>}
        {a.type === "number" && <label className="pick-row">Unit <input className="num-in" defaultValue={a.unit ?? ""} onBlur={(e) => { if (e.target.value.trim() !== (a.unit ?? "")) change({ unit: e.target.value.trim() || undefined }); }} /></label>}
      </div>
      <div className="muted">Asked first: {a.sources.join(", then ")}.{voc(vault, a) !== undefined && ` Where nothing says, ${voc(vault, a)}.`}</div>
      {a.type === "number" && <div>{given.length ? given.map((n) => <div key={n.path}><button className="linkish" onClick={() => onOpen(n.path)}>{n.title}</button> <span className="muted">{fieldIssues(vault, n)[0]?.message ?? "a field"}</span></div>) : <span className="muted">No field gives it yet. In edit mode, the field brush (H) paints one; a note of the type <code>field</code> can also take it from a grayscale picture.</span>}</div>}
      {a.type === "enum" && <div className="env-values">
        <div className="env-tree" data-testid="env-tree">{tree(undefined) ?? <span className="muted">No values yet.</span>}{!picked && <div className="env-row"><input value={add} placeholder="New value" aria-label="New value" onChange={(e) => setAdd(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void more(); }} data-testid="env-new-value" /><button disabled={!add.trim()} onClick={() => void more()}>Add</button></div>}</div>
        {picked && uses && a.parents.has(picked) && <div className="env-picked" data-testid="env-picked">
          <label className="pick-row">Name <input value={draft} onChange={(e) => setDraft(e.target.value)} data-testid="env-value-name" /></label>
          {draft.trim() !== picked && <button className="primary" data-testid="env-value-rename" onClick={async () => { const to = draft.trim(); if (await edit(`Rename ${picked} to ${to}`, renameValue(vault, a.name, picked, to))) setPicked(to); }}>Rename everywhere ({uses.notes.length} note{uses.notes.length === 1 ? "" : "s"}{uses.rules.length ? `, ${uses.rules.length} rule${uses.rules.length === 1 ? "" : "s"}` : ""})</button>}
          <div className="env-row"><input value={add} placeholder={`New value under ${picked}`} aria-label="New value under this one" onChange={(e) => setAdd(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void more(picked); }} /><button disabled={!add.trim()} onClick={() => void more(picked)}>Add</button></div>
          <div className="muted">{uses.notes.length ? <>Used by {uses.notes.slice(0, 12).map((n, i) => <span key={n.path}>{i ? ", " : ""}<button className="linkish" onClick={() => onOpen(n.path)}>{n.title}</button></span>)}{uses.notes.length > 12 && ` and ${uses.notes.length - 12} more`}.</> : "No note uses it."}{uses.rules.length > 0 && ` Rules: ${uses.rules.join(", ")}.`}</div>
          <button className="danger" disabled={uses.notes.length > 0 || uses.rules.length > 0} title={uses.notes.length || uses.rules.length ? "It is still used" : "What is under it moves up"} onClick={async () => { if (await edit(`Remove ${picked}`, removeValue(vault, a.name, picked))) setPicked(null); }}>Remove</button>
        </div>}
      </div>}
    </>
  );
}
const voc = (vault: Vault, a: AttributeDef) => vault.environment.defaults[a.name];

function Rules({ vault, version, space, cursor, edit }: { vault: Vault; version: number; space: string; cursor: Cursor; edit: Edit }) {
  const rules = compiledRules(vault), [counts, setCounts] = useState<{ n: number[]; of: number } | null>(null), day = cursor === null ? null : Math.floor(cursor);
  // how much of the map each rule decides, worked out a little at a time
  useEffect(() => {
    setCounts(null);
    const box = vault.spaceBounds(space);
    if (!box || !rules.length) return;
    const g = new LocalityGrid(vault, space, day, gridFor(box, 2500));
    let timer = window.setTimeout(function step() { if (g.run(12)) setCounts({ n: ruleCounts(vault, g.cells), of: g.cells.length }); else timer = window.setTimeout(step, 0); }, 0);
    return () => window.clearTimeout(timer);
  }, [vault, version, space, day]);   // eslint-disable-line react-hooks/exhaustive-deps
  const latitude = vault.spaceDef(space).equator !== undefined;
  return (
    <>
      <p className="muted">Rules work out values where zones and fields say nothing. They run from the top, and the first one that gives a value holds.</p>
      {rules.map((r, i) => <RuleRow key={`${r.def.at}|${r.def.when}`} vault={vault} r={r} edit={edit} share={counts ? counts.n[i] / counts.of : undefined} />)}
      {!rules.length && <div className="muted">No rules yet.</div>}
      <h4>Ready-made</h4>
      {RULE_PRESETS.map((p) => <div key={p.id} className="env-preset"><button onClick={() => void edit(`Add rules: ${p.title}`, addRules(vault, p))} data-testid={`preset-${p.id}`}>Add</button><div><b>{p.title}</b><div className="muted">{p.about}{p.id === "climate" && !latitude && <span className="hint"> This map has no equator yet: set equator and pole-distance for the space in config.yaml.</span>}</div></div></div>)}
    </>
  );
}
function RuleRow({ vault, r, edit, share }: { vault: Vault; r: ReturnType<typeof compiledRules>[number]; edit: Edit; share?: number }) {
  const [when, setWhen] = useState(r.def.when ?? ""), t = r.def.table;
  const save = () => { if (when.trim() !== (r.def.when ?? "")) void edit(`Change rule ${r.def.name}`, setRule(vault, r.def.at, { when: when.trim() || undefined })); };
  return (
    <div className="env-rule" data-testid="rule">
      <div className="env-row"><b>{r.def.name}</b>{r.secret && <span className="gm">GM</span>}<span className="muted">{share === undefined ? "" : r.error ? "" : share > 0 ? `decides ${share < 0.01 ? "<1" : Math.round(share * 100)}% of this map` : "decides nothing on this map"}</span><div className="spacer" />
        <label className="chk" title="Also over what zones and fields say"><input type="checkbox" checked={r.def.override} onChange={(e) => void edit(`Change rule ${r.def.name}`, setRule(vault, r.def.at, { override: e.target.checked }))} /> Overrides</label>
        <button className="icon" title="Remove this rule" aria-label={`Remove ${r.def.name}`} onClick={() => void edit(`Remove rule ${r.def.name}`, setRule(vault, r.def.at, null))}>×</button></div>
      <label className="pick-row">When <input className="env-when" value={when} placeholder="everywhere" spellCheck={false} onChange={(e) => setWhen(e.target.value)} onBlur={save} onKeyDown={(e) => { if (e.key === "Enter") save(); }} /></label>
      {r.def.set && <div className="muted">gives {Object.entries(r.def.set).map(([k, v]) => `${k} ${v}`).join(", ")}</div>}
      {t && <div className="env-table"><table><thead><tr><th>{t.set}</th>{[...t.breaks, null].map((b, i) => <th key={i}>{t.x} {b === null ? `from ${t.breaks.at(-1)}` : i ? `${t.breaks[i - 1]}–${b}` : `below ${b}`}</th>)}</tr></thead>
        <tbody>{[...t.rows].map(([k, row]) => <tr key={k}><th>{t.yBreaks ? `${t.y} ${Number(k) ? `from ${t.yBreaks[Number(k) - 1]}` : `below ${t.yBreaks[0]}`}` : k}</th>{row.map((v, i) => <td key={i}>{v ?? "–"}</td>)}</tr>)}</tbody></table></div>}
      {r.error && <div className="hint">{r.error}</div>}
      {r.warnings.map((w) => <div key={w} className="hint">{w}</div>)}
    </div>
  );
}

function Travel({ vault }: { vault: Vault }) {
  const t = vault.environment.travel, costs = [...t.costs];
  return (
    <>
      <p className="muted">How far each way of travelling goes in a day on easy ground, and how many times longer other ground takes. The Measure tool uses it. Change it under <code>travel</code> in the file.</p>
      <div className="env-table"><table data-testid="travel-table"><thead><tr><th>Ground</th>{t.modes.map((m) => <th key={m.name}>{m.name}</th>)}</tr></thead><tbody>
        <tr><th>in a day</th>{t.modes.map((m) => <td key={m.name}>{m.speed} km</td>)}</tr>
        <tr><th>on a road</th>{t.modes.map((m) => <td key={m.name}>{m.on === "land" ? `× ${t.road}` : "–"}</td>)}</tr>
        {costs.map(([v, c]) => <tr key={v}><th>{v}</th>{t.modes.map((m) => { const x = m.name in c ? c[m.name] : c["*"]; return <td key={m.name}>{m.on !== "land" && !(m.name in c) ? "–" : x === null ? "no way" : x === undefined ? "× 1" : `× ${x}`}</td>; })}</tr>)}
      </tbody></table></div>
    </>
  );
}

function File({ vault, version, edit }: { vault: Vault; version: number; edit: Edit }) {
  const now = vault.fileText(ENVIRONMENT_PATH) ?? STARTER_ENVIRONMENT, [text, setText] = useState(now), errors = useMemo(() => parseEnvironment(text).errors, [text]);
  useEffect(() => setText(now), [version]);   // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <textarea className="env-file" value={text} spellCheck={false} aria-label={ENVIRONMENT_PATH} data-testid="env-text" onChange={(e) => setText(e.target.value)} />
      {errors.map((e) => <div key={e} className="hint">{e}</div>)}
      <div className="modal-buttons"><button disabled={text === now} onClick={() => setText(now)}>Revert</button><button className="primary" disabled={text === now} data-testid="env-save" onClick={() => void edit("Edit the environment", { ms: environmentText(vault, text), notes: 0 })}>Save</button></div>
    </>
  );
}
