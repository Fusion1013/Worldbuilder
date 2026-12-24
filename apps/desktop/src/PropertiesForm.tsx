import { useEffect, useMemo, useRef, useState } from "react";
import { parse as parseYaml, stringify } from "yaml";
import { SeasonTable, seasonTableKey } from "./SeasonTable.tsx";
import { nextLabel, spanLabel as spanLabelOf, useFastPlay } from "./timeui.ts";
import { ANCHOR, anchorDate, offsetWords, parseAnchor, spanLength, startKeyOf, hasSpeakers, LANGUAGES, NAMES, NOT_SPOKEN_IN, parseSpeech, SPOKEN_IN, compileWhere, describeRecurring, expectedOf, parseBox, FOUND_IN, formatArea, isPortal, NOT_FOUND_IN, parseRecurring, placedSky, placedSkyIssue, providedKeys, rangeOf, rangeRegions, SEASONAL, WEATHER, skyChoices, splitClause, newTypeMutations } from "@worldbuilder/core";
import type { Cursor, FieldDef, Hint, Mutation, NoteRecord, Vault } from "@worldbuilder/core";
import { Popover } from "./FilterBar.tsx";
import { OpensPicker, portalText } from "./planes/Portals.tsx";
import { NamesInput } from "./language/PlaceLanguages.tsx";
import { SpeaksInput } from "./language/People.tsx";
import { SpokenInput } from "./language/Spoken.tsx";
import { TypeInput } from "./TypePicker.tsx";
import { hasLink } from "./LinkedText.tsx";
import { MenuButton, type MenuItem } from "./workspace/Menu.tsx";
import { AddField, type Addable } from "./AddField.tsx";
import { fieldName, fieldTip } from "./fieldnames.ts";
import { useWs } from "./workspace/store.ts";
import { asLink, ChipList, BoundsInput, CoordsInput, DateInput, ImageInput, LinkChips, LinkInput, linkName, NumberInput, LinkTextInput, TextInput } from "./PropertyInputs.tsx";

interface Props {
  vault: Vault;
  version: number;
  note: NoteRecord;
  /** Time cursor: dated properties show their value then. */
  cursor: Cursor;
  onSet: (key: string, value: unknown) => void;
  onDelete: (key: string) => void;
  run: (label: string, ms: Mutation[]) => Promise<boolean>;
  /** The map's space: a found-in's range is measured there. */
  mapSpace?: string;
  /** Distribution notes whose ranges are drawn on the map. */
  ranges?: string[];
  onRanges?: (paths: string[]) => void;
  /** "Pick from map": add a clause built from a clicked locality to this where field. */
  onPickWhere?: (key: string) => void;
  /** Open a linked note (link fields and chips). */
  onOpen?: (path: string) => void;
  /** Make the note a broken link leads to. */
  onCreate?: (target: string) => void;
}

const DATE_KEYS = new Set(["fc-date", "fc-start", "fc-end"]);

export function valueToText(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return stringify(v, { collectionStyle: "flow", flowCollectionPadding: false }).trim();
}

/** A [[wiki link]] at the start of the text, not a nested YAML list like `[[0, 0], [328, 328]]`. */
export function startsWithLink(text: string): boolean {
  const m = /^\s*\[\[([^[\]]+)\]\]/.exec(text);
  return !!m && !/^[\s\d.,+-]*$/.test(m[1]);
}

/** A flow list or map typed as text (`[[0, 0], [10, 10]]`, `{a: 1}`), parsed; else undefined. */
export function flowCollection(text: string): unknown[] | Record<string, unknown> | undefined {
  const t = text.trim();
  if (!/^[[{]/.test(t) || startsWithLink(t)) return undefined;
  try { const v = parseYaml(t); return v !== null && typeof v === "object" ? v : undefined; } catch { return undefined; }
}

/**
 * Text typed in the form -> YAML value. Text stays text if the property was text, or if it's a [[link]],
 * except that a list or map typed in brackets (`[[0, 0], [328, 328]]`) is always written as one.
 */
export function textToValue(text: string, previous: unknown): unknown {
  const coll = flowCollection(text);
  if (coll !== undefined) return coll;
  if (typeof previous === "string" || startsWithLink(text)) return text;
  if (text.trim() === "") return null;
  try { return parseYaml(text); } catch { return text; }
}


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
  /** GM-only through the config's secret-properties. */
  gm?: boolean;
  /** Write text as text, never as a number (dates). */
  asText?: boolean;
}

/** What the form edits a value with: from the schema's field type, else from the key and the value. */
type Kind = "enum" | "bool" | "number" | "link" | "links" | "date" | "coords" | "image" | "tags" | "chips" | "text";

const isScalarList = (v: unknown): v is (string | number)[] => Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === "string" || typeof x === "number");
const isLinkText = (x: unknown) => typeof x === "string" && /^\s*\[\[[^\]]+\]\]\s*$/.test(x) && startsWithLink(x);

export function kindOf(k: string, f: FieldDef | undefined, value: unknown): Kind {
  const base = k.split("@")[0];
  if (f) {
    switch (f.type) {
      case "enum": case "bool": case "number": case "link": case "links": case "date": case "coords": case "image": return f.type;
      case "text": return DATE_KEYS.has(base) ? "date" : "text";
      default: return "text";
    }
  }
  if (DATE_KEYS.has(base)) return "date";
  if (base === "coords") return Array.isArray(value) && value.length >= 2 && value.every((x) => typeof x === "number") || value === undefined ? "coords" : "text";
  if (base === "tags") return value === undefined || Array.isArray(value) || typeof value === "string" ? "tags" : "text";
  if (base === "aliases" || base === "cssclasses") return value === undefined || isScalarList(value) || typeof value === "string" ? "chips" : "text";
  if (base === "image" || base === "banner" || base === "portrait") return typeof value === "string" || value === undefined ? "image" : "text";
  if (typeof value === "boolean") return "bool";
  if (typeof value === "number") return "number";
  if (isLinkText(value)) return "link";
  if (isScalarList(value)) return value.every(isLinkText) ? "links" : "chips";
  return "text";
}

