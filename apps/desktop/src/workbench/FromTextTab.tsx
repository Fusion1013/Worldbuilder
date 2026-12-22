/** Facts the text states and no property holds, to accept, edit or reject (PROSE-TO-STRUCTURE.md §6). */
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import {
  acceptPlan, addFieldPlan, dateText, isPlainYes, isSafe, linkTarget, rejectMutations, ruleMutations, ruleName as nameOfRule, secretPlan, settleMutations, splitLink,
  type AcceptEdit, type AcceptPlan, type BoxDifference, type DateAt, type Difference, type FactSource, type NewField, type Mutation, type NameToLink, type Suggestion, type Vault,
} from "@worldbuilder/core";
import { LinkPicker } from "../PropertyInputs.tsx";
import { useEscape } from "../util.ts";
import { BoxRow } from "./BoxRow.tsx";
import { NamesList } from "./NamesList.tsx";
import { More, PAGE, type WorkbenchPrefs, type WorkbenchProps } from "./WorkbenchView.tsx";

type Props = WorkbenchProps & { list: Suggestion[]; clashes: Difference[]; names: NameToLink[]; boxes: BoxDifference[]; set: (x: Partial<WorkbenchPrefs>) => void };
const title = (vault: Vault, path: string) => vault.get(path)?.title ?? path;
const ruleName = (id: string) => { const n = nameOfRule(id); return n[0].toLowerCase() + n.slice(1); };
/** With the id that prose.yaml uses, unless the name is that already. */
const withId = (id: string) => (ruleName(id).startsWith("“") ? ruleName(id) : `${ruleName(id)} (${id})`);
const when = (vault: Vault, d: DateAt) => vault.calendars.format(d.date.from, d.date.precision);
/** What a suggestion would write, in words: a name, some names, or a date. */
export const valueText = (vault: Vault, s: Suggestion) => (s.date ? when(vault, s.date) : s.values ? s.values.map((p) => title(vault, p)).join(", ") : title(vault, s.value));
/** "1230 APC to 1275 APC", "from 1353 APC", "until 1217 APC". */
export const spanText = (vault: Vault, s: Suggestion) => (s.since && s.until ? `${when(vault, s.since)} to ${when(vault, s.until)}` : s.since ? `from ${when(vault, s.since)}` : s.until ? `until ${when(vault, s.until)}` : "");
/** May it be ticked at all? Anything that needs an answer first is accepted from its own row. */
const canTick = (s: Suggestion) => (s.state === "new" || s.state === "adds") && (s.when === "now" || (!!s.since && !!s.until)) && !s.notices.some((x) => x === "part" || x === "several" || x === "secret");

/** A row another panel wants shown: the list goes to it when it's next there. */
let wanted: string | null = null;
export const showFact = (s: Suggestion) => { wanted = s.id; };

/** Two lists under one tab: facts for the properties, and names for the text. */
export function FromTextTab(p: Props) {
  const names = p.prefs.textList === "names";
  const pick = (id: "facts" | "names", label: string, k: number) => <button aria-pressed={(id === "names") === names} className={(id === "names") === names ? "on" : ""} onClick={() => p.set({ textList: id })} data-testid={`text-${id}`}>{label} ({k})</button>;
  return (
    <>
      <div className="seg wk-lists">{pick("facts", "Facts", p.list.length)}{pick("names", "Names to link", p.names.length)}</div>
      {names ? <NamesList {...p} list={p.names} /> : <Facts {...p} />}
    </>
  );
}

