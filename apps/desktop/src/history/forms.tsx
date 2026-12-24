// The small forms of history (HISTORY-UX.md §2.6, §3.3, §3.4, §4.1): shift dates, record a change,
// date a note relative to another, and the list of bookmarks.
import { useMemo, useState } from "react";
import { ANCHOR, anchorDate, anchorText, moveDate, offsetFor, offsetWords, parseAnchor, parseOffset, shiftDates, startKeyOf, type Cursor, type Mutation, type NoteRecord, type OffsetUnit, type Vault } from "@worldbuilder/core";
import { fieldName } from "../fieldnames.ts";
import { DateInput, LinkInput } from "../PropertyInputs.tsx";
import { PropertyInput } from "../PropertiesForm.tsx";
import { fieldFor } from "../SetProperty.tsx";
import { clickPlace, FloatingForm } from "../workspace/ask.tsx";
import type { HistoryEdits } from "./edits.ts";

type Match = ((n: NoteRecord) => boolean) | null;

export function HistoryForms({ vault, cursor, edits, match }: { vault: Vault; cursor: Cursor; edits: HistoryEdits; match: Match }) {
  return <>
    {edits.shifting && <ShiftForm key={edits.shifting.paths.join("\n")} vault={vault} edits={edits} match={match} given={edits.shifting} />}
    {edits.recording && vault.get(edits.recording.path) && <RecordForm key={edits.recording.path + edits.recording.key} vault={vault} cursor={cursor} edits={edits} path={edits.recording.path} own={edits.recording.key} />}
    {edits.anchoring && vault.get(edits.anchoring) && <AnchorForm key={edits.anchoring} vault={vault} edits={edits} path={edits.anchoring} />}
    {edits.bookmarksOpen && <BookmarksForm vault={vault} cursor={cursor} edits={edits} />}
  </>;
}

/** Buttons of the date pickers in a form mustn't send it. */
const quiet = (e: React.MouseEvent) => { const b = (e.target as Element).closest("button"); if (b && b.getAttribute("type") !== "submit") e.preventDefault(); };