/** What the row's inputs need beyond the value: the note, the time cursor. */
interface RowCtx { vault: Vault; note: NoteRecord; cursor: Cursor; onOpen?: (path: string) => void; onCreate?: (target: string) => void; run?: Props["run"] }

/** The input for one property, by its field's type, else by its name and value. Also used by the Workbench's Fill in. */
export function PropertyInput({ vault, note, k, value, field, cursor, disabled, ghost, asText, onSet, onDelete, onOpen, onCreate, run }: {
  vault: Vault; note: NoteRecord; k: string; value: unknown; field?: FieldDef; cursor: Cursor; disabled: boolean;
  /** The note doesn't have the property yet: nothing is written until there is a value. */
  ghost?: boolean; asText?: boolean;
  onSet: Props["onSet"]; onDelete: Props["onDelete"]; onOpen?: (path: string) => void; onCreate?: (target: string) => void;
  /** To make a new type and set it in one step; without it the property is just set. */
  run?: Props["run"];
}) {
  const kind = kindOf(k, field, value);
  const set = (v: unknown) => { if (ghost && (v === null || v === "" || (Array.isArray(v) && !v.length))) return; onSet(k, v); };
  const del = () => { if (!ghost) onDelete(k); };
  const commitText = (draft: string) => {
    if (ghost && !draft.trim()) return;
    if (asText || kind === "date") { set(draft.trim() === "" ? null : draft.trim()); return; }
    set(field ? fieldValue(field, draft, value) : textToValue(draft, value));
  };
  const placeholder = ghost ? (kind === "link" ? `link to ${field?.target?.join(" or ") ?? "a note"}` : field?.type ?? "") : undefined;
  const base = k.split("@")[0];
  let input: React.ReactNode;
  switch (kind) {
    case "enum":
      if (field?.multiple) {
        const on = (Array.isArray(value) ? value : value === undefined || value === null || value === "" ? [] : [value]).map(String);
        const is = (v: string) => on.some((x) => x.toLowerCase() === v.toLowerCase());
        const known = field.values ?? [];
        const toggle = (v: string) => { const next = is(v) ? on.filter((x) => x.toLowerCase() !== v.toLowerCase()) : [...on, v]; if (next.length) set(next); else del(); };
        input = (
          <div className="enum-chips" role="group" aria-label={k}>
            {[...known, ...on.filter((x) => !known.some((v) => v.toLowerCase() === x.toLowerCase()))].map((v) => (
              <button key={v} className={"chip" + (is(v) ? " active" : "")} aria-pressed={is(v)} disabled={disabled} onClick={() => toggle(v)}>{v}</button>
            ))}
            {!known.length && !on.length && <span className="muted">{field.valuesFrom === "seasons" ? "The calendar has no seasons" : "No values yet"}</span>}
          </div>
        );
        break;
      }
      input = (
        <select value={String(value ?? "")} disabled={disabled} aria-label={k} onChange={(e) => set(e.target.value || null)}>
          <option value="">—</option>
          {value !== undefined && value !== null && value !== "" && !field?.values?.includes(String(value)) && <option value={String(value)}>{String(value)}</option>}
          {field?.values?.map((v) => <option key={v} value={v}>{v}</option>)}
        </select>
      );
      break;
    case "bool":
      input = (
        <label className="bool-input">
          <input type="checkbox" checked={value === true} disabled={disabled} aria-label={k} onChange={(e) => set(e.target.checked)} />
          <span className="muted">{value === true ? "yes" : value === false ? "no" : "not set"}</span>
        </label>
      );
      break;
    case "number": input = <NumberInput k={k} value={value} disabled={disabled} placeholder={placeholder} onSet={set} />; break;
    case "link": input = <LinkInput vault={vault} from={note.path} k={k} value={value} target={field?.target} disabled={disabled} placeholder={placeholder} onSet={set} onOpen={onOpen} onCreate={onCreate} />; break;
    case "links": input = base === NAMES && field?.target?.includes("language") ? <NamesInput vault={vault} from={note.path} k={k} value={value} target={field.target} disabled={disabled} onSet={set} onDelete={del} onOpen={onOpen} /> : base === LANGUAGES && field?.target?.includes("language") && hasSpeakers(vault, note) ? <SpeaksInput vault={vault} from={note.path} k={k} value={value} target={field.target} disabled={disabled} onSet={set} onDelete={del} onOpen={onOpen} /> : base === LANGUAGES && field?.target?.includes("language") ? <SpokenInput vault={vault} from={note.path} k={k} value={value} target={field.target} disabled={disabled} onSet={set} onDelete={del} onOpen={onOpen} /> : <LinkChips vault={vault} from={note.path} k={k} value={value} target={field?.target} disabled={disabled} onSet={set} onDelete={del} onOpen={onOpen} onCreate={onCreate} />; break;
    case "date": input = <DateInput vault={vault} k={k} value={valueToText(value)} cal={vault.time.noteTime(note).calendar} cursor={cursor} disabled={disabled} placeholder={ghost ? "date" : undefined} onCommit={commitText} />; break;
    case "coords": input = <CoordsInput k={k} value={value} disabled={disabled} onSet={set} />; break;
    case "image": input = <ImageInput vault={vault} k={k} value={value} disabled={disabled} onSet={set} />; break;
    case "tags": case "chips": input = <ChipList vault={vault} k={k} value={value} disabled={disabled} tags={kind === "tags"} onSet={set} onDelete={del} />; break;
    default:
      if (k === "type" && !asText) {
        input = <TypeInput key={note.path} vault={vault} value={valueToText(value)} label={k} disabled={disabled} onSet={set}
          onNewType={(t) => { if (run) void run(`Create the ${t} type`, [...newTypeMutations(vault, t), { kind: "setProperty", path: note.path, key: k, value: t }]); else set(t); }} />;
        break;
      }
      const box = k === "bounds" && Array.isArray(value) ? parseBox(value) : null;
      if (box && box[1][0] > box[0][0] && box[1][1] > box[0][1]) { input = <BoundsInput k={k} box={box as [[number, number], [number, number]]} disabled={disabled} onSet={set} />; break; }
      if (typeof value === "string" && base !== "space" && hasLink(value)) { input = <LinkTextInput key={note.path} vault={vault} k={k} value={value} disabled={disabled} onCommit={commitText} onOpen={onOpen} />; break; }
      input = <TextInput k={k} value={valueToText(value)} disabled={disabled} placeholder={placeholder} onCommit={commitText}
        list={base === "space" ? "wb-space-list" : undefined} />;
  }
  return <>{input}</>;
}

