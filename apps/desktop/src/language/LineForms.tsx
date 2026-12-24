/** Word forms as a table to type in, and sound changes as rows of When, Sound, Changes to and Where (UX review 2 §9.4). Both write the lines the text shows. */
import { useEffect, useRef, useState } from "react";
import type { Category } from "@worldbuilder/core";
import { store } from "../workspace/prefs.ts";
import { changeLine, changeParts, formAt, formBehind, formLines, PLACES, setForm, type ChangeParts } from "./lineforms.ts";

/** Which way the rules are written, kept for all languages. */
export function useAsText(): [boolean, React.ReactNode] {
  const [text, setText] = useState(() => store.get("wb.languageText", false));
  const set = (v: boolean) => { setText(v); store.set("wb.languageText", v); };
  return [text, <div key="as" className="seg" role="group" aria-label="How the rules are written"><button className={text ? "" : "on"} aria-pressed={!text} onClick={() => set(false)} data-testid="rules-form">Form</button><button className={text ? "on" : ""} aria-pressed={text} onClick={() => set(true)} data-testid="rules-text">Text</button></div>];
}

/** A box that says what is typed at once, and saves when it's left or on Enter. */
function Box({ value, label, placeholder, list, className, onSave, testid }: { value: string; label: string; placeholder?: string; list?: string; className?: string; onSave: (v: string) => void; testid?: string }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return <input className={className} value={text} aria-label={label} title={label} placeholder={placeholder} list={list} spellCheck={false} data-testid={testid} onChange={(e) => setText(e.target.value)} onBlur={() => { if (text.trim() !== value) onSave(text); }}
    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); } if (e.key === "Escape") { e.stopPropagation(); setText(value); } }} />;
}