function ShiftForm({ vault, edits, match, given }: { vault: Vault; edits: HistoryEdits; match: Match; given: { paths: string[]; only?: string[] } }) {
  const [{ at, doc }] = useState(clickPlace);
  const [scope, setScope] = useState<"given" | "filter">(given.paths.length ? "given" : "filter");
  const [n, setN] = useState("1"), [unit, setUnit] = useState<OffsetUnit>("year"), [way, setWay] = useState<1 | -1>(1);
  const [dates, setDates] = useState(true), [dated, setDated] = useState(false), [parts, setParts] = useState(false);
  const count = /^\d+$/.test(n.trim()) ? Number(n) : NaN, offset = { n: way * count, unit };
  const filtered = useMemo(() => [...vault.notes.values()].filter((x) => match && match(x)).map((x) => x.path), [vault, vault.version, match]);
  const only = useMemo(() => (given.only && scope === "given" ? new Set(given.only) : undefined), [given, scope]);
  const paths = scope === "given" ? given.paths : filtered;
  const plan = useMemo(() => (count > 0 ? shiftDates(vault, paths, offset, only ? { dates: true, dated: true, only } : { dates, dated, parts }) : null), [vault, vault.version, paths, count, unit, way, dates, dated, parts, only]);   // eslint-disable-line react-hooks/exhaustive-deps
  const close = () => edits.setShifting(null);
  const what = paths.length === 1 ? vault.get(paths[0])?.title ?? "" : `${paths.length} notes`;
  return (
    <FloatingForm at={at} doc={doc} label="Shift dates" testid="shift-dates" onCancel={close} onOutside={close}
      onSubmit={() => { if (!plan?.mutations.length) return; close(); void edits.move(`Shift the dates of ${plan.notes === 1 ? vault.get((plan.mutations[0] as { path: string }).path)!.title : `${plan.notes} notes`} ${offsetWords(offset)}`, plan.mutations); }}>
      <h3>Shift dates of {only ? "the selection" : scope === "filter" ? "what the filter shows" : what}</h3>
      {match && given.paths.length > 0 && <label className="opt">Which <select value={scope} aria-label="Which notes" onChange={(e) => setScope(e.target.value as "given")}>
        <option value="given">{given.paths.length === 1 ? "this note" : "the selected ones"}</option><option value="filter">everything the filter shows ({filtered.length})</option></select></label>}
      {!match && !given.paths.length && <p className="hint">Select notes on the timeline, or set a filter, to say which dates to shift.</p>}
      <div className="row shift-by">
        <input className="num" value={n} data-autofocus aria-label="How many" inputMode="numeric" onChange={(e) => {
          // "-50 years" typed in one go
          const t = e.target.value, o = /[^\d\s]/.test(t) ? parseOffset(t) : null;
          if (o && /[a-z]/i.test(t)) { setN(String(Math.abs(o.n))); setUnit(o.unit); setWay(o.n < 0 ? -1 : 1); } else { if (/^\s*[-−]/.test(t)) setWay(-1); setN(t.replace(/^\s*[-−+]/, "")); }
        }} data-testid="shift-n" />
        <select value={unit} aria-label="Unit" onChange={(e) => setUnit(e.target.value as OffsetUnit)} data-testid="shift-unit">{(["day", "week", "month", "year"] as const).map((u) => <option key={u} value={u}>{u}{count === 1 ? "" : "s"}</option>)}</select>
        <select value={way} aria-label="Direction" onChange={(e) => setWay(Number(e.target.value) as 1)} data-testid="shift-way"><option value={-1}>earlier</option><option value={1}>later</option></select>
      </div>
      {!only && <>
        <label className="chk"><input type="checkbox" checked={dates} onChange={(e) => setDates(e.target.checked)} /> Start and end</label>
        <label className="chk" title="ruler@1012, population@1040…"><input type="checkbox" checked={dated} onChange={(e) => setDated(e.target.checked)} data-testid="shift-dated" /> Dated values of its properties</label>
        <label className="chk"><input type="checkbox" checked={parts} onChange={(e) => setParts(e.target.checked)} data-testid="shift-parts" /> Its parts: a war's battles</label>
      </>}
      <div className="muted small" data-testid="shift-count">{!plan ? "Say how far." : plan.keys ? `${plan.notes} note${plan.notes === 1 ? "" : "s"}, ${plan.keys} date${plan.keys === 1 ? "" : "s"}` : "Nothing with a date to shift."}</div>
      {!!plan?.clashes.length && <div className="hint">Two values would land on one date, so these stay as they are: {plan.clashes.join(", ")}.</div>}
      <div className="modal-buttons"><button type="button" onClick={close}>Cancel</button><button type="submit" className="primary" disabled={!plan?.mutations.length} data-testid="shift-ok">Shift</button></div>
    </FloatingForm>
  );
}