/** Properties a note loses something with: taken out from a menu that says what, never by one click. */
const TAKE_OUT: Record<string, (vault: Vault, go: () => void) => MenuItem> = {
  type: (_v, onClick) => ({ label: "Leave it without a type", title: "It keeps its properties, but isn't listed, drawn or checked as this type any more", onClick, testid: "take-out-type" }),
  space: (v, onClick) => ({ label: "Move it to the main map", title: `Its position is then read on the ${v.defaultSpace} map`, onClick, testid: "take-out-space" }),
  coords: (_v, onClick) => ({ label: "Take it off the map", title: "The note stays, without a position. It's then listed under Unplaced", onClick, testid: "take-out-coords" }),
};

function TextRow({ ctx, k, value, disabled, field, hints, onSet, onDelete, ghost, extra, notes, asText, gm }: {
  ctx: RowCtx; k: string; value: unknown; disabled: boolean; field?: FieldDef; hints: Hint[]; ghost?: boolean;
  onSet: Props["onSet"]; onDelete: Props["onDelete"];
} & RowExtras) {
  const kind = kindOf(k, field, value);
  const input = <PropertyInput onCreate={ctx.onCreate} vault={ctx.vault} note={ctx.note} k={k} value={value} field={field} cursor={ctx.cursor} disabled={disabled} ghost={ghost} asText={asText} onSet={onSet} onDelete={onDelete} onOpen={ctx.onOpen} run={ctx.run} />;
  return (
    <>
      <div data-key={k} className={"prop-row kind-" + kind + (ghost ? " ghost" : "") + (hints.length ? " has-hint" : "")}>
        <label title={fieldTip(k, field)}>{fieldName(ctx.vault, ctx.note.type, k)}{(field?.secret || gm) && <span className="gm" title={field?.secret ? "GM-only field" : "GM-only: listed in secret-properties in the config"}>GM</span>}</label>
        <div className="prop-input">{input}{extra}</div>
        {ghost ? <span /> : k in TAKE_OUT ? (
          disabled ? <span /> : <MenuButton className="icon row-more" label="⋯" title={`More for ${fieldName(ctx.vault, ctx.note.type, k)}`} testid={`more-${k}`} items={() => [TAKE_OUT[k](ctx.vault, () => onDelete(k))]} />
        ) : <button className="icon row-x" title={`Remove ${k}`} aria-label={`Remove ${k}`} disabled={disabled} onClick={() => onDelete(k)}>×</button>}
      </div>
      {notes?.map((n, i) => <div key={"n" + i} className="hint info">{n}</div>)}
      {hints.map((h, i) => <div key={i} className="hint">{h.message}</div>)}
    </>
  );
}

/**
 * Dated values of one property (`ruler@1012`, `ruler@1038-04-02`) as a small table, edited with the
 * same inputs as the property itself: change a date (renames the key), change a value, add or remove
 * one. One undo step each.
 */
