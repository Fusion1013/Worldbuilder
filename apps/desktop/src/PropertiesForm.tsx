import { useEffect, useMemo, useState } from "react";
import { parse as parseYaml, stringify } from "yaml";
import type { Cursor, FieldDef, Hint, Mutation, NoteRecord, Vault } from "@worldbuilder/core";
import { Popover } from "./FilterBar.tsx";

interface Props {
  vault: Vault;
  version: number;
  note: NoteRecord;
  /** Time cursor: dated properties show their value then. */
  cursor: Cursor;
  onSet: (key: string, value: unknown) => void;
  onDelete: (key: string) => void;
  run: (label: string, ms: Mutation[]) => Promise<boolean>;
}

const DATE_KEYS = new Set(["fc-date", "fc-start", "fc-end"]);

export function valueToText(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return stringify(v, { collectionStyle: "flow", flowCollectionPadding: false }).trim();
}

/** Text typed in the form -> YAML value. Text stays text if the property was text, or if it's a [[link]]. */
export function textToValue(text: string, previous: unknown): unknown {
  if (typeof previous === "string" || /^\s*\[\[/.test(text)) return text;
  if (text.trim() === "") return null;
  try { return parseYaml(text); } catch { return text; }
}

const linkName = (v: unknown) => (typeof v === "string" ? /\[\[([^\]|#^]+)/.exec(v)?.[1].trim() ?? v.trim() : "");
const asLink = (s: string) => { const t = s.trim(); return !t ? "" : /^\[\[.*\]\]$/.test(t) ? t : `[[${t}]]`; };

/** Typed value from a field's widget text. */
function fieldValue(f: FieldDef, text: string, previous: unknown): unknown {
  const t = text.trim();
  if (t === "") return null;
  switch (f.type) {
    case "number": { const n = Number(t.replace(/[,_ ]/g, "")); return Number.isFinite(n) ? n : text; }
    case "link": return asLink(t);
    case "enum": return t;
    case "text": case "date": case "image": case "shape": return typeof previous === "number" && /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : text;
    default: return textToValue(text, previous);
  }
}

interface RowExtras {
  /** Shown before the remove button (history popover). */
  extra?: React.ReactNode;
  /** Notes under the field: value at the cursor, the date in words. */
  notes?: React.ReactNode[];
  label?: string;
  /** GM-only through the config's secret-properties. */
  gm?: boolean;
  /** Write text as text, never as a number (dates). */
  asText?: boolean;
}

function TextRow({ k, value, disabled, field, hints, suggest, onSet, onDelete, ghost, extra, notes, label, asText, gm }: {
  k: string; value: unknown; disabled: boolean; field?: FieldDef; hints: Hint[]; suggest?: string; ghost?: boolean;
  onSet: Props["onSet"]; onDelete: Props["onDelete"];
} & RowExtras) {
  const shown = field?.type === "link" ? linkName(value) : valueToText(value);
  const [draft, setDraft] = useState(shown);
  useEffect(() => setDraft(shown), [shown]);
  const commit = () => {
    if (draft === shown) return;
    if (ghost && !draft.trim()) return;
    if (asText) { onSet(k, draft.trim() === "" ? null : draft.trim()); return; }
    onSet(k, field ? fieldValue(field, draft, value) : textToValue(draft, value));
  };
  const input = field?.type === "enum"
    ? (
      <select value={String(value ?? "")} disabled={disabled} aria-label={k} onChange={(e) => onSet(k, e.target.value || null)}>
        <option value="">—</option>
        {value !== undefined && value !== null && value !== "" && !field.values?.includes(String(value)) && <option value={String(value)}>{String(value)}</option>}
        {field.values?.map((v) => <option key={v} value={v}>{v}</option>)}
      </select>
    )
    : field?.type === "bool"
      ? <input type="checkbox" checked={value === true} disabled={disabled} aria-label={k} onChange={(e) => onSet(k, e.target.checked)} />
      : (
        <input value={draft} disabled={disabled} aria-label={k} list={suggest} inputMode={field?.type === "number" ? "decimal" : undefined}
          placeholder={ghost ? (field?.type === "link" ? `link to ${field.target?.join(" or ") ?? "a note"}` : field?.type ?? "") : undefined}
          onChange={(e) => setDraft(e.target.value)} onBlur={commit}
          onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); if (e.key === "Escape") setDraft(shown); }} />
      );
  return (
    <>
      <div className={"prop-row" + (ghost ? " ghost" : "") + (hints.length ? " has-hint" : "")}>
        <label title={field?.relation ? `${k} (${field.relation})` : label ? `${k} (${label})` : k}>{k}{label && <span className="rel-label">{label}</span>}{(field?.secret || gm) && <span className="gm" title={field?.secret ? "GM-only field" : "GM-only: listed in secret-properties in the config"}>GM</span>}</label>
        <div className="prop-input">{input}{extra}</div>
        {ghost ? <span /> : <button className="icon" title={`Remove ${k}`} disabled={disabled} onClick={() => onDelete(k)}>×</button>}
      </div>
      {notes?.map((n, i) => <div key={"n" + i} className="hint info">{n}</div>)}
      {hints.map((h, i) => <div key={i} className="hint">{h.message}</div>)}
    </>
  );
}

/**
 * Dated values of one property (`ruler@1012`, `ruler@1038-04-02`) as a small table:
 * change a date (renames the key), change a value, add or remove one. One undo step each.
 */
function HistoryPopover({ vault, note, base, field, disabled, run, cursor }: {
  vault: Vault; note: NoteRecord; base: string; field?: FieldDef; disabled: boolean; run: Props["run"]; cursor: Cursor;
}) {
  const dated = vault.time.noteTime(note).changes.get(base) ?? [];
  const [newDate, setNewDate] = useState("");
  const [newVal, setNewVal] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const cal = vault.time.noteTime(note).calendar;
  const toValue = (text: string, prev: unknown) => (field ? fieldValue(field, text, prev) : textToValue(text, prev));
  const checkDate = (d: string) => { const r = vault.calendars.parse(d.trim(), cal); return "error" in r ? r.error : null; };
  const rename = async (oldKey: string, value: unknown, d: string) => {
    const e = checkDate(d);
    if (e) { setErr(e); return; }
    const key = `${base}@${d.trim()}`;
    if (key === oldKey) return;
    if (key in note.data) { setErr(`${key} already exists`); return; }
    setErr(null);
    await run(`Change date of ${base} in ${note.title}`, [{ kind: "deleteProperty", path: note.path, key: oldKey }, { kind: "setProperty", path: note.path, key, value }]);
  };
  const add = async () => {
    const e = checkDate(newDate);
    if (e) { setErr(e); return; }
    const key = `${base}@${newDate.trim()}`;
    if (key in note.data) { setErr(`${key} already exists`); return; }
    setErr(null);
    if (await run(`Add ${key} to ${note.title}`, [{ kind: "setProperty", path: note.path, key, value: toValue(newVal, typeof note.data[base] === "string" ? "" : undefined) }])) { setNewDate(""); setNewVal(""); }
  };
  const nowKey = vault.time.effectiveKey(note, base, cursor);
  return (
    <Popover label={<span title={`${dated.length} dated value${dated.length === 1 ? "" : "s"} of ${base}`}>⏱ {dated.length}</span>} active={dated.length > 0} wide>
      <div className="history-pop">
        <div className="muted">Dated values of <b>{base}</b> in {cal.name}. The latest one on or before a date applies then{field?.temporal === "linear" ? "; numbers change gradually in between" : ""}. The plain value (no date) is what timeless views show.</div>
        <table>
          <thead><tr><th>From</th><th>Value</th><th /></tr></thead>
          <tbody>
            {dated.map((dv) => (
              <HistoryRow key={dv.key} k={dv.key} date={dv.key.slice(base.length + 1)} value={note.data[dv.key]} now={dv.key === nowKey} disabled={disabled}
                words={vault.calendars.format(dv.day, dv.precision, cal)}
                onDate={(d) => void rename(dv.key, note.data[dv.key], d)}
                onValue={(t) => void run(`Set ${dv.key} of ${note.title}`, [{ kind: "setProperty", path: note.path, key: dv.key, value: toValue(t, note.data[dv.key]) }])}
                onDelete={() => void run(`Remove ${dv.key} from ${note.title}`, [{ kind: "deleteProperty", path: note.path, key: dv.key }])} />
            ))}
            {!disabled && (
              <tr>
                <td><input value={newDate} placeholder="1038-04" aria-label={`New date for ${base}`} onChange={(e) => setNewDate(e.target.value)} /></td>
                <td><input value={newVal} placeholder="value" aria-label={`New value for ${base}`} onChange={(e) => setNewVal(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void add()} /></td>
                <td><button className="icon" title="Add dated value" onClick={() => void add()} disabled={!newDate.trim()}>+</button></td>
              </tr>
            )}
          </tbody>
        </table>
        {err && <div className="banner error slim">{err}</div>}
      </div>
    </Popover>
  );
}

function HistoryRow({ k, date, value, words, now, disabled, onDate, onValue, onDelete }: {
  k: string; date: string; value: unknown; words: string; now: boolean; disabled: boolean;
  onDate: (d: string) => void; onValue: (t: string) => void; onDelete: () => void;
}) {
  const [d, setD] = useState(date);
  const [v, setV] = useState(valueToText(value));
  useEffect(() => setD(date), [date]);
  useEffect(() => setV(valueToText(value)), [value]);
  return (
    <tr className={now ? "now" : ""} title={now ? "In force at the time cursor" : undefined}>
      <td><input value={d} disabled={disabled} aria-label={`Date of ${k}`} title={words} onChange={(e) => setD(e.target.value)} onBlur={() => d !== date && onDate(d)} onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()} /></td>
      <td><input value={v} disabled={disabled} aria-label={`Value of ${k}`} onChange={(e) => setV(e.target.value)} onBlur={() => v !== valueToText(value) && onValue(v)} onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()} /></td>
      <td><button className="icon" disabled={disabled} title={`Remove ${k}`} onClick={onDelete}>×</button></td>
    </tr>
  );
}

function LinksRow({ k, value, disabled, field, hints, suggest, onSet, onDelete, ghost }: {
  k: string; value: unknown; disabled: boolean; field: FieldDef; hints: Hint[]; suggest?: string; ghost?: boolean;
  onSet: Props["onSet"]; onDelete: Props["onDelete"];
}) {
  const list = (Array.isArray(value) ? value : value === null || value === undefined || value === "" ? [] : [value]).map(String);
  const [add, setAdd] = useState("");
  const commitAdd = () => { const l = asLink(add); if (l) onSet(k, [...list, l]); setAdd(""); };
  return (
    <>
      <div className={"prop-row" + (ghost ? " ghost" : "") + (hints.length ? " has-hint" : "")}>
        <label title={field.relation ? `${k} (${field.relation})` : k}>{k}{field.secret && <span className="gm">GM</span>}</label>
        <div className="link-chips">
          {list.map((l, i) => (
            <span key={i} className="link-chip">{linkName(l)}
              {!disabled && <button className="x" title="Remove" onClick={() => { const next = list.filter((_, j) => j !== i); next.length ? onSet(k, next) : onDelete(k); }}>×</button>}
            </span>
          ))}
          {!disabled && <input value={add} list={suggest} placeholder="add…" aria-label={`Add to ${k}`} onChange={(e) => setAdd(e.target.value)}
            onBlur={() => add.trim() && commitAdd()} onKeyDown={(e) => { if (e.key === "Enter") commitAdd(); }} />}
        </div>
        {ghost ? <span /> : <button className="icon" title={`Remove ${k}`} disabled={disabled} onClick={() => onDelete(k)}>×</button>}
      </div>
      {hints.map((h, i) => <div key={i} className="hint">{h.message}</div>)}
    </>
  );
}

export function PropertiesForm({ vault, version, note, cursor, onSet, onDelete, run }: Props) {
  const [newKey, setNewKey] = useState("");
  const [newVal, setNewVal] = useState("");
  const disabled = note.errors.length > 0;
  const schema = vault.schemas.resolve(note.type);
  const hints = useMemo(() => vault.hints(note), [vault, version, note]);
  const fields = schema?.fields ?? [];
  const fieldNames = new Set(fields.map((f) => f.name));
  // link suggestions per field target: notes whose type fits
  const suggestions = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const f of fields) {
      if (f.type !== "link" && f.type !== "links") continue;
      const id = "wb-sug-" + f.name.replace(/\W/g, "_");
      m.set(id, [...vault.notes.values()].filter((n) => !f.target?.length || f.target.some((t) => vault.schemas.isA(n.type, t))).map((n) => n.title).sort().slice(0, 500));
    }
    return m;
  }, [vault, version, note.type]);
  const add = () => {
    const k = newKey.trim();
    if (!k || k in note.data) return;
    const f = fields.find((x) => x.name === k);
    onSet(k, f ? fieldValue(f, newVal, undefined) : textToValue(newVal, undefined));
    setNewKey(""); setNewVal("");
  };
  const hintsFor = (k: string) => hints.filter((h) => h.key === k);
  const nt = vault.time.noteTime(note);
  const datedBases = [...nt.changes.keys()];
  const datesLabels = schema?.dates;
  const row = (k: string, f: FieldDef | undefined, ghost = false) => {
    const sid = f && (f.type === "link" || f.type === "links") ? "wb-sug-" + f.name.replace(/\W/g, "_") : undefined;
    const common = { k, value: note.data[k], disabled, hints: hintsFor(k), suggest: sid, onSet, onDelete, ghost };
    const extras: RowExtras = { notes: [] };
    // dates: checked against the note's calendar, written as text, shown in words
    if (DATE_KEYS.has(k) || f?.type === "date") {
      extras.asText = true;
      if (k === "fc-date" || k === "fc-start") extras.label = datesLabels?.start;
      if (k === "fc-end") extras.label = datesLabels?.end;
      const v = note.data[k];
      if (v !== undefined && v !== null && v !== "") {
        const r = vault.calendars.parse(v, nt.calendar, note.data["date-precision"] === "approximate");
        if ("error" in r) extras.notes!.push(<span className="bad-text">{r.recurring ? "A repeating date (Calendarium); not on the timeline" : r.error}</span>);
        else extras.notes!.push(<>{r.approximate ? "c. " : ""}{nt.calendar.formatLong(r.parsed.date, r.precision)}{nt.calendar !== vault.calendars.default ? ` (${nt.calendar.name})` : ""}</>);
        if (typeof v === "number" && !disabled) extras.notes!.push(<>Calendarium reads a bare number as a repeating date. <button className="linkish" onClick={() => onSet(k, String(v).padStart(4, "0"))}>Write "{String(v).padStart(4, "0")}"</button></>);
      }
    }
    // dated values: a history popover, and the value in force at the cursor
    if (datedBases.includes(k) || (f?.temporal && !ghost)) {
      extras.extra = <HistoryPopover vault={vault} note={note} base={k} field={f} disabled={disabled} run={run} cursor={cursor} />;
      if (cursor !== null && datedBases.includes(k)) {
        const now = vault.time.valueAt(note, k, cursor);
        const text = now === undefined ? "unknown (before its first dated value)" : typeof now === "number" && !Number.isInteger(now) ? String(Math.round(now)) : valueToText(now);
        if (now === undefined || valueToText(now) !== valueToText(note.data[k])) extras.notes!.push(<>On {vault.calendars.format(Math.floor(cursor))}: <b>{f?.type === "link" ? linkName(text) || text : text}</b></>);
      }
    }
    if (vault.config.secretProperties.includes(k.split("@")[0])) extras.gm = true;
    return f?.type === "links" ? <LinksRow key={k} {...common} field={f} /> : <TextRow key={k} {...common} field={f} {...extras} />;
  };
  // `key@date` rows are folded into their property's history popover
  const isFolded = (k: string) => { const at = k.indexOf("@"); return at > 0 && datedBases.includes(k.slice(0, at)); };
  const keys = Object.keys(note.data).filter((k) => !isFolded(k));
  const onlyDated = datedBases.filter((b) => !(b in note.data));
  return (
    <section className="props">
      <h3>Properties{schema && <span className="schema-name" title={`From _worldbuilder/types/${note.type}.yaml${schema.chain.length > 1 ? " (" + schema.chain.join(" → ") + ")" : ""}`}> · {schema.name}</span>}</h3>
      {disabled && (
        <div className="banner error">
          The properties block can't be read, so it can't be edited here: {note.errors[0]}. Fix it in the text below or in Obsidian.
        </div>
      )}
      {note.placeError && <div className="banner warn">{note.placeError}</div>}
      {keys.map((k) => row(k, fields.find((f) => f.name === k)))}
      {onlyDated.map((b) => row(b, fields.find((f) => f.name === b)))}
      {!disabled && fields.filter((f) => !(f.name in note.data) && !onlyDated.includes(f.name) && f.type !== "coords").map((f) => row(f.name, f, true))}
      {!disabled && datesLabels?.start && !("fc-date" in note.data) && !("fc-start" in note.data) && row("fc-date", undefined, true)}
      {!disabled && datesLabels?.end && !("fc-end" in note.data) && row("fc-end", undefined, true)}
      {!disabled && (
        <div className="prop-row add">
          <input placeholder="new property" value={newKey} onChange={(e) => setNewKey(e.target.value)} aria-label="New property name" list="wb-prop-keys" />
          <input placeholder="value" value={newVal} onChange={(e) => setNewVal(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} aria-label="New property value" />
          <button className="icon" title="Add property" onClick={add}>+</button>
        </div>
      )}
      <datalist id="wb-prop-keys">{[...fieldNames].filter((k) => !(k in note.data)).map((k) => <option key={k} value={k} />)}</datalist>
      {[...suggestions].map(([id, titles]) => <datalist key={id} id={id}>{titles.map((t) => <option key={t} value={t} />)}</datalist>)}
    </section>
  );
}