/** Another value from a date on: `ruler@1012`. Also edits one that is there. */
function RecordForm({ vault, cursor, edits, path, own }: { vault: Vault; cursor: Cursor; edits: HistoryEdits; path: string; own?: string }) {
  const [{ at, doc }] = useState(clickPlace);
  const note = vault.get(path)!, cal = vault.time.noteTime(note).calendar;
  const [prop, setProp] = useState(own ? own.slice(0, own.indexOf("@")) : "");
  const [date, setDate] = useState(own ? own.slice(own.indexOf("@") + 1) : vault.calendars.fc(Math.floor(cursor ?? vault.present() ?? 0), "day", cal));
  const [value, setValue] = useState<unknown>(own ? note.data[own] : undefined);
  const [problem, setProblem] = useState("");
  // those meant to change with time first, then what the note has, then the rest
  const fields = useMemo(() => {
    const all = vault.schemas.resolve(note.type)?.fields ?? [], skip = new Set(["type", "aliases", "tags", "secret"]);
    const keys = [...all.filter((f) => f.temporal).map((f) => f.name), ...Object.keys(note.data).filter((k) => !k.includes("@") && !/^(fc-|date-precision)/.test(k)), ...all.map((f) => f.name)];
    return [...new Set(keys)].filter((k) => !skip.has(k));
  }, [vault, note]);
  const k = prop.trim(), field = k ? fieldFor(vault, [note], k) : undefined, empty = value === undefined || value === null || value === "" || (Array.isArray(value) && !value.length);
  const close = () => edits.setRecording(null);
  const save = () => {
    const r = vault.calendars.parse(date.trim(), cal), key = `${k}@${date.trim()}`;
    if (!k) return setProblem("Say what changed.");
    if (/[:#@]/.test(k)) return setProblem("A property's name can't contain : # or @.");
    if ("error" in r) return setProblem(r.error);
    if (empty) return setProblem("Give it its new value.");
    if (key !== own && key in note.data) return setProblem(`It has a value from ${date.trim()} already.`);
    close();
    const ms: Mutation[] = [...(own && own !== key ? [{ kind: "deleteProperty" as const, path, key: own }] : []), { kind: "setProperty", path, key, value }];
    void edits.run(own ? `Change ${own} of ${note.title}` : `${note.title}: ${fieldName(vault, note.type, k)} from ${vault.calendars.format(r.from, r.precision, cal)}`, ms);
  };
  return (
    <FloatingForm at={at} doc={doc} label="Record a change" testid="record-form" onCancel={close} onOutside={() => { if (empty || own) close(); }} onSubmit={save}>
      <div onClick={quiet} className="form-fields">
        <h3>{own ? "Edit a change" : "Record a change"} of {note.title}</h3>
        <div className="prop-row"><label>What</label><select value={fields.includes(k) || !k ? k : "\0"} disabled={!!own} aria-label="What changed" data-autofocus={own ? undefined : true} data-testid="record-prop" onChange={(e) => { setProp(e.target.value); setValue(undefined); setProblem(""); }}>
          <option value="">what changed…</option>{!fields.includes(k) && k && <option value={"\0"}>{fieldName(vault, note.type, k)}</option>}{fields.map((f) => <option key={f} value={f}>{fieldName(vault, note.type, f)}</option>)}</select></div>
        {k && <div className="prop-row"><label>New value</label><div className="prop-input" data-testid="record-value"><PropertyInput key={k} vault={vault} note={note} k={`${k}@`} value={value} field={field} cursor={cursor} disabled={false} ghost={empty} onSet={(_, v) => { setValue(v ?? undefined); setProblem(""); }} onDelete={() => setValue(undefined)} /></div></div>}
        <div className="prop-row"><label>From</label><div className="prop-input"><DateInput vault={vault} k="From" value={date} cal={cal} cursor={cursor} onCommit={(t) => { setDate(t); setProblem(""); }} /></div></div>
      </div>
      {problem && <div className="hint" role="alert">{problem}</div>}
      <div className="modal-buttons"><button type="button" onClick={close}>Cancel</button><button type="submit" className="primary" data-testid="record-ok">{own ? "Save" : "Record"}</button></div>
    </FloatingForm>
  );
}

/** A date worked out from another note's: "three weeks after the battle". */
function AnchorForm({ vault, edits, path }: { vault: Vault; edits: HistoryEdits; path: string }) {
  const [{ at, doc }] = useState(clickPlace);
  const note = vault.get(path)!, was = parseAnchor(note.data[ANCHOR]), t = vault.time.noteTime(note);
  const [link, setLink] = useState<unknown>(was ? `[[${was.link}]]` : undefined);
  const [edge, setEdge] = useState<"start" | "end">(was?.edge ?? "end");
  const [n, setN] = useState(String(Math.abs(was?.offset.n ?? 0))), [unit, setUnit] = useState<OffsetUnit>(was?.offset.unit ?? "week"), [way, setWay] = useState<1 | -1>((was?.offset.n ?? 0) < 0 ? -1 : 1);
  const target = typeof link === "string" ? /\[\[([^\]|#^]+)/.exec(link)?.[1].trim() : undefined, count = /^\d+$/.test(n.trim()) ? Number(n) : NaN;
  const a = target && Number.isFinite(count) ? { link: target, edge, offset: { n: count ? way * count : 0, unit } } : null;
  const p = target ? vault.resolve(target) : undefined, value = a ? anchorDate(vault, note, a) : undefined, r = value ? vault.calendars.parse(value, t.calendar) : null;
  const close = () => edits.setAnchoring(null);
  const problem = !target ? "" : !p ? "There is no such note." : p === path ? "A note can't be dated from itself." : a && !value ? `${vault.get(p)!.title} has no ${edge} date.` : "";
  const save = () => {
    if (!a || !value || !r || "error" in r) return;
    close();
    void edits.move(`Date ${note.title} from ${target}`, [
      { kind: "setProperty", path, key: startKeyOf(note), value }, { kind: "setProperty", path, key: ANCHOR, value: anchorText(a) },
      ...(t.start && t.end ? [{ kind: "setProperty" as const, path, key: "fc-end", value: moveDate(vault.calendars, t.end, offsetFor(t.end, r.from - t.start.from)) }] : []),
    ]);
  };
  return (
    <FloatingForm at={at} doc={doc} label="Relative to another note" testid="anchor-form" onCancel={close} onOutside={() => { if (!target) close(); }} onSubmit={save}>
      <div onClick={quiet} className="form-fields">
        <h3>Date {note.title} from another note</h3>
        <div className="row shift-by">
          <input className="num" value={n} aria-label="How many" inputMode="numeric" onChange={(e) => setN(e.target.value)} data-testid="anchor-n" />
          <select value={unit} aria-label="Unit" onChange={(e) => setUnit(e.target.value as OffsetUnit)}>{(["day", "week", "month", "year"] as const).map((u) => <option key={u} value={u}>{u}{count === 1 ? "" : "s"}</option>)}</select>
          <select value={way} aria-label="Before or after" onChange={(e) => setWay(Number(e.target.value) as 1)}><option value={1}>after</option><option value={-1}>before</option></select>
          <select value={edge} aria-label="Start or end" onChange={(e) => setEdge(e.target.value as "start")} data-testid="anchor-edge"><option value="start">the start of</option><option value="end">the end of</option></select>
        </div>
        <div className="prop-input" data-testid="anchor-link"><LinkInput vault={vault} from={path} k="Relative to" value={link} placeholder="a battle, a reign…" onSet={(v) => setLink(v ?? undefined)} /></div>
      </div>
      <div className="muted small" data-testid="anchor-date">{r && !("error" in r) && !problem ? <>Its date: <b>{vault.calendars.format(r.from, r.precision, t.calendar)}</b>. If {vault.get(p!)!.title} gets another date, you're asked whether this moves too.</> : "The date is written as usual; when the other note moves, you're asked whether this one should too."}</div>
      {problem && <div className="hint" role="alert">{problem}</div>}
      <div className="modal-buttons"><button type="button" onClick={close}>Cancel</button><button type="submit" className="primary" disabled={!a || !value || !!problem} data-testid="anchor-ok">Set the date</button></div>
    </FloatingForm>
  );
}

function BookmarksForm({ vault, cursor, edits }: { vault: Vault; cursor: Cursor; edits: HistoryEdits }) {
  const [{ at, doc }] = useState(clickPlace);
  const list = Object.entries(vault.config.bookmarks), close = () => edits.setBookmarksOpen(false);
  const [problem, setProblem] = useState("");
  const change = (name: string, to: { name: string; date: string } | null) => {
    const bad = to && (!to.name ? "A bookmark needs a name." : edits.nameProblem(to.name, name)), r = to && vault.calendars.parse(to.date);
    if (bad || (r && "error" in r)) { setProblem(bad || (r as { error: string }).error); return; }
    setProblem("");
    void edits.changeBookmark(name, to);
  };
  return (
    <FloatingForm at={at} doc={doc} label="Bookmarks" testid="bookmarks-form" onCancel={close} onOutside={close} onSubmit={() => {}}>
      <div onClick={quiet} className="form-fields">
        <h3>Bookmarks</h3>
        {!list.length && <p className="muted">None yet. Bookmark a date to come back to it from the time bar, the timeline and the command list.</p>}
        {list.map(([name, date]) => (
          <div key={name} className="row bookmark-row" data-testid="bookmark-row">
            <input defaultValue={name} aria-label={`Name of ${name}`} onBlur={(e) => { const v = e.target.value.trim(); if (v !== name) { if (!v || edits.nameProblem(v, name)) e.target.value = name; change(name, { name: v, date: String(date) }); } }} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); } }} />
            <DateInput vault={vault} k={`Date of ${name}`} value={String(date)} cal={vault.calendars.default} cursor={cursor} onCommit={(t) => change(name, { name, date: t.trim() })} />
            <button type="button" className="icon" title={`Remove ${name}`} aria-label={`Remove ${name}`} onClick={() => change(name, null)}>×</button>
          </div>
        ))}
        {problem && <div className="hint" role="alert">{problem}</div>}
      </div>
      <div className="modal-buttons">
        <button type="button" disabled={cursor === null} title={cursor === null ? "Go to a date first" : undefined} onClick={() => { close(); void edits.addBookmark(cursor!); }}>Bookmark {cursor === null ? "the current date" : vault.calendars.format(Math.floor(cursor))}…</button>
        <button type="button" className="primary" onClick={close} data-autofocus>Done</button>
      </div>
    </FloatingForm>
  );
}
