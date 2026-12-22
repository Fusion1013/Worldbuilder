/** Which expected properties are filled in, by type, and filling in the missing ones (WORKBENCH.md §5.3). */
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import {
  expectedFields, expectedFieldsMutations, expectedOf, fieldUse, filledShare, fillKey, notesMissing, notNeededMutations,
  type ExpectedField, type Mutation, type NoteRecord, type TypeFields, type Vault,
} from "@worldbuilder/core";
import { kindOf, PropertyInput } from "../PropertiesForm.tsx";
import { colorOf } from "../mapstyle.ts";
import { FoundValues } from "./Found.tsx";
import { More, PAGE, type WorkbenchPrefs, type WorkbenchProps } from "./WorkbenchView.tsx";

type Props = WorkbenchProps & { list: TypeFields[]; scope?: (n: NoteRecord) => boolean; set: (x: Partial<WorkbenchPrefs>) => void };
const orWords = (names: string[]) => names.join(" or ");
const percent = (x: number) => `${x > 0.99 && x < 1 ? 99 : Math.round(x * 100)} %`;

export function FieldsTab(p: Props) {
  const { list, prefs, set, vault } = p;
  const [choosing, setChoosing] = useState<string | null>(null);
  const fill = prefs.fill;
  const field = fill && expectedFields(vault, fill.type).find((f) => f.key === fill.key);
  if (fill && field) return <FillIn key={`${fill.type}:${fill.key}:${!!prefs.notNeeded}:${!!p.scope}`} {...p} type={fill.type} field={field} onBack={() => set({ fill: undefined })} />;
  const setUp = list.filter((t) => t.fields.length), rest = list.filter((t) => !t.fields.length);
  const row = (t: TypeFields) => <TypeRow key={t.type} {...p} t={t} choosing={choosing === t.type} onChoose={(on) => setChoosing(on ? t.type : null)} />;
  return (
    <>
      <p className="muted">What notes of each type should have, and how many do. Click a field to fill it in. A field a note is meant to go without counts as neither.</p>
      {!list.length && <div className="empty" data-testid="wk-empty">{prefs.scoped && p.match ? "No note that matches the filter has a type with settings." : "No note has a type with settings yet. Types are under World ▾ → Types."}</div>}
      {setUp.map(row)}
      {rest.length > 0 && <>
        <h4 className="wk-section">Nothing expected yet</h4>
        {rest.map(row)}
      </>}
    </>
  );
}

function TypeRow({ t, vault, set, run, choosing, onChoose }: Props & { t: TypeFields; choosing: boolean; onChoose: (on: boolean) => void }) {
  const name = vault.schemas.resolve(t.type)?.name ?? t.type;
  return (
    <section className="wk-row wk-type" data-testid={`fields-${t.type}`}>
      <div className="wk-head">
        <span className="wk-title"><span className="dot" style={{ background: colorOf(vault, t.type) }} /> {name}</span>
        <span className="muted small">{t.notes} note{t.notes === 1 ? "" : "s"}{t.fields.length > 0 && ` · ${percent(filledShare(t))} filled`}</span>
        <div className="spacer" />
        <div className="wk-actions"><button aria-expanded={choosing} onClick={() => onChoose(!choosing)} data-testid={`choose-${t.type}`}>{t.fields.length ? "Change…" : "Choose the expected fields…"}</button></div>
      </div>
      {choosing && <Chooser vault={vault} run={run} type={t.type} onClose={() => onChoose(false)} />}
      {!choosing && t.fields.length > 0 && <div className="wk-fields">
        {t.fields.map((f) => (
          <button key={f.key} className="wk-field wk-main" onClick={() => set({ fill: { type: t.type, key: f.key } })} title={f.missing ? `Fill in ${orWords(f.names)}` : "Every note has it"} data-testid={`field-${t.type}-${f.names[0]}`}>
            <span className="wk-field-name">{orWords(f.names)}</span>
            <span className="wk-bar" aria-hidden="true"><span style={{ width: `${filledShare(f) * 100}%` }} /></span>
            <span className="wk-field-count">{f.filled} of {f.filled + f.missing}{f.notNeeded > 0 && <span className="muted"> · {f.notNeeded} not needed</span>}</span>
          </button>
        ))}
      </div>}
    </section>
  );
}