function HistoryPopover({ vault, note, base, field, disabled, run, cursor }: {
  vault: Vault; note: NoteRecord; base: string; field?: FieldDef; disabled: boolean; run: Props["run"]; cursor: Cursor;
}) {
  const dated = vault.time.noteTime(note).changes.get(base) ?? [];
  const [newDate, setNewDate] = useState("");
  const [newVal, setNewVal] = useState<unknown>(undefined);
  const [err, setErr] = useState<string | null>(null);
  const cal = vault.time.noteTime(note).calendar, name = fieldName(vault, note.type, base);
  const keyAt = (d: string, own?: string): string | null => {
    const r = vault.calendars.parse(d.trim(), cal), key = `${base}@${d.trim()}`, e = "error" in r ? r.error : key !== own && key in note.data ? `There is a value from ${d.trim()} already` : null;
    setErr(e);
    return e ? null : key;
  };
  const rename = (oldKey: string, value: unknown, d: string) => {
    const key = keyAt(d, oldKey);
    if (key && key !== oldKey) void run(`Change date of ${base} in ${note.title}`, [{ kind: "deleteProperty", path: note.path, key: oldKey }, { kind: "setProperty", path: note.path, key, value }]);
  };
  const add = async () => {
    const key = keyAt(newDate);
    if (key && await run(`Add ${key} to ${note.title}`, [{ kind: "setProperty", path: note.path, key, value: newVal ?? null }])) { setNewDate(""); setNewVal(undefined); }
  };
  const nowKey = vault.time.effectiveKey(note, base, cursor), present = vault.present();
  // without a date the plain value shows: it should be what holds in the present
  const pk = present === null ? undefined : vault.time.effectiveKey(note, base, present), plain = pk && pk !== base && JSON.stringify(note.data[pk] ?? null) !== JSON.stringify(note.data[base] ?? null) ? pk : null;
  const day = cursor === null ? null : Math.floor(cursor);
  const input = (k: string, value: unknown, onSet: (v: unknown) => void, label: string) => (
    <div className="prop-input" aria-label={label} role="group"><PropertyInput vault={vault} note={note} k={k} value={value} field={field} cursor={cursor} disabled={disabled} ghost={k !== base && !(k in note.data)} onSet={(_, v) => onSet(v)} onDelete={() => onSet(undefined)} /></div>
  );
  return (
    <Popover label={<span title={`${dated.length} dated value${dated.length === 1 ? "" : "s"} of ${base}`}>⏱ {dated.length}</span>} active={dated.length > 0} wide testid={`history-${base}`}>
      <div className="history-pop" data-testid="history-pop">
        <div className="muted">How <b>{name}</b> changed, in {cal.name}. Each value holds from its date until the next{field?.temporal === "linear" ? "; numbers change gradually in between" : ""}.</div>
        <table>
          <thead><tr><th>From</th><th>Value</th><th /></tr></thead>
          <tbody>
            {dated.length > 0 && <tr className="before"><td colSpan={3}>before {vault.calendars.format(dated[0].day, dated[0].precision, cal)}: unknown</td></tr>}
            {dated.map((dv) => (
              <tr key={dv.key} className={dv.key === nowKey ? "now" : ""} title={dv.key === nowKey ? "In force at the time cursor" : undefined}>
                <td><DateInput vault={vault} k={`Date of ${dv.key}`} value={dv.key.slice(base.length + 1)} cal={cal} cursor={cursor} disabled={disabled} onCommit={(t) => rename(dv.key, note.data[dv.key], t)} />
                  <div className="muted small">{vault.calendars.format(dv.day, dv.precision, cal)}</div></td>
                <td>{input(dv.key, note.data[dv.key], (v) => void run(`Set ${dv.key} of ${note.title}`, [{ kind: "setProperty", path: note.path, key: dv.key, value: v ?? null }]), `Value of ${dv.key}`)}</td>
                <td><button className="icon" disabled={disabled} title={`Remove ${dv.key}`} aria-label={`Remove ${dv.key}`} onClick={() => void run(`Remove ${dv.key} from ${note.title}`, [{ kind: "deleteProperty", path: note.path, key: dv.key }])}>×</button></td>
              </tr>
            ))}
            {!disabled && (
              <tr className="new">
                <td><DateInput vault={vault} k={`New date for ${base}`} value={newDate} cal={cal} cursor={cursor} onCommit={(t) => { setNewDate(t); setErr(null); }} />
                  {day !== null && <button className="linkish small" onClick={() => setNewDate(vault.calendars.fc(day, "day", cal))} data-testid="history-at-cursor">At the cursor</button>}</td>
                <td>{input(`${base}@`, newVal, setNewVal, `New value for ${base}`)}</td>
                <td><button className="icon" title="Add dated value" aria-label="Add dated value" onClick={() => void add()} disabled={!newDate.trim()} data-testid="history-add">+</button></td>
              </tr>
            )}
          </tbody>
        </table>
        {plain && !disabled && <div className="hint" data-testid="history-plain">Without a date, {valueToText(note.data[base]) ? <b>{linkName(valueToText(note.data[base]))}</b> : "nothing"} is shown, but in the present it is another. <button className="linkish" onClick={() => void run(`Set ${base} of ${note.title}`, [{ kind: "setProperty", path: note.path, key: base, value: note.data[plain] }])}>Use the value from {plain.slice(base.length + 1)}</button></div>}
        {err && <div className="banner error slim">{err}</div>}
      </div>
    </Popover>
  );
}

// ---------- where fields (GEOGRAPHY.md §7.2) ----------

const WHERE_WORDS = ["within", "of", "and", "or", "not", "has", "is", "in", "ruled-by", "range", "landmass", "island-size", "on", "any", "space", "season", "month",
  "land", "water", "sea", "lake", "coast", "island", "mainland", "river", "road", "everywhere"];