function Facts(p: Props) {
  const { list, clashes, boxes, vault, prefs, set, run } = p;
  const back = !!prefs.notNeeded;
  const [limit, setLimit] = useState(PAGE);
  /** What the user ticked or unticked; the rest starts ticked when nothing about it is doubtful. */
  const [ticks, setTicks] = useState<Record<string, boolean>>({});
  const [confirm, setConfirm] = useState(false);
  const isOn = (s: Suggestion) => canTick(s) && (ticks[s.id] ?? isSafe(s));
  const ticked = back ? [] : list.filter(isOn);

  // after a row goes, the keyboard is on the one that takes its place
  const box = useRef<HTMLDivElement>(null), refocus = useRef<number | null>(null);
  const mains = () => [...(box.current?.querySelectorAll<HTMLElement>(".wk-main") ?? [])];
  useEffect(() => {
    if (refocus.current === null) return;
    const rows = mains();
    rows[Math.min(refocus.current, rows.length - 1)]?.focus();
    refocus.current = null;
  }, [list]);
  const act = async (from: Element | null, label: string, ms: Mutation[]): Promise<boolean> => {
    const at = from ? mains().indexOf(from.closest(".wk-row")?.querySelector<HTMLElement>(".wk-main") as HTMLElement) : -1;
    refocus.current = at < 0 ? null : at;
    const ok = await run(label, ms);
    if (!ok) refocus.current = null;
    return ok;
  };

  useEffect(() => {
    if (!wanted) return;
    const i = list.findIndex((s) => s.id === wanted);
    if (i >= limit) { setLimit(i + PAGE); return; }
    const el = i < 0 ? null : box.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(wanted)}"]`);
    wanted = null;
    el?.scrollIntoView({ block: "center" });
    el?.querySelector<HTMLElement>(".wk-main")?.focus({ preventScroll: true });
  });

  const by = prefs.textBy ?? "field";
  const shown = list.slice(0, limit);
  const groups = new Map<string, Suggestion[]>();
  for (const s of shown) { const k = by === "note" ? title(vault, s.note) : s.field || `${s.fields[0]} (no such property yet)`; groups.set(k, [...(groups.get(k) ?? []), s]); }
  return (
    <div ref={box} data-testid="from-text">
      <div className="wk-head">
        <p className="muted">{back ? "What you rejected. A fact comes back by itself when its sentence is rewritten." : "What your notes say in sentences, and no property holds yet. Nothing is written until you accept it."}</p>
        <label className="wk-words muted">Group by <select value={by} onChange={(e) => set({ textBy: e.target.value as "field" | "note" })} data-testid="text-by"><option value="field">property</option><option value="note">note</option></select></label>
      </div>
      {!list.length && !clashes.length && !boxes.length && <div className="empty" data-testid="wk-empty">{back ? "Nothing is rejected." : prefs.scoped && p.match ? "The notes that match the filter say nothing that their properties don't." : "The text says nothing that the properties don't, as far as the rules can tell."}</div>}
      {[...groups].map(([name, rows]) => (
        <section key={name} className="wk-group">
          <h4>{name} <span className="muted">{rows.length}</span></h4>
          {rows.map((s) => <Row key={s.id} {...p} s={s} act={act} on={isOn(s)} onTick={(x) => setTicks({ ...ticks, [s.id]: x })} />)}
        </section>
      ))}
      <More total={list.length} shown={limit} onMore={() => setLimit(limit + PAGE)} />
      {clashes.length > 0 && <section className="wk-group" data-testid="differences">
        <h4>Years that differ <span className="muted">{clashes.length}</span></h4>
        {!back && <p className="muted">Two places give different years. Nothing is written here: open the one that is wrong and correct it.</p>}
        {clashes.map((d) => <Clash key={d.id} {...p} d={d} />)}
      </section>}
      {boxes.length > 0 && <section className="wk-group" data-testid="infoboxes">
        <h4>Infobox and properties differ <span className="muted">{boxes.length}</span></h4>
        {!back && <p className="muted">The infobox in the text and the note's property don't say the same.</p>}
        {boxes.map((d) => <BoxRow key={d.id + d.hash} {...p} d={d} />)}
      </section>}
      {vault.prose.off.length > 0 && <p className="muted" data-testid="text-off">Not looked for: {vault.prose.off.map((id, i) => <span key={id}>{i > 0 && ", "}{withId(id)} <button className="linkish" onClick={() => void run(`Look for ${ruleName(id)} again`, ruleMutations(vault, id, true))}>look again</button></span>)}</p>}
      {ticked.length > 0 && <div className="wk-accept"><span>{ticked.length} ticked</span><button className="primary" onClick={() => setConfirm(true)} data-testid="accept-several">Accept {ticked.length}…</button></div>}
      {confirm && <AcceptDialog vault={vault} run={run} items={ticked} onClose={() => setConfirm(false)} />}
    </div>
  );
}