/** Tick what notes of a type should have. Pairs where either will do (`leader | leaders`) stay together. */
function Chooser({ vault, run, type, onClose }: Pick<Props, "vault" | "run"> & { type: string; onClose: () => void }) {
  const now = expectedFields(vault, type);
  const own = vault.schemas.byType.get(type)?.expected?.fields !== undefined;
  const parent = vault.schemas.byType.get(type)?.extends;
  const inherited = parent ? expectedFields(vault, parent) : [];
  const [on, setOn] = useState<string[][]>(() => now.map((f) => f.names));
  const use = fieldUse(vault, type);
  const have = (names: string[]) => names.map((x) => use.find((u) => u.name === x)?.have ?? 0).reduce((a, b) => Math.max(a, b), 0);
  const groups = now.filter((f) => f.names.length > 1).map((f) => f.names);
  const inGroup = new Set(groups.flat());
  const known = new Set(use.map((u) => u.name));
  const lines = [...groups, ...now.filter((f) => f.names.length === 1 && !known.has(f.names[0])).map((f) => f.names), ...use.filter((u) => !inGroup.has(u.name)).map((u) => [u.name])];
  const ticked = (names: string[]) => on.some((x) => x.join("|") === names.join("|"));
  const flip = (names: string[]) => setOn(ticked(names) ? on.filter((x) => x.join("|") !== names.join("|")) : [...on, names]);
  const save = async (fields: string[][] | null) => {
    const ms = expectedFieldsMutations(vault, type, fields);
    if (!ms.length || await run(`Choose what notes of type ${type} should have`, ms)) onClose();
  };
  return (
    <div className="wk-choose" data-testid="chooser">
      {!own && inherited.length > 0 && <p className="muted">Now the same as {parent}. Saving gives {type} its own list.</p>}
      <div className="wk-ticks">
        {lines.map((names) => (
          <label key={names.join("|")} className="chk"><input type="checkbox" checked={ticked(names)} onChange={() => flip(names)} data-testid={`tick-${names[0]}`} /> {orWords(names)} <span className="muted small">{have(names) || "none"}</span></label>
        ))}
      </div>
      <p className="muted small">The numbers are how many notes have it now. If either of two will do, write <code>leader | leaders</code> under <code>expected</code> in the type's file.</p>
      <div className="wk-actions">
        <button className="primary" onClick={() => void save(on)} data-testid="chooser-save">Save</button>
        <button onClick={onClose}>Cancel</button>
        {own && inherited.length > 0 && <button onClick={() => void save(null)}>Use the list of {parent}</button>}
      </div>
    </div>
  );
}

/**
 * The notes without one field, each with its input. A note stays in the list once it's filled in, so a slip
 * can be put right; the list starts over when the field is opened again.
 */
function FillIn({ vault, run, onOpen, prefs, set, scope, selected, type, field, onBack }: Props & { type: string; field: ExpectedField; onBack: () => void }) {
  const back = !!prefs.notNeeded;
  const [limit, setLimit] = useState(PAGE);
  const listed = useRef<string[]>([]);
  const missing = notesMissing(vault, type, field.key, { scope, notNeeded: back }).map((n) => n.path);
  const seen = new Set(listed.current);
  listed.current = [...listed.current, ...missing.filter((x) => !seen.has(x))];
  const open = new Set(missing);
  const rows = listed.current.map((x) => vault.get(x)).filter((n): n is NoteRecord => !!n && n.type === type);

  const box = useRef<HTMLDivElement>(null);
  const saving = useRef<Promise<unknown>>(Promise.resolve());
  const latest = useRef(open);
  latest.current = open;
  const inputs = (row: Element | null | undefined) => [...(row?.querySelectorAll<HTMLElement>(".wk-input input, .wk-input textarea, .wk-input select, .wk-input button.wk-yesno") ?? [])];
  useEffect(() => { inputs(box.current?.querySelector(".wk-fill.open"))[0]?.focus(); }, []);
  /** Go to the next note that still misses it, once this one is saved. */
  const next = async (row: Element) => {
    await saving.current;
    await new Promise((r) => setTimeout(r, 0));   // let the list show what was saved
    let el = row.nextElementSibling;
    while (el && !(el.classList.contains("wk-fill") && latest.current.has((el as HTMLElement).dataset.path!) && inputs(el).length)) el = el.nextElementSibling;
    if (el) { inputs(el)[0].focus(); el.scrollIntoView({ block: "nearest" }); } else (document.activeElement as HTMLElement | null)?.blur();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>, many: boolean) => {
    const t = e.target as HTMLInputElement;
    if (e.key !== "Enter" || e.shiftKey || !t.matches("input, textarea, select")) return;
    if (many && t.value.trim()) return;   // Enter added one to the list: an empty box moves on
    void next(e.currentTarget);
  };
  const setValue = (n: NoteRecord, key: string, v: unknown) => {
    if (JSON.stringify(vault.get(n.path)?.data[key]) === JSON.stringify(v)) return;
    const ms = setMutations(n, key, v);
    if (ms.length) saving.current = saving.current.then(() => run(`Set ${key} of ${n.title}`, ms));
  };
  const name = vault.schemas.resolve(type)?.name ?? type;
  return (
    <div ref={box} data-testid="fill-in">
      <div className="wk-head wk-fill-head"><button onClick={onBack} data-testid="fill-back">← All types</button><b>{name}: {orWords(field.names)}</b><span className="muted">{back ? `${missing.length} not needed` : `${missing.length} missing`}</span></div>
      {!back && rows.length > 0 && <p className="muted">Enter saves and goes to the next note. Each value is its own undo step.</p>}
      {!rows.length && <div className="empty" data-testid="wk-empty">{back ? "No note goes without it on purpose." : "Every note has it."}</div>}
      {rows.slice(0, limit).map((n) => {
        const { key, many } = inputFor(vault, n, field.names), todo = open.has(n.path);
        const waved = !todo && !back && expectedOf(vault, n).notNeeded.some((f) => f.key === field.key);
        return (
          <div key={n.path} data-path={n.path} className={"wk-row wk-fill" + (todo ? " open" : " done") + (selected === n.path ? " on" : "")} data-testid="fill-row" onKeyDown={(e) => onKeyDown(e, many)}>
            <button className="linkish wk-fill-title" onClick={() => onOpen(n.path)} title={`Show ${n.path}`}>{!todo && !back && <span aria-label={waved ? "Not needed" : "Filled in"}>{waved ? "– " : "✓ "}</span>}{n.title}</button>
            {back || waved ? <span className="muted wk-input">{back && !todo ? "listed again" : "not needed"}</span>
              : <FieldInput vault={vault} note={n} names={field.names} onOpen={onOpen} onSet={(v, el) => { setValue(n, key, v); if (typeof v === "boolean") void next(el!.closest(".wk-fill")!); }} />}
            {todo && !back && <FoundValues vault={vault} note={n} names={field.names} onAccept={(plan, el) => { const row = el.closest(".wk-fill")!; saving.current = saving.current.then(() => run(plan.label, plan.mutations)); void next(row); }} onLook={() => set({ tab: "text", textList: "facts", notNeeded: false })} />}
            {(todo || waved) && <div className="wk-actions"><button onClick={() => void run(back || waved ? `${n.title} should have ${orWords(field.names)}` : `${n.title} goes without ${orWords(field.names)}`, notNeededMutations(n, back || waved ? [...field.names, ...(hasAll(n) ? ["all"] : [])] : [field.names[0]], !(back || waved)))}>{back || waved ? "Restore" : "Not needed"}</button></div>}
          </div>
        );
      })}
      <More total={rows.length} shown={limit} onMore={() => setLimit(limit + PAGE)} />
    </div>
  );
}
const hasAll = (n: NoteRecord) => [n.data["not-needed"]].flat().some((x) => typeof x === "string" && x.trim().toLowerCase() === "all");