/** Completions for the word being typed: note titles after [[, an attribute's values after "attr is", else terms. */
function whereSuggestions(vault: Vault, before: string): { from: number; items: { label: string; insert: string }[] } | null {
  const link = /\[\[([^\]]*)$/.exec(before);
  if (link) {
    const q = link[1].toLowerCase();
    const items = [...vault.notes.values()].filter((n) => n.title.toLowerCase().includes(q)).sort((a, b) => Number(!a.title.toLowerCase().startsWith(q)) - Number(!b.title.toLowerCase().startsWith(q)) || a.title.localeCompare(b.title))
      .slice(0, 8).map((n) => ({ label: n.title, insert: n.title + "]]" }));
    return items.length ? { from: before.length - link[1].length, items } : null;
  }
  const w = /[\w-]*$/.exec(before)![0];
  const val = /([\w-]+)\s+(?:is|=|!=|<=|>=|<|>)\s*[\w-]*$/.exec(before) ?? /([\w-]+)\s+in\s*\(([^)]*,)?\s*[\w-]*$/.exec(before);
  const voc = vault.environment;
  if (val && (val[1] === "season" || val[1] === "month")) {
    const cal = vault.calendars.default.def, q = w.toLowerCase();
    const items = (val[1] === "season" ? cal.seasons ?? [] : cal.months).map((x) => x.name).filter((x) => x.toLowerCase().startsWith(q) && x !== w).slice(0, 8)
      .map((x) => ({ label: x, insert: /^[\w-]+$/.test(x) ? x : `"${x}"` }));
    return items.length ? { from: before.length - w.length, items } : null;
  }
  if (val && voc.attributes.has(val[1])) {
    const def = voc.attributes.get(val[1])!;
    const items = def.values.filter((x) => x.startsWith(w) && x !== w).slice(0, 8).map((x) => ({ label: x, insert: x }));
    return items.length ? { from: before.length - w.length, items } : null;
  }
  if (!w) return null;
  const items = [...voc.attributes.keys(), ...WHERE_WORDS].filter((x, i, a) => a.indexOf(x) === i && x.startsWith(w) && x !== w).slice(0, 8).map((x) => ({ label: x, insert: x }));
  return items.length ? { from: before.length - w.length, items } : null;
}

function ClauseInput({ vault, version, text, disabled, placeholder, speech, onCommit, onRemove }: {
  /** The words in front say who speaks it, not how common it is. */
  speech?: boolean; vault: Vault; version: number; text: string; disabled: boolean; placeholder?: string; onCommit: (t: string) => void; onRemove?: () => void;
}) {
  const [draft, setDraft] = useState(text);
  const [caret, setCaret] = useState(text.length);
  const [focused, setFocused] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => setDraft(text), [text]);
  const check = useMemo(() => {
    if (!draft.trim()) return null;
    const { abundance, src } = splitClause(draft);
    const q = compileWhere(src, vault);
    const unknown = speech && abundance ? parseSpeech(vault, abundance).unknown : [];
    const ab = speech ? (unknown.length ? `[${unknown.join(" ")}] isn't a share or a use: try [70%], [majority native] or [trade]` : null) : abundance && vault.environment.abundance.length && !vault.environment.abundance.includes(abundance) ? `[${abundance}] isn't in the abundance list (${vault.environment.abundance.join(", ")})` : null;
    return { q, ab };
  }, [draft, vault, version, speech]);
  const sug = focused ? whereSuggestions(vault, draft.slice(0, caret)) : null;
  const accept = (ins: { insert: string }) => {
    if (!sug) return;
    const next = draft.slice(0, sug.from) + ins.insert + draft.slice(caret);
    const at = sug.from + ins.insert.length;
    setDraft(next); setCaret(at);
    requestAnimationFrame(() => { ref.current?.setSelectionRange(at, at); ref.current?.focus(); });
  };
  const commit = () => { if (draft !== text) onCommit(draft.trim()); };
  return (
    <div className="where-clause">
      <div className="where-input">
        <input ref={ref} value={draft} disabled={disabled} placeholder={placeholder} spellCheck={false} aria-label={placeholder ?? "where-query clause"}
          className={check && !check.q.ok ? "bad" : ""}
          onChange={(e) => { setDraft(e.target.value); setCaret(e.target.selectionStart ?? e.target.value.length); }}
          onSelect={(e) => setCaret((e.target as HTMLInputElement).selectionStart ?? 0)}
          onFocus={() => setFocused(true)} onBlur={() => { setFocused(false); commit(); }}
          onKeyDown={(e) => {
            if (e.key === "Tab" && sug && !e.shiftKey) { e.preventDefault(); accept(sug.items[0]); return; }
            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
            if (e.key === "Escape") setDraft(text);
          }} />
        {onRemove && <button className="icon" title="Remove this clause" disabled={disabled} onClick={onRemove}>×</button>}
      </div>
      {sug && <div className="where-sug">{sug.items.map((x) => <button key={x.label} onMouseDown={(e) => { e.preventDefault(); accept(x); }}>{x.label}</button>)}<span className="muted small"> Tab</span></div>}
      {check && !check.q.ok && <div className="hint">{check.q.error}{check.q.at < draft.length ? <span className="muted"> at “{draft.slice(splitClause(draft).src === draft ? check.q.at : draft.length - splitClause(draft).src.length + check.q.at).slice(0, 18)}”</span> : null}</div>}
      {check?.q.ok && check.q.warnings.map((w, i) => <div key={i} className="hint warn-text">{w}</div>)}
      {check?.ab && <div className="hint">{check.ab}</div>}
    </div>
  );
}