/** The last category across and the others down, with a row and a column for "all of them". */
export function FormsTable({ axes, rules, onSave, onText }: { axes: Category[]; rules: string[]; onSave: (rules: string[]) => void; onText: React.ReactNode }) {
  const { cells, others: cannot } = formLines(rules);
  const across = axes.length > 1 ? axes[axes.length - 1] : undefined, down = across ? axes.slice(0, -1) : axes;
  const rows = down.reduce<Category["values"][]>((all, a) => all.flatMap((x) => a.values.map((v) => [...x, v])), [[]]);
  // a value of another date (a case that died out) has no row here: its lines are counted with the rest
  const lastIds = across?.values.map((v) => v.id) ?? [], shown = [[], ...rows.map((x) => x.map((v) => v.id)), ...lastIds.map((v) => [v]), ...rows.flatMap((x) => lastIds.map((v) => [...x.map((y) => y.id), v]))];
  const others = [...cannot, ...cells.filter((c) => !shown.some((x) => formAt([c], x))).map((c) => c.line)].sort((a, b) => a - b);
  const box = (values: { id: string; label: string }[], who: string) => {
    const ids = values.map((v) => v.id);
    return <Box value={formAt(cells, ids)?.how ?? ""} label={who} placeholder={formBehind(cells, ids)?.how ?? ""} onSave={(v) => onSave(setForm(rules, ids, v))} testid={`form-${ids.join(".") || "all"}`} />;
  };
  const say = (vs: { label: string }[]) => vs.map((v) => v.label).join(", ");
  return (
    <div data-testid="forms-table">
      <div className="md-table-wrap"><table className="md-table le-forms">
        <thead><tr>{down.map((a) => <th key={a.id}>{a.label}</th>)}{across ? <>{across.values.map((v) => <th key={v.id}>{v.label}</th>)}<th className="muted">all</th></> : <th>ending</th>}</tr></thead>
        <tbody>
          {rows.map((r) => <tr key={r.map((v) => v.id).join()}>{r.map((v, i) => <th key={i} scope="row">{v.label}</th>)}
            {across ? <>{across.values.map((v) => <td key={v.id}>{box([...r, v], say([...r, v]))}</td>)}<td>{box(r, `${say(r)}, all`)}</td></> : <td>{box(r, say(r))}</td>}</tr>)}
          <tr><th scope="row" colSpan={down.length} className="muted">all</th>{across ? <>{across.values.map((v) => <td key={v.id}>{box([v], `All ${v.label}`)}</td>)}<td>{box([], "Every form")}</td></> : <td>{box([], "Every form")}</td>}</tr>
        </tbody>
      </table></div>
      <p className="muted small"><code>-en</code> is an ending, <code>ge-</code> goes in front, <code>0</code> leaves the word as it is, <code>none</code> says there is no such form. Grey is what an “all” line gives.</p>
      {others.length > 0 && <p className="muted small">{others.length} more line{others.length === 1 ? "" : "s"} that this table can't show (stems, choices, other dates, part of a row): <code>{others.slice(0, 3).map((i) => rules[i]).join(" · ")}{others.length > 3 ? "…" : ""}</code>. {onText}</p>}
    </div>
  );
}

const EMPTY: ChangeParts = { when: "", from: "", to: "", where: "", note: "" };
const COLS = [["when", "When"], ["from", "Sound"], ["to", "Changes to"], ["where", "Where"]] as const;
const HINTS: Record<string, string> = { when: "0720", from: "k", to: "tʃ", where: "always" };
function ChangeCell({ k, p, n, set, onEnter, onEscape }: { k: (typeof COLS)[number][0]; p: ChangeParts; n: string; set: (p: ChangeParts) => void; onEnter?: () => void; onEscape: () => void }) {
  return (
    <td><input value={p[k]} aria-label={`${COLS.find((c) => c[0] === k)![1]}, ${n}`} placeholder={onEnter || k === "where" ? HINTS[k] : ""} list={k === "where" ? "le-places" : undefined} spellCheck={false} title={p.note || undefined} data-testid={onEnter ? `change-new-${k}` : undefined}
      onChange={(e) => set({ ...p, [k]: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (onEnter) onEnter(); else e.currentTarget.blur(); } if (e.key === "Escape") { e.stopPropagation(); onEscape(); } }} /></td>
  );
}
/** A change's four boxes. They hold what is being typed: half a line can't be taken apart again. */
function ChangeCells({ line, n, onLine, onUndo }: { line: string; n: string; onLine: (line: string) => void; onUndo: () => void }) {
  const [p, setP] = useState(() => changeParts(line)!), sent = useRef(line);
  useEffect(() => { if (line !== sent.current) { sent.current = line; setP(changeParts(line) ?? EMPTY); } }, [line]);
  return <>{COLS.map(([k]) => <ChangeCell key={k} k={k} p={p} n={n} onEscape={onUndo} set={(x) => { setP(x); sent.current = changeLine(x); onLine(sent.current); }} />)}</>;
}
/** One row a change, and an empty one to add the next. `onDraft` gets the lines as they are typed, for the preview. */
export function ChangesForm({ lines, onDraft, onSave }: { lines: string[]; onDraft: (lines: string[]) => void; onSave: (lines: string[]) => void }) {
  const [now, setNow] = useState(lines), [fresh, setFresh] = useState(EMPTY), key = lines.join("\n");
  useEffect(() => setNow(lines), [key]);   // eslint-disable-line react-hooks/exhaustive-deps
  const change = (next: string[]) => { setNow(next); onDraft(next); };
  const save = () => { if (now.join("\n") !== key) onSave(now); };
  const add = () => { if (!fresh.from.trim() && !fresh.to.trim()) return; const next = [...now.filter((l, i) => l.trim() || i < now.length - 1), changeLine(fresh)]; change(next); setFresh(EMPTY); onSave(next); };
  return (
    <div data-testid="changes-form">
      <table className="le-changes"><thead><tr>{COLS.map(([k, l]) => <th key={k}>{l}</th>)}<th /></tr></thead>
        <tbody onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) save(); }}>
          {now.map((l, i) => (l.trim() ? (
            <tr key={i}>
              {changeParts(lines[i] ?? l) ? <ChangeCells line={l} n={`line ${i + 1}`} onLine={(x) => change(now.map((y, j) => (j === i ? x : y)))} onUndo={() => change(lines)} /> : <td colSpan={4}><code className="muted" title="Written as text only">{l}</code></td>}
              <td><button className="icon" title="Remove this change" aria-label={`Remove line ${i + 1}`} onClick={() => { const next = now.filter((_, j) => j !== i); change(next); onSave(next); }}>×</button></td>
            </tr>) : null))}
          <tr className="new">{COLS.map(([k]) => <ChangeCell key={k} k={k} p={fresh} n="new change" set={setFresh} onEnter={add} onEscape={() => setFresh(EMPTY)} />)}<td><button onClick={add} disabled={!fresh.from.trim() && !fresh.to.trim()} data-testid="change-add">Add</button></td></tr>
        </tbody></table>
      <datalist id="le-places">{PLACES.filter(([v]) => v).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</datalist>
      <p className="muted small">Where: <code>_</code> stands for the sound, <code>#</code> for the edge of the word, <code>V</code> and <code>C</code> for any vowel and consonant. {PLACES.filter(([v]) => v).slice(0, 4).map(([v, l], i) => <span key={v}>{i ? ", " : ""}<code>{v}</code> {l}</span>)}. An empty Sound puts one in, an empty Changes to loses it.</p>
    </div>
  );
}
