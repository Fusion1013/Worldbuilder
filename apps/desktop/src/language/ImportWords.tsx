/** Bring words in: lines, a spreadsheet, a LIFT file, or the lists in the language's own note. All is shown before anything is written. */
import { useMemo, useRef, useState } from "react";
import { COLUMNS, guessColumns, looksLikeLift, newId, parseTable, parseWordList, planImport, readLift, readTable, splitNote, type Column, type Draft, type Entry, type LineRead } from "@worldbuilder/core";
import { useEscape } from "../util.ts";
import type { TabProps } from "./LanguageEditor.tsx";

const looksLikeTable = (t: string) => { const l = t.split(/\r?\n/).filter((x) => x.trim()).slice(0, 5), n = (x: string, c: string) => x.split(c).length - 1; return l.length > 0 && !/^\s*[-*#]/.test(l[0]) && ["\t", ";", ","].some((c) => n(l[0], c) > 0 && l.every((x) => n(x, c) === n(l[0], c)) && (c !== "," || l.length > 1)); };
const gloss = (d: { senses: { gloss: string }[] }) => d.senses.map((s) => s.gloss).filter(Boolean).join("; ");

export function ImportWords({ p, start, onSave, onClose }: { p: TabProps; start: string; onSave: (label: string, put: Entry[]) => Promise<boolean>; onClose: () => void }) {
  useEscape(onClose);
  const { vault, version, path, title } = p, file = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(start), [as, setAs] = useState<"list" | "table" | null>(null), [columns, setColumns] = useState<(Column | "")[] | null>(null), [busy, setBusy] = useState(false), [loose, setLoose] = useState(false);
  const inNote = useMemo(() => parseWordList(splitNote(vault.get(path)?.text ?? "").body, true).length, [vault, version, path]);   // eslint-disable-line react-hooks/exhaustive-deps
  const table = !looksLikeLift(text) && (as ?? (looksLikeTable(text) ? "table" : "list")) === "table", put = (t: string, l = false) => { setText(t); setColumns(null); setAs(null); setLoose(l); }, lift = useMemo(() => (looksLikeLift(text) ? readLift(text) : undefined), [text]);
  const rows = useMemo(() => (table ? parseTable(text) : []), [table, text]), guess = useMemo(() => guessColumns(rows), [rows]), cols = columns ?? guess.columns;
  const read: LineRead[] = useMemo(() => (lift ? (typeof lift === "string" ? [{ line: 0, text: "", problem: lift }] : lift) : table ? readTable(rows, cols, guess.head) : parseWordList(text, loose)), [table, rows, cols, guess, text, loose, lift]);
  const plan = useMemo(() => planImport(vault, path, read.flatMap((r): Draft[] => (r.draft ? [r.draft] : [])), () => newId()), [read, vault, version, path]);   // eslint-disable-line react-hooks/exhaustive-deps
  const bad = read.filter((r) => r.problem), n = plan.add.length + plan.update.length;
  const go = async () => { setBusy(true); const ok = await onSave(`Bring in ${n} word${n === 1 ? "" : "s"}`, [...plan.add, ...plan.update]); setBusy(false); if (ok) onClose(); };
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && !text && onClose()}>
      <div className="modal wide canvas-import" role="dialog" aria-label={`Bring words into ${title}`} data-testid="import-words">
        <header className="modal-head"><h3>Bring words into {title}</h3><div className="spacer" /><button className="icon" onClick={onClose} aria-label="Close">×</button></header>
        <input ref={file} type="file" accept=".csv,.tsv,.txt,.md,.lift,.xml,text/plain,text/csv" hidden data-testid="words-file" onChange={(e) => { const f = e.currentTarget.files?.[0]; e.currentTarget.value = ""; if (f) void f.text().then((t) => put(t)); }} />
        <div className="ci-body">
          <div className="ci-opts le-import">
            <div className="wk-actions"><button onClick={() => file.current?.click()}>Choose a file…</button>{inNote > 0 && <button onClick={() => put(splitNote(vault.get(path)!.text).body, true)} data-testid="words-from-note">Read the {inNote} in {title}'s note</button>}</div>
            <textarea autoFocus rows={14} value={text} spellCheck={false} aria-label="Words" placeholder={"hlaf n. bread; loaf\nláfa /ˈlaːfa/ n. sea < Proto-Erathic lapa\n- Nahr - Ocean\n\nor paste from a spreadsheet"} onChange={(e) => { setText(e.target.value); setColumns(null); setLoose(false); }} data-testid="words-text" />
            {lift && <div className="muted small">A LIFT file, from a dictionary program</div>}{text.trim() && !lift && <div className="seg" role="group" aria-label="Read as"><button className={table ? "" : "on"} onClick={() => setAs("list")}>A word a line</button><button className={table ? "on" : ""} onClick={() => setAs("table")}>Columns</button></div>}
            {table && <div className="le-form">{cols.map((c, i) => <label key={i} title={(guess.head ? rows[1] : rows[0])?.[i]}><span>{guess.head ? rows[0][i] || `Column ${i + 1}` : rows[0]?.[i] ?? `Column ${i + 1}`}</span><select value={c} onChange={(e) => setColumns(cols.map((x, j) => (j === i ? (e.target.value as Column | "") : x === e.target.value ? "" : x)))}><option value="">leave out</option>{(Object.keys(COLUMNS) as Column[]).filter((k) => k !== "id").map((k) => <option key={k} value={k}>{COLUMNS[k]}</option>)}</select></label>)}</div>}
          </div>
          <div className="ci-plan"><div className="ci-list" data-testid="words-plan">
            {bad.length > 0 && <><h4>Can't be read ({bad.length})</h4><ul className="small">{bad.slice(0, 30).map((r) => <li key={r.line} className="le-issue">Line {r.line + 1}: {r.problem} <span className="muted">{r.text.slice(0, 80)}</span></li>)}</ul></>}
            {plan.update.length > 0 && <><h4>Add to ({plan.update.length})</h4><ul>{plan.update.slice(0, 200).map((e) => <li key={e.id}><b>{e.form}</b> <span className="muted">{gloss(e)}</span></li>)}</ul></>}
            {plan.add.length > 0 && <><h4>New ({plan.add.length})</h4><ul>{plan.add.slice(0, 500).map((e) => <li key={e.id}><b>{[e.form, ...(e.variants ?? [])].join(", ")}</b> {e.pos && <i className="muted">{e.pos}. </i>}<span className="muted">{gloss(e) || "no meaning"}</span></li>)}</ul></>}
          </div></div>
        </div>
        <footer><span className="muted" data-testid="words-summary">{!text.trim() ? "" : n ? `Adds ${plan.add.length}, fills in ${plan.update.length}${plan.same ? `; ${plan.same} are there already` : ""}` : plan.same ? "All of them are there already" : "Nothing to bring in yet"}</span><div className="spacer" /><button onClick={onClose}>Cancel</button><button className="primary" disabled={busy || !n} onClick={() => void go()} data-testid="words-go">Bring in</button></footer>
      </div>
    </div>
  );
}