function WhereRow({ vault, version, note, k, value, field, disabled, cursor, onSet, onDelete, ghost, extra, mapSpace, ranges, onRanges, onPick }: {
  vault: Vault; version: number; note: NoteRecord; k: string; value: unknown; field?: FieldDef; disabled: boolean; cursor: Cursor; ghost?: boolean; extra?: React.ReactNode;
  onSet: Props["onSet"]; onDelete: Props["onDelete"]; mapSpace?: string; ranges?: string[]; onRanges?: Props["onRanges"]; onPick?: () => void;
}) {
  const list = (Array.isArray(value) ? value : value === null || value === undefined || value === "" ? [] : [value]).map((x) => (typeof x === "string" ? x : valueToText(x)));
  const speech = k.split("@")[0] === SPOKEN_IN, notHere = k.split("@")[0] === NOT_SPOKEN_IN;
  const multiple = field?.multiple || Array.isArray(value) || k === FOUND_IN || k === NOT_FOUND_IN;
  const write = (next: string[]) => {
    const xs = next.filter((x) => x.trim());
    if (!xs.length) { if (!ghost) onDelete(k); return; }
    onSet(k, xs.length === 1 && !Array.isArray(value) ? xs[0] : multiple ? xs : xs[0]);
  };
  const yearRound = useFastPlay();
  const isRange = k === FOUND_IN && !ghost && mapSpace;
  const range = useMemo(() => (isRange ? rangeOf(vault, note.path, mapSpace!, cursor, { yearRound }) : null), [isRange, vault, version, note.path, mapSpace, cursor, yearRound]);
  const regions = useMemo(() => (range && mapSpace ? rangeRegions(vault, range, mapSpace, cursor).slice(0, 4) : []), [range, vault, mapSpace, cursor]);
  const shown = !!ranges?.includes(note.path);
  const units = mapSpace ? vault.spaceDef(mapSpace).units ?? "" : "";
  return (
    <div className={"prop-where" + (ghost ? " ghost" : "")} data-testid={`where-${k}`}>
      <div className="prop-row">
        <label title={`${k}: where-queries; the note matches where any line holds. ${speech ? "Start a line with a share and a use, like [70% native] or [trade]." : notHere ? "" : "Start a line with [rare] etc. for its abundance."}`}>{fieldName(vault, note.type, k)}{field?.secret && <span className="gm">GM</span>}</label>
        <div className="prop-input where-tools">
          {onPick && !disabled && <button className="chip" title="Click a point on the map to build a clause from what's there" onClick={onPick} data-testid={`pick-${k}`}>Pick from map</button>}
          {extra}
        </div>
        {ghost ? <span /> : <button className="icon row-x" title={`Remove ${k}`} aria-label={`Remove ${k}`} disabled={disabled} onClick={() => onDelete(k)}>×</button>}
      </div>
      {list.map((c, i) => (
        <ClauseInput key={i + ":" + list.length} vault={vault} version={version} text={c} disabled={disabled} speech={speech}
          onCommit={(t) => write(list.map((x, j) => (j === i ? t : x)))} onRemove={() => write(list.filter((_, j) => j !== i))} />
      ))}
      {(multiple || list.length === 0) && !disabled && (
        <ClauseInput key={"new" + list.length} vault={vault} version={version} text="" disabled={disabled} speech={speech}
          placeholder={speech ? (list.length ? "and… (another place it's spoken)" : "e.g. [majority native] within [[…]]") : notHere ? "e.g. within [[…]]" : list.length ? (k === NOT_FOUND_IN ? "or… (another place it isn't)" : "or… (another place it's found)") : k === NOT_FOUND_IN ? "e.g. within [[…]] or water" : "e.g. island and biome is jungle and within [[…]]"} onCommit={(t) => t && write([...list, t])} />
      )}
      {range && (
        <div className="hint info where-range" data-testid="range-stats">
          {range.area > 0
            ? <>Range on this map: <b>{formatArea(range.area, units)}</b>{regions.length > 0 && <> · {regions.map((r) => `${vault.get(r.note)?.title ?? r.note} ${Math.round(r.share * 100)}%`).join(", ")}</>}{range.levels.length > 1 && <> · {range.levels.map((l) => l.abundance).join(" / ")}</>}{range.sampled && <span className="muted"> · partly sampled</span>}</>
            : <>Found nowhere on this map{cursor !== null ? " at this date" : ""}.</>}
          {onRanges && <> <button className="linkish" data-testid="toggle-range" onClick={() => onRanges(shown ? ranges!.filter((x) => x !== note.path) : [...(ranges ?? []), note.path])}>{shown ? "Hide range" : "Show range"}</button></>}
          {range.errors.length > 0 && <div className="bad-text">{range.errors.join("; ")}</div>}
        </div>
      )}
    </div>
  );
}