function Clash({ d, vault, run, prefs, onOpen, onWrite }: Props & { d: Difference }) {
  const back = !!prefs.notNeeded;
  return (
    <div className="wk-row wk-fact" data-testid="difference-row">
      <div className="wk-head">
        <button className="wk-main" onClick={() => onOpen(d.note)}><span className="wk-title">{title(vault, d.note)}</span></button>
        <div className="wk-actions">
          {d.other && !back && <button onClick={() => onOpen(d.other!)}>Show {title(vault, d.other)}</button>}
          <button disabled={vault.prose.errors.length > 0} onClick={() => void run(back ? `List a difference in ${title(vault, d.note)} again` : `Leave a difference in ${title(vault, d.note)} as it is`, settleMutations(vault, d, !back))} title={back ? undefined : "Both are meant to be there. It isn't listed until the sentence changes."}>{back ? "Restore" : "Leave it"}</button>
        </div>
      </div>
      <div className="wk-about">{d.message}</div>
      <div className="wk-said"><button className="linkish" onClick={() => { if (d.source.line) onWrite(d.note, d.source.line); else onOpen(d.note); }}><Said s={d.source} /></button></div>
    </div>
  );
}

/** The sentence, with the words that gave it away marked. */
export function Said({ s }: { s: Pick<FactSource, "plain" | "cue"> }) {
  const text = s.plain.replace(/^["“](.*)["”]$/, "$1");   // some descriptions are quoted as a whole
  const at = !s.cue ? -1 : text.toLowerCase().indexOf(s.cue.toLowerCase());
  return <>“{at < 0 ? text : <>{text.slice(0, at)}<mark>{text.slice(at, at + s.cue.length)}</mark>{text.slice(at + s.cue.length)}</>}”</>;
}

const opened = new Set<string>();