export function setMutations(n: NoteRecord, key: string, v: unknown): Mutation[] {
  const empty = v === null || v === "" || (Array.isArray(v) && !v.length);
  if (empty) return key in n.data ? [{ kind: "deleteProperty", path: n.path, key }] : [];
  return [{ kind: "setProperty", path: n.path, key, value: v }];
}

/** The property to write for a field, and whether it takes several values. */
export function inputFor(vault: Vault, n: NoteRecord, names: string[]) {
  const key = fillKey(vault, n, names), def = vault.schemas.field(n.type, key), kind = kindOf(key, def, n.data[key]);
  return { key, def, kind, many: kind === "links" || kind === "chips" || kind === "tags" };
}

/** The right input for a missing field; where it can't be typed, how to set it. */
export function FieldInput({ vault, note, names, onOpen, onSet }: { vault: Vault; note: NoteRecord; names: string[]; onOpen: (path: string) => void; onSet: (v: unknown, el?: HTMLElement) => void }) {
  const { key, def, kind } = inputFor(vault, note, names);
  if (kind === "coords" || def?.type === "shape") return <span className="muted wk-input">{kind === "coords" ? "Drag the note from the Explorer onto the map" : "Draw it on the map, from the note's panel"}</span>;
  return (
    <div className="wk-input prop-input">{def?.type === "bool"
        ? [true, false].map((b) => <button key={String(b)} className={"wk-yesno" + (note.data[key] === b ? " on" : "")} onClick={(e) => onSet(b, e.currentTarget)}>{b ? "Yes" : "No"}</button>)
        : kind === "enum"
          ? <EnumInput label={`${key} of ${note.title}`} values={def?.values ?? []} value={note.data[key]} onSet={(v) => onSet(v)} />
          : <PropertyInput vault={vault} note={note} k={key} field={def} value={note.data[key]} ghost={!(key in note.data)} cursor={null} disabled={false} onSet={(_, v) => onSet(v)} onDelete={() => onSet(null)} onOpen={onOpen} />}
      {names.length > 1 && <span className="muted small">{key}</span>}
    </div>
  );
}

/** A choice that is saved on Enter or on leaving it: arrows go through the values without saving each. */
function EnumInput({ label, values, value, onSet }: { label: string; values: string[]; value: unknown; onSet: (v: string | null) => void }) {
  const shown = value === null || value === undefined ? "" : String(value);
  const [draft, setDraft] = useState(shown);
  useEffect(() => setDraft(shown), [shown]);
  const commit = () => { if (draft !== shown) onSet(draft || null); };
  return (
    <select value={draft} aria-label={label} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commit(); } else if (e.key === "Escape") setDraft(shown); }}>
      <option value="">—</option>
      {shown && !values.includes(shown) && <option value={shown}>{shown}</option>}
      {values.map((v) => <option key={v} value={v}>{v}</option>)}
    </select>
  );
}