export function PropertiesForm({ vault, version, note, cursor, onSet, onDelete, run, mapSpace, ranges, onRanges, onPickWhere, onOpen, onCreate }: Props) {
  /** Fields picked from the list, for this note, that have no value yet. */
  const [added, setAdded] = useState<{ path: string; keys: string[] }>({ path: note.path, keys: [] });
  const wanted = added.path === note.path ? added.keys : [];
  const section = useRef<HTMLElement>(null);
  const goTo = useRef<string | null>(null);
  useEffect(() => {
    if (!goTo.current) return;
    const k = CSS.escape(goTo.current), at = section.current?.querySelector<HTMLElement>(`[aria-label="${k}"], [aria-label="${CSS.escape(`Add to ${goTo.current}`)}"], [data-testid="where-${k}"] input, [data-key="${k}"] input, [data-key="${k}"] select, [data-key="${k}"] button`);
    goTo.current = null;
    at?.focus();
  }, [added]);
  const disabled = note.errors.length > 0, edits = useWs((w) => w.historyEdits);
  const schema = vault.schemas.resolve(note.type);
  const hints = useMemo(() => vault.hints(note), [vault, version, note]);
  const fields = schema?.fields ?? [];
  const hintsFor = (k: string) => hints.filter((h) => h.key === k);
  const nt = vault.time.noteTime(note);
  const ctx: RowCtx = { vault, note, cursor, onOpen, onCreate, run };
  const allTypes = useMemo(() => [...new Set([...vault.schemas.types(), ...[...vault.notes.values()].map((n) => n.type)])].sort(), [vault, version]);
  const spaces = useMemo(() => vault.spaces(), [vault, version]);
  const datedBases = [...nt.changes.keys()];
  const datesLabels = schema?.dates;
  // values and weather by season have a table of their own
  const tableAt = seasonTableKey(note), isByWeather = !!note.data[WEATHER] && typeof note.data[WEATHER] === "object";
  /** Dates: checked against the note's calendar, and shown in words. */
  const dateNotes = (k: string): React.ReactNode[] => {
      const extras = { notes: [] as React.ReactNode[] }, v = note.data[k];
      if (v !== undefined && v !== null && v !== "") {
        const r = vault.calendars.parse(v, nt.calendar, note.data["date-precision"] === "approximate");
        if ("error" in r && r.recurring) {
          const p = k === "fc-end" ? undefined : parseRecurring(v, nt.calendar, note.data.lasts);
          extras.notes!.push(!p ? <span className="bad-text">An end date can't repeat</span> : "error" in p ? <span className="bad-text">{p.error}</span> : <>{describeRecurring(nt.calendar, p)}</>);
          if (p && "warnings" in p) for (const w of p.warnings) extras.notes!.push(<span className="bad-text">{w}</span>);
          if (vault.time.neverOccurs(note)) extras.notes!.push(<span className="bad-text">No year of {nt.calendar.name} has this date</span>);
        } else if ("error" in r) extras.notes!.push(<span className="bad-text">{r.error}</span>);
        else if (k === "fc-end" && nt.recurring) extras.notes!.push(<span className="bad-text">Ignored: the start date repeats. Use a range of days, or <code>lasts</code>.</span>);
        else extras.notes!.push(<>{r.approximate ? "c. " : ""}{nt.calendar.formatLong(r.parsed.date, r.precision)}{nt.calendar !== vault.calendars.default ? ` (${nt.calendar.name})` : ""}</>);
        if (typeof v === "number" && !disabled) extras.notes!.push(<>Calendarium reads a bare number as a repeating date. <button className="linkish" onClick={() => onSet(k, String(v).padStart(4, "0"))}>Write "{String(v).padStart(4, "0")}"</button></>);
      }
      return extras.notes;
  };
  const row = (k: string, f: FieldDef | undefined, ghost = false) => {
    const common = { ctx, k, value: note.data[k], disabled, hints: hintsFor(k), onSet, onDelete, ghost };
    const extras: RowExtras = { notes: [] };
    if (DATE_KEYS.has(k) || f?.type === "date") { extras.asText = true; extras.notes = dateNotes(k); }
    if (k === "sky") {
      const p = placedSky(vault, note), odd = placedSkyIssue(vault, note), picks = skyChoices(vault, note);
      if (!p && note.data.sky) extras.notes!.push(<span className="bad-text">Only events place an eclipse</span>);
      if (odd) extras.notes!.push(<span className="bad-text">{odd}</span>);
      if (p && !note.data["sky-moon"] && p.kind !== "double" && (vault.calendars.default.def.moons?.length ?? 0) > 1) extras.notes!.push(<>{p.name}: {p.moons[0]?.name}. For another moon, set <code>sky-moon</code>.</>);
      if (p && !nt.start) extras.notes!.push(<>Needs a date</>);
      for (const what of ["full", "new"] as const) {
        const days = picks.filter((x) => x.what === what).slice(0, 40);
        if (days.length) extras.notes!.push(<span data-testid={`sky-choices-${what}`}>{days[0].moon} {what} ({what === "full" ? "lunar" : "solar"} eclipse), pick its day: {days.map((x) => <button key={x.day} className="linkish sky-pick" disabled={disabled} onClick={() => onSet("fc-date", vault.calendars.fc(x.day, "day", nt.calendar))}>{vault.calendars.format(x.day, "day", nt.calendar)}</button>)}</span>);
      }
    }
    if (k === "occurs" && nt.occurs && !hintsFor(k).length) {
      const next = nextLabel(vault, note, cursor);
      extras.notes!.push(next ? <>{next.text}</> : <span className="bad-text">{vault.time.neverOccurs(note) ? "This never happens" : "Not again"}</span>);
    }
    if (k === "opens" && isPortal(vault, note)) {
      extras.notes!.push(<OpensPicker vault={vault} value={note.data.opens} self={note.title} disabled={disabled} onPick={(x) => onSet("opens", x)} />);
      if (!ghost && !hintsFor(k).length) extras.notes!.push(<>{portalText(vault, note, cursor)}</>);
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
    // a list saved as text (in quotes in the file) looks the same in the field but isn't read as a list
    const raw = note.data[k];
    if (typeof raw === "string" && flowCollection(raw) !== undefined && f?.type !== "date" && !DATE_KEYS.has(k)) {
      extras.notes!.push(<span className="bad-text">Saved as text in quotes, so it isn't read as a list.{!disabled && <> <button className="linkish" onClick={() => onSet(k, flowCollection(raw))}>Make it a list</button></>}</span>);
    }
    if (k === tableAt || k === WEATHER && isByWeather) {
      const all = [...hintsFor(SEASONAL), ...hintsFor(WEATHER)];
      return k === tableAt ? <SeasonTable key={k} vault={vault} note={note} disabled={disabled} hints={all} extra={extras.extra} onSet={onSet} onDelete={onDelete} /> : null;
    }
    if (f?.type === "where" || ((k === FOUND_IN || k === NOT_FOUND_IN) && (!f || f.type === "text"))) {
      return <WhereRow key={k} vault={vault} version={version} note={note} k={k} value={note.data[k]} field={f} disabled={disabled} cursor={cursor} ghost={ghost}
        extra={extras.extra} onSet={onSet} onDelete={onDelete} mapSpace={mapSpace} ranges={ranges} onRanges={onRanges} onPick={onPickWhere ? () => onPickWhere(k) : undefined} />;
    }
    // enum values from the vocabulary: `values-from` (abundance or an attribute's taxonomy), or, for a field that
    // feeds an attribute (`attribute:` / `provides:`) and lists no values of its own, that attribute's taxonomy
    const from = f?.type !== "enum" ? undefined
      : f.valuesFrom ?? (!f.values?.length && (f.attribute || f.provides) ? f.attribute ?? f.name : undefined);
    if (f && from) {
      const voc = vault.environment;
      f = { ...f, values: from === "abundance" ? voc.abundance : from === "seasons" ? (vault.calendars.default.def.seasons ?? []).map((s) => s.name) : voc.attributes.get(from)?.values ?? f.values };
    }
    return <TextRow key={k} {...common} field={f} {...extras} />;
  };
  // `key@date` rows are folded into their property's history popover
  const isFolded = (k: string) => { const at = k.indexOf("@"); return at > 0 && datedBases.includes(k.slice(0, at)); };
  // when it was: one row at the top, with how sure and how long
  const history = vault.schemas.isA(note.type, "event"), startKey = startKeyOf(note);
  const dates = history || ["fc-date", "fc-start", "fc-end"].some((k) => k in note.data) || wanted.some((k) => DATE_KEYS.has(k));
  const inDates = (k: string) => dates && (k === startKey || k === "fc-end" || k === ANCHOR || (k === "date-precision" && (note.data[k] === "approximate" || note.data[k] === null)));
  const datesRow = () => {
    const approx = note.data["date-precision"] === "approximate", anchor = parseAnchor(note.data[ANCHOR]), long = nt.start && nt.end ? spanLength(vault.calendars, nt.from, nt.to, nt.calendar) : "";
    const box = (k: string) => {
      const has = k in note.data;
      return (
        <div className="dates-box" data-key={k}>
          <label title={fieldTip(k)}>{fieldName(vault, note.type, k)}</label>
          <div className="prop-input"><PropertyInput vault={vault} note={note} k={k} value={note.data[k]} cursor={cursor} disabled={disabled} ghost={!has} asText onSet={(key, v) => (v === null || v === "" ? onDelete(key) : onSet(key, v))} onDelete={onDelete} />
            {has && !disabled && <button className="icon row-x" title={`Remove ${k}`} aria-label={`Remove ${k}`} onClick={() => onDelete(k)}>×</button>}</div>
        </div>
      );
    };
    const why = anchor && vault.resolve(anchor.link), shouldBe = anchor && nt.start ? anchorDate(vault, note, anchor) : undefined;
    return (
      <div className="prop-dates" data-testid="dates-row">
        <div className="dates-boxes">{box(startKey)}{!nt.recurring && box("fc-end")}</div>
        {(nt.start || nt.end) && <div className="hint info" data-testid="dates-words">{spanLabelOf(vault, note)}{long && ` (${long})`}{nt.calendar !== vault.calendars.default ? ` · ${nt.calendar.name}` : ""}</div>}
        {/* in words above; here what is wrong with one, and what a repeating one comes to */}
        {[startKey, "fc-end"].flatMap((k) => { const v = note.data[k], r = v === undefined || v === null || v === "" ? null : vault.calendars.parse(v, nt.calendar); return r && ("error" in r || typeof v === "number") ? dateNotes(k).slice("error" in r ? 0 : 1) : []; }).map((x, i) => <div key={i} className="hint info">{x}</div>)}
        {[startKey, "fc-end", "date-precision", ANCHOR].flatMap(hintsFor).map((h, i) => <div key={i} className="hint">{h.message}</div>)}
        {ANCHOR in note.data && <div className="hint info" data-testid="dates-anchor">{anchor ? <>Set from <button className="linkish" disabled={!why || !onOpen} onClick={() => why && onOpen?.(why)}>{anchor.link}</button>: {anchor.offset.n ? `${offsetWords(anchor.offset).slice(1)} ${anchor.offset.n < 0 ? "before" : "after"}` : "at"} its {anchor.edge}</> : <span className="bad-text">{String(note.data[ANCHOR])} can't be read</span>}
          {shouldBe && nt.start && shouldBe !== String(note.data[startKey]) && !disabled && <> · <button className="linkish" onClick={() => onSet(startKey, shouldBe)}>Set it to {shouldBe}</button></>}</div>}
        {!disabled && !nt.recurring && <div className="dates-foot">
          <label className="chk" title="A guess: shown with c., and drawn with soft edges"><input type="checkbox" checked={approx} disabled={!nt.dated} onChange={(e) => (e.target.checked ? onSet("date-precision", "approximate") : onDelete("date-precision"))} data-testid="dates-approx" /> c. (approximate)</label>
          <button className="linkish" onClick={() => edits.setAnchoring(note.path)} data-testid="dates-relative">{anchor ? "Change what it is relative to…" : "Relative to…"}</button>
          {ANCHOR in note.data && <button className="linkish" onClick={() => onDelete(ANCHOR)} title="Keep the date, but no longer tied to the other note">Untie</button>}
        </div>}
      </div>
    );
  };
  const keys = Object.keys(note.data).filter((k) => !isFolded(k) && !inDates(k));
  const onlyDated = datedBases.filter((b) => !(b in note.data));
  // what has no value yet: the fields it is expected to have and those just picked; the others are in the list
  const missing = new Set(expectedOf(vault, note).missing.flatMap((f) => f.names));
  const has = (k: string) => k in note.data || onlyDated.includes(k);
  const empty: Addable[] = [
    ...(!dates && datesLabels?.start ? ["fc-date"] : []), ...(!dates && datesLabels?.end ? ["fc-end"] : []),
  ].filter((k) => !fields.some((f) => f.name === k)).map((key) => ({ key, name: fieldName(vault, note.type, key) }));
  for (const f of fields) if (!has(f.name) && !inDates(f.name) && f.type !== "coords") empty.push({ key: f.name, name: fieldName(vault, note.type, f.name), field: f });
  for (const k of wanted) if (!has(k) && !inDates(k) && !empty.some((x) => x.key === k)) empty.push({ key: k, name: fieldName(vault, note.type, k) });
  const isShown = (k: string) => missing.has(k) || wanted.includes(k);
  return (
    <section className="props" ref={section}>
      <h3>Properties{schema && <span className="schema-name" title={`From _worldbuilder/types/${note.type}.yaml${schema.chain.length > 1 ? " (" + schema.chain.join(" → ") + ")" : ""}`}> · {schema.name}</span>}</h3>
      {disabled && (
        <div className="banner error">
          The properties block can't be read, so it can't be edited here: {note.errors[0]}. Fix it in the text below or in Obsidian.
        </div>
      )}
      {note.placeError && <div className="banner warn">{note.placeError}</div>}
      {dates && datesRow()}
      {keys.map((k) => row(k, fields.find((f) => f.name === k)))}
      {onlyDated.map((b) => row(b, fields.find((f) => f.name === b)))}
      {!disabled && empty.filter((x) => isShown(x.key)).map((x) => row(x.key, x.field, true))}
      {!disabled && !tableAt && providedKeys(vault, note).length > 0 && <SeasonTable key={"seasons" + note.path} vault={vault} note={note} disabled={disabled} hints={[]} onSet={onSet} onDelete={onDelete} />}
      {!disabled && <AddField items={empty.filter((x) => !isShown(x.key))} taken={(k) => has(k) || isShown(k)}
        onAdd={(k) => { goTo.current = k; setAdded({ path: note.path, keys: [...wanted, k] }); }} />}
      <datalist id="wb-type-list">{allTypes.map((t) => <option key={t} value={t} />)}</datalist>
      <datalist id="wb-space-list">{spaces.map((t) => <option key={t} value={t} />)}</datalist>
    </section>
  );
}