function Row({ s, vault, run, act, on, onTick, prefs, selected, onOpen, onWrite, onNewNote }: Props & { s: Suggestion; act: (from: Element | null, label: string, ms: Mutation[]) => Promise<boolean>; on: boolean; onTick: (on: boolean) => void }) {
  const [open, setOpen] = useState(opened.has(s.id));
  const [editing, setEditing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const row = useRef<HTMLDivElement>(null);
  const back = !!prefs.notNeeded, note = title(vault, s.note), value = valueText(vault, s), span = spanText(vault, s), known = !!s.since && !!s.until, locked = vault.prose.errors.length > 0;
  const has = (x: Suggestion["notices"][number]) => s.notices.includes(x);
  const toggle = () => { if (open) opened.delete(s.id); else opened.add(s.id); setOpen(!open); };
  const go = (x: FactSource) => { if (x.line) onWrite(x.note, x.line); else onOpen(x.note); };
  const write = async (p: AcceptPlan) => { if (p.error) setProblem(p.error); else { setProblem(null); await act(row.current, p.label, p.mutations); } };
  const accept = (edit?: AcceptEdit) => void write(acceptPlan(vault, [{ s, edit }]));
  const reject = () => void act(row.current, back ? `List again: ${note}, ${s.fields[0]}` : `Reject: ${note}, ${s.fields[0]} ${value}`, rejectMutations(vault, [s], !back));
  const createPart = () => onNewNote({ name: s.part, type: vault.get(s.value)?.type, folder: s.value.split("/").slice(0, -1).join("/"), stay: true });
  // what can't be answered with a plain yes opens the form
  const simple = !back && isPlainYes(s);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey || !(e.target as HTMLElement).matches(".wk-main")) return;
    const k = e.key.toLowerCase();
    if (k === "r" && !locked) reject();
    else if (k === "a" && !back && (s.field || s.add)) { if (simple) accept(); else setEditing(true); }
    else if (k === "e" && !back && s.field) setEditing(true);
    else if (k === " " && canTick(s) && !back) onTick(!on);
    else return;
    e.preventDefault();
  };
  const about: ReactNode[] = [];
  if (!s.field) about.push(<>Notes of type {vault.get(s.note)?.type} have no property for this yet.</>);
  if (s.state === "differs") about.push(<>The property says {s.current}.</>);
  if (s.state === "undated") about.push(<>The property says so without {known ? "years" : "a year"}.</>);
  if (has("past")) about.push(s.until ? <>It ended in {when(vault, s.until)}. When did it begin?</> : s.since ? <>No longer true. Until when?</> : <>No longer true. From when until when?</>);
  if (has("worked")) about.push(<>{[s.since, s.until].map((d, i) => d && d.how !== "event" && d.how !== "text" && <span key={i}>{when(vault, d)} {d.how === "length" ? "is worked out from the number of years in the text" : d.how === "death" ? "is the year of death, or of the end of the group" : "is when a successor came, so it may have been earlier"}. </span>)}</>);
  if (has("dates")) about.push(<>The text gives more than one year.</>);
  if (has("unknown")) about.push(<>Is this still true?</>);
  if (has("part")) about.push(<>The text means {s.part}, a part of {value} with no note of its own.</>);
  if (has("several")) about.push(<>The text names more than one, and {s.field} holds one.</>);
  if (has("hedged")) about.push(<>The text isn't sure.</>);
  if (has("plain")) about.push(<>Matched by name, not by a link.</>);
  if (has("secret")) about.push(<span className="wk-gm">From GM-only text. Accepting it shows it to players.</span>);
  return (
    <div ref={row} className={"wk-row wk-fact" + (selected === s.note ? " on" : "")} data-testid="fact-row" data-id={s.id} onKeyDown={onKeyDown}>
      <div className="wk-head">
        {!back && <input type="checkbox" checked={on} disabled={!canTick(s)} onChange={(e) => onTick(e.target.checked)} aria-label={`Tick ${note}: ${s.fields[0]} ${value}`} tabIndex={-1} />}
        <button className="wk-main" aria-expanded={open} aria-keyshortcuts="A E R Space" onClick={toggle}>
          <span className="wk-title">{note}</span> <span className="muted">{s.field || s.fields[0]} →</span> <span className="wk-title">{value}</span>{span && <span className="muted" data-testid="fact-span"> {span}</span>}
        </button>
        <div className="wk-actions">
          {back ? <button onClick={reject} disabled={locked}>Restore</button> : <>
            {s.field && has("part") && <button className="primary" onClick={createPart} data-testid="fact-create">Create {s.part}…</button>}
            {simple && !has("unknown") && <button className="primary" onClick={() => accept()} data-testid="fact-accept">Accept</button>}
            {s.field && s.when === "unknown" && s.state !== "differs" && !has("part") && !has("secret") && <button className="primary" onClick={() => accept()} data-testid="fact-yes">Yes</button>}
            {s.field && s.state === "differs" && s.when !== "past" && !s.since && !has("secret") && <button onClick={() => accept({ replace: true })} data-testid="fact-replace">Replace</button>}
            {has("secret") && s.kind && <button className="primary" onClick={() => void write(secretPlan(vault, s))} title="Makes a relationship note only you can see" data-testid="fact-secret">Keep it secret</button>}
            {s.field && <button onClick={() => setEditing(!editing)} aria-expanded={editing} data-testid="fact-edit">{s.when === "past" && !known ? (s.until || s.since ? "Add the year…" : "Add the years…") : s.when === "unknown" ? "Ended…" : "Edit…"}</button>}
            {!s.field && s.add && <button className="primary" onClick={() => setEditing(!editing)} aria-expanded={editing} data-testid="fact-add-field">Add the field…</button>}
            <button onClick={reject} disabled={locked} data-testid="fact-reject">Reject</button>
          </>}
        </div>
      </div>
      <div className="wk-said"><button className="linkish" onClick={() => go(s.sources[0])} title={s.sources[0].line ? `Open ${title(vault, s.sources[0].note)} at line ${s.sources[0].line}` : "Show the note"}><Said s={s.sources[0]} /></button>
        {(s.sources[0].note !== s.note || s.sources.length > 1) && <span className="muted"> {s.sources[0].note !== s.note && `in ${title(vault, s.sources[0].note)}`}{s.sources.length > 1 && !open && ` and ${s.sources.length - 1} more`}</span>}
      </div>
      {!back && about.length > 0 && <div className="wk-about">{about.map((x, i) => <span key={i}>{x} </span>)}</div>}
      {problem && <div className="banner error" role="alert">{problem}</div>}
      {open && <div className="wk-more-said">
        {s.sources.slice(1).map((x, i) => <div key={i} className="wk-said"><button className="linkish" onClick={() => go(x)}><Said s={x} /></button> <span className="muted">in {title(vault, x.note)}</span></div>)}
        <div className="wk-actions">
          <button onClick={() => onOpen(s.note)}>Show {note}</button>{(s.values ?? (s.value ? [s.value] : [])).map((p) => <button key={p} onClick={() => onOpen(p)}>Show {title(vault, p)}</button>)}
          {!back && [...new Set(s.sources.map((x) => x.rule))].map((id) => <button key={id} disabled={locked} onClick={() => void run(`Stop looking for ${ruleName(id)}`, ruleMutations(vault, id, false))} title="For everyone who works on this world. It can be turned on again below the list.">Stop looking for {withId(id)}</button>)}
        </div>
      </div>}
      {editing && !back && !s.field && s.add && <FieldForm vault={vault} add={s.add} run={run} onClose={() => { setEditing(false); row.current?.querySelector<HTMLElement>(".wk-main")?.focus(); }} />}
      {editing && !back && s.field && <EditForm vault={vault} s={s} onClose={() => { setEditing(false); row.current?.querySelector<HTMLElement>(".wk-main")?.focus(); }} onSave={(p) => act(row.current, p.label, p.mutations)} />}
    </div>
  );
}

/** Give a type the property that a fact needs. The fact can then be accepted like any other. */
function FieldForm({ vault, add, run, onClose }: { vault: Vault; add: NewField; run: Props["run"]; onClose: () => void }) {
  const [name, setName] = useState(add.name), [relation, setRelation] = useState(add.relation ?? ""), [many, setMany] = useState(add.many), [busy, setBusy] = useState(false);
  const plan = addFieldPlan(vault, { ...add, name, many, relation: relation.trim() || undefined });
  const save = async () => { if (plan.error) return; setBusy(true); if (await run(plan.label, plan.mutations)) onClose(); else setBusy(false); };
  return (
    <form className="wk-edit" onSubmit={(e) => { e.preventDefault(); void save(); }} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }} data-testid="field-form">
      <label>Property <input value={name} onChange={(e) => setName(e.target.value)} size={14} autoFocus data-testid="field-name" /></label>
      <label>Reads as <input value={relation} onChange={(e) => setRelation(e.target.value)} size={14} placeholder="such as born in" /></label>
      <label className="chk"><input type="checkbox" checked={many} onChange={(e) => setMany(e.target.checked)} /> Can hold several</label>
      <div className="wk-actions"><button type="submit" className="primary" disabled={busy || !!plan.error} data-testid="field-save">Add to {vault.schemas.resolve(add.type)?.name ?? add.type}</button><button type="button" onClick={onClose}>Cancel</button></div>
      {plan.error ? <div className="wk-problem" role="alert">{plan.error}</div> : <div className="muted small">Every note of this type gets it, empty. It links to {add.target.join(" or ") || "any note"}. The fact itself is accepted after that.</div>}
    </form>
  );
}

/** Another value, or the years it was true. */
function EditForm({ vault, s, onClose, onSave }: { vault: Vault; s: Suggestion; onClose: () => void; onSave: (p: AcceptPlan) => Promise<boolean> }) {
  const n = vault.get(s.note), text = (d?: DateAt) => (n && d ? dateText(vault, n, d.date) : "");
  const [value, setValue] = useState(s.value ? linkTarget(vault, s.value) : ""), [since, setSince] = useState(text(s.date ?? s.since)), [until, setUntil] = useState(text(s.until));
  const [picked, setPicked] = useState<string[]>(s.values ?? []), [oldSince, setOldSince] = useState("");
  const [replace, setReplace] = useState(false), [busy, setBusy] = useState(false), [tried, setTried] = useState(false);
  const to = s.value ? vault.resolveLoose(splitLink(value).target) : undefined;
  const plan: AcceptPlan = !s.value ? acceptPlan(vault, [{ s, edit: s.date ? { since } : { values: picked } }])
    : to ? acceptPlan(vault, [{ s, edit: { value: to, since, until, replace, oldSince } }]) : { mutations: [], lines: [], label: "", error: value ? `There is no note called ${value}` : "Which note?" };
  const dates = !s.values && (s.when !== "now" || !!s.date);
  // the value there now has no year, and one with a year would hide it
  const undated = s.state === "differs" && !!n && s.field in n.data && !!since;
  const save = async () => { setTried(true); if (plan.error) return; setBusy(true); if (await onSave(plan)) onClose(); else setBusy(false); };
  return (
    <form className="wk-edit" onSubmit={(e) => { e.preventDefault(); void save(); }} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }} data-testid="fact-form">
      {s.values && s.values.map((p, i) => <label key={p} className="chk"><input type="checkbox" autoFocus={i === 0} checked={picked.includes(p)} onChange={(e) => setPicked(s.values!.filter((x) => (x === p ? e.target.checked : picked.includes(x))))} /> {title(vault, p)}</label>)}
      {s.date && <label>{s.field} <input value={since} onChange={(e) => setSince(e.target.value)} size={12} autoFocus data-testid="fact-since" /></label>}
      {s.value && <>
        <label>{s.field}<LinkPicker vault={vault} from={s.note} target={vault.schemas.field(n?.type ?? "", s.field)?.target} value={value} label={`${s.field} of ${title(vault, s.note)}`} autoFocus={!dates} onPick={setValue} /></label>
        <label>From <input value={since} onChange={(e) => setSince(e.target.value)} placeholder={s.when === "past" ? "year" : "year, if known"} size={10} autoFocus={dates} data-testid="fact-since" /></label>
        <label>Until <input value={until} onChange={(e) => setUntil(e.target.value)} placeholder={s.when === "past" ? "year" : "still true"} size={10} data-testid="fact-until" /></label>
        {undated ? <label>{s.current} since <input value={oldSince} onChange={(e) => setOldSince(e.target.value)} placeholder="year" size={10} data-testid="fact-old-since" /></label>
          : s.state === "differs" && <label className="chk"><input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} /> Replace {s.current}</label>}
      </>}
      <div className="wk-actions"><button type="submit" className="primary" disabled={busy} data-testid="fact-save">Accept</button><button type="button" onClick={onClose}>Cancel</button></div>
      {plan.error ? (tried || since || until) && <div className="wk-problem" role="alert">{plan.error}</div>
        : <div className="muted small">Writes {plan.lines.map((l) => (l.removed ? `${l.key}: removed` : `${l.key}: ${l.after || "(empty: it ended)"}`)).join(" · ")}</div>}
    </form>
  );
}

/** Everything that will be written, before it is: one undo step. */
function AcceptDialog({ vault, run, items, onClose }: Pick<Props, "vault" | "run"> & { items: Suggestion[]; onClose: () => void }) {
  useEscape(onClose);
  const [busy, setBusy] = useState(false), [failed, setFailed] = useState(false);
  const plan = acceptPlan(vault, items.map((s) => ({ s })));
  const go = async () => { setBusy(true); const ok = await run(plan.label, plan.mutations); setBusy(false); if (ok) onClose(); else setFailed(true); };
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal wide wk-relink" role="dialog" aria-label="Accept facts from the text" data-testid="accept-dialog">
        <h3>Accept {items.length} fact{items.length === 1 ? "" : "s"} from the text</h3>
        <p className="muted">These properties are written, in one undo step. Your sentences stay as they are.</p>
        {plan.error && <div className="banner error" role="alert">{plan.error}</div>}
        {failed && <div className="banner error" role="alert">Nothing was changed: a note changed in the meantime or couldn't be saved.</div>}
        <ul className="wk-lines">{plan.lines.map((l) => <li key={l.note + l.key}><b>{title(vault, l.note)}</b> <span className="muted">{l.key}</span>{l.before && <div className="wk-before">{l.before}</div>}<div className="wk-after">{l.after || (l.removed ? "Removed: it has a year now" : "Ended")}</div></li>)}</ul>
        <div className="modal-buttons">
          <button onClick={onClose}>Cancel</button>
          <button className="primary" autoFocus disabled={busy || !plan.mutations.length} onClick={() => void go()} data-testid="accept-go">Write {plan.lines.length} propert{plan.lines.length === 1 ? "y" : "ies"}</button>
        </div>
      </div>
    </div>
  );
}
