/**
 * The table view (design §10.4): the notes of one type as rows, their properties as columns,
 * as they stand at the time cursor. Cells edit the note's frontmatter in place.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { expectedFields, isFilled, noteHere } from "@worldbuilder/core";
import type { Cursor, FieldDef, Mutation, NoteRecord, Vault } from "@worldbuilder/core";
import { colorOf } from "./mapstyle.ts";
import { fieldName, fieldTip } from "./fieldnames.ts";
import { textToValue, valueToText } from "./PropertiesForm.tsx";

interface Props {
  vault: Vault;
  version: number;
  cursor: Cursor;
  match: ((n: NoteRecord) => boolean) | null;
  selected: string | null;
  onSelect: (path: string) => void;
  run: (label: string, ms: Mutation[]) => Promise<boolean>;
  /** Give several notes a property together; `key`: the column in hand. */
  onSetProperty?: (paths: string[], key?: string) => void;
  /** The filter's button, for the panel's bar. */
  filterControl?: React.ReactNode;
  /** Remembered per vault: the type last shown, and the columns chosen for each type. */
  initial?: TablePrefs;
  onPrefs?: (p: { type: string; columns: Record<string, string[]> }) => void;
}
export interface TablePrefs { type?: string; columns?: Record<string, string[]> }
/** How many columns a type starts with. */
const START_COLUMNS = 8;

/** Keys the table never shows as columns: placement, time and Obsidian's own. */
const TECHNICAL = new Set(["type", "space", "coords", "shape", "path", "fc-date", "fc-start", "fc-end", "fc-calendar", "fc-display-name", "aliases", "tags", "cssclasses", "image", "icon", "map"]);
const isDatedKey = (k: string) => k.includes("@");
/** The target of a value that is one link and nothing else (`"[[Varn]]"`, `"[[Varn|the city]]"`). */
const linkName = (v: unknown) => (typeof v === "string" ? /^\s*!?\[\[([^\]|#^]+)[^\]]*\]\]\s*$/.exec(v)?.[1].trim() ?? null : null);
const INLINE_LINK = /!?\[\[([^\]|]+?)(?:\|([^\]]+))?\]\]/g;
/** Text with its links written as their display text: `"[[Gulstad, City of Gold|Gulstad]] is founded"` → "Gulstad is founded". */
const plainText = (s: string) => s.replace(INLINE_LINK, (_m, t: string, a?: string) => (a ?? t.split(/[#^]/)[0]).trim());
/** How a value reads in a cell, for sorting and CSV. */
const cellText = (v: unknown) => linkName(v) ?? plainText(valueToText(v));

/** Read-only columns: an attribute of the environment where the note is. */
const HERE = "here:";
type Col = { key: string; field?: FieldDef; here?: string };

export function TableView(p: Props) {
  const { vault, cursor } = p;
  // types in use, most notes first
  const types = useMemo(() => {
    // a type counts its subtypes' notes too (a battle is an event)
    const own = new Map<string, number>();
    for (const n of vault.notes.values()) if (n.type) own.set(n.type, (own.get(n.type) ?? 0) + 1);
    const all = new Set([...own.keys(), ...vault.schemas.types()]);
    const c = new Map<string, number>();
    for (const t of all) for (const [u, k] of own) if (vault.schemas.isA(u, t)) c.set(t, (c.get(t) ?? 0) + k);
    return [...c].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [vault, p.version]);
  const [type, setType] = useState(() => p.initial?.type && types.some(([t]) => t === p.initial!.type) ? p.initial.type : types[0]?.[0] ?? "");
  /** Type → the columns chosen for it; a type not here shows its first few. */
  const [chosen, setChosen] = useState<Record<string, string[]>>(() => p.initial?.columns ?? {});
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 }>({ key: "", dir: 1 });
  const [editing, setEditing] = useState<{ path: string; key: string; text: string } | null>(null);
  const [onlyNow, setOnlyNow] = useState(false);
  useEffect(() => { p.onPrefs?.({ type, columns: chosen }); }, [type, chosen]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (type && !types.some(([t]) => t === type) && types[0]) setType(types[0][0]); }, [types, type]);

  const rows = useMemo(() => {
    const out: NoteRecord[] = [];
    for (const n of vault.notes.values()) {
      if (n.type !== type && !vault.schemas.isA(n.type, type)) continue;
      if (p.match && !p.match(n)) continue;
      if (onlyNow && cursor !== null && !vault.time.exists(n, cursor)) continue;
      out.push(n);
    }
    return out;
  }, [vault, p.version, type, p.match, onlyNow, cursor]);

  // schema fields first, then any other property these notes use
  const allCols = useMemo<Col[]>(() => {
    const fields = vault.schemas.resolve(type)?.fields ?? [];
    const cols: Col[] = fields.filter((f) => !TECHNICAL.has(f.name)).map((f) => ({ key: f.name, field: f }));
    const seen = new Set(cols.map((c) => c.key));
    const extra = new Map<string, number>();
    for (const n of rows) for (const k of Object.keys(n.data)) {
      const base = k.split("@")[0];
      if (!seen.has(base) && !TECHNICAL.has(base)) extra.set(base, (extra.get(base) ?? 0) + 1);
    }
    for (const [k] of [...extra].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) cols.push({ key: k, field: vault.schemas.field(type, k) });
    if (rows.some((n) => vault.time.placeAt(n, cursor) || vault.shapeAt(n, cursor))) for (const a of vault.environment.attributes.values()) cols.push({ key: HERE + a.name, here: a.name });
    return cols;
  }, [vault, p.version, type, rows]);
  // to begin with: what these notes are expected to have, then what most of them have filled in
  const first = useMemo(() => {
    const filled = new Map<string, number>();
    for (const n of vault.notes.values()) {
      if (n.type !== type && !vault.schemas.isA(n.type, type)) continue;
      for (const k of new Set(Object.keys(n.data).filter((x) => isFilled(vault, n.data[x])).map((x) => x.split("@")[0]))) filled.set(k, (filled.get(k) ?? 0) + 1);
    }
    const expected = expectedFields(vault, type).map((f) => [...f.names].sort((a, b) => (filled.get(b) ?? 0) - (filled.get(a) ?? 0))[0]);
    const rest = allCols.filter((c) => !c.here && !expected.includes(c.key)).map((c) => c.key).sort((a, b) => (filled.get(b) ?? 0) - (filled.get(a) ?? 0));
    const have = new Set(allCols.map((c) => c.key));
    return [...expected.filter((k) => have.has(k)), ...rest].slice(0, START_COLUMNS);
  }, [vault, p.version, type, allCols]);
  const shownKeys = new Set(chosen[type] ?? first);
  const isShown = (c: Col) => shownKeys.has(c.key);
  const cols = [...shownKeys].map((k) => allCols.find((c) => c.key === k)).filter((c): c is Col => !!c);
  const choose = (keys: string[] | null) => setChosen((x) => { const { [type]: _, ...rest } = x; return keys ? { ...rest, [type]: keys } : rest; });

  const cell = (n: NoteRecord, key: string) => (key.startsWith(HERE) ? noteHere(vault, n, key.slice(HERE.length), cursor)?.value : vault.time.valueAt(n, key, cursor));
  const sorted = useMemo(() => {
    const k = sort.key;
    const val = (n: NoteRecord): string | number => {
      if (!k) return n.title.toLowerCase();
      const v = cell(n, k);
      if (typeof v === "number") return v;
      return cellText(v).toLowerCase();
    };
    return [...rows].sort((a, b) => {
      const x = val(a), y = val(b);
      if (x === "" && y !== "") return 1;
      if (y === "" && x !== "") return -1;
      return (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true })) * sort.dir;
    });
  }, [rows, sort, cursor]);   // eslint-disable-line react-hooks/exhaustive-deps

  const readOnly = vault.player;
  /** Text with links in it: the text as written, each link as its display text (a button when the note exists). */
  const richText = (s: string) => {
    if (!s.includes("[[")) return s;
    const out: (string | React.ReactElement)[] = [];
    let at = 0, k = 0;
    for (const m of s.matchAll(INLINE_LINK)) {
      if (m.index! > at) out.push(s.slice(at, m.index));
      const target = m[1].split(/[#^]/)[0].trim(), shown = (m[2] ?? target).trim(), path = vault.resolve(target);
      out.push(path ? <button key={k++} className="linkish" onClick={() => p.onSelect(path)}>{shown}</button> : shown);
      at = m.index! + m[0].length;
    }
    if (at < s.length) out.push(s.slice(at));
    return out;
  };
  // ---- as in a spreadsheet: arrows move, Enter edits, Tab goes on
  const box = useRef<HTMLDivElement>(null);
  const colKeys = ["", ...cols.map((c) => c.key)];
  const [cur, setCur] = useState<{ path: string; key: string } | null>(null);
  /** Give the keyboard to the cell once it's drawn. */
  const toCell = useRef(false);
  useEffect(() => {
    if (!toCell.current || editing || !cur) return;
    toCell.current = false;
    const td = [...box.current!.querySelectorAll<HTMLElement>("td[data-cell]")].find((x) => x.dataset.cell === cur.key && x.parentElement!.dataset.path === cur.path);
    td?.focus({ preventScroll: true });
    td?.scrollIntoView({ block: "nearest", inline: "nearest" });
  });
  const goCell = (path: string, key: string) => { toCell.current = true; setCur({ path, key }); };
  const canEdit = (n: NoteRecord, c: Col | undefined) => {
    if (!c || readOnly || c.here || n.errors.length) return false;
    const v = cell(n, c.key), eff = vault.time.effectiveKey(n, c.key, cursor);
    return !(eff && isDatedKey(eff)) && !Array.isArray(v) && (v === undefined || v === null || typeof v !== "object");
  };
  const startEdit = (n: NoteRecord, c: Col, text?: string) => {
    const v = n.data[c.key], l = linkName(v);
    setCur({ path: n.path, key: c.key });
    setEditing({ path: n.path, key: c.key, text: text ?? (l && c.field?.type === "link" ? l : valueToText(v)) });
  };
  /** The cell so many rows and columns away; along a row it goes on in the next one. */
  const step = (from: { path: string; key: string }, dr: number, dc: number): boolean => {
    let r = sorted.findIndex((n) => n.path === from.path) + dr, k = colKeys.indexOf(from.key) + dc;
    if (dc && k >= colKeys.length) { k = 0; r++; } else if (dc && k < 0) { k = colKeys.length - 1; r--; }
    if (r < 0 || r >= sorted.length) return false;
    goCell(sorted[r].path, colKeys[k]);
    return true;
  };
  const onCellKey = (e: React.KeyboardEvent<HTMLElement>, n: NoteRecord, c: Col | undefined) => {
    if (e.target !== e.currentTarget) return;   // in the cell's own input or button
    const here = { path: n.path, key: c?.key ?? "" };
    const move = { ArrowDown: [1, 0], ArrowUp: [-1, 0], ArrowRight: [0, 1], ArrowLeft: [0, -1] }[e.key];
    const done = () => { e.preventDefault(); e.stopPropagation(); };
    if (e.key === " " && !readOnly) { done(); toggleRow(n.path); return; }
    if (e.key === "Escape" && picked.size) { done(); setPicked(new Set()); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (move) { done(); if (!(move[1] && colKeys.indexOf(here.key) + move[1] >= colKeys.length) && !(move[1] < 0 && here.key === "")) step(here, move[0], move[1]); }
    else if (e.key === "Tab") { if (step(here, 0, e.shiftKey ? -1 : 1)) done(); }
    else if (e.key === "Home" || e.key === "End") { done(); goCell(n.path, e.key === "Home" ? "" : colKeys.at(-1)!); }
    else if (e.key === "Enter" || e.key === "F2") { done(); if (c && canEdit(n, c)) startEdit(n, c); else p.onSelect(n.path); }
    else if (e.key === "Delete" && c && canEdit(n, c) && n.data[c.key] !== undefined) { done(); void p.run(`Remove ${c.key} from ${n.title}`, [{ kind: "deleteProperty", path: n.path, key: c.key }]); }
    else if (e.key.length === 1 && c && canEdit(n, c)) { done(); startEdit(n, c, e.key); }
  };
  // ---- rows picked for Set property…
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const lastPick = useRef<string | null>(null);
  const chosenRows = sorted.filter((n) => picked.has(n.path)).map((n) => n.path);
  const toggleRow = (path: string, range = false) => {
    const ps = sorted.map((n) => n.path), a = range && lastPick.current ? ps.indexOf(lastPick.current) : -1, b = ps.indexOf(path);
    setPicked((s) => {
      const next = new Set(s);
      if (a >= 0) for (const x of ps.slice(Math.min(a, b), Math.max(a, b) + 1)) next.add(x);
      else if (!next.delete(path)) next.add(path);
      return next;
    });
    lastPick.current = path;
  };

  const committing = useRef(false);
  /** Save what was typed, then go on to another cell. Leaving the box saves too, once. */
  const commit = async (dr = 0, dc = 0) => {
    if (!editing || committing.current) return;
    committing.current = true;
    if (dr || dc) { if (!step(editing, dr, dc)) toCell.current = true; }
    try { await save(); } finally { committing.current = false; }
  };
  const save = async () => {
    if (!editing) return;
    const n = vault.get(editing.path);
    setEditing(null);
    if (!n) return;
    const prev = n.data[editing.key];
    const field = vault.schemas.field(n.type, editing.key);
    let value: unknown = textToValue(editing.text, prev);
    if (field?.type === "number" && editing.text.trim() !== "") { const x = Number(editing.text.replace(/[,_ ]/g, "")); if (Number.isFinite(x)) value = x; }
    if (field?.type === "link" && editing.text.trim() && !/^\[\[/.test(editing.text.trim())) value = `[[${editing.text.trim()}]]`;
    if (valueToText(value) === valueToText(prev)) return;
    if (value === null) await p.run(`Remove ${editing.key} from ${n.title}`, [{ kind: "deleteProperty", path: n.path, key: editing.key }]);
    else await p.run(`Set ${editing.key} of ${n.title}`, [{ kind: "setProperty", path: n.path, key: editing.key, value }]);
  };

  const exportCsv = () => {
    const q = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
    const head = ["title", ...cols.map((c) => c.here ?? c.key)];
    const lines = [head.map(q).join(",")];
    for (const n of sorted) lines.push([n.title, ...cols.map((c) => { return cellText(cell(n, c.key)); })].map(q).join(","));
    const url = URL.createObjectURL(new Blob([lines.join("\n") + "\n"], { type: "text/csv" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: `${type || "notes"}.csv` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const head = (key: string, label: string, f?: FieldDef) => (
    <th key={key || "_title"} onClick={() => setSort((s) => ({ key, dir: s.key === key ? (-s.dir as 1 | -1) : 1 }))} title={f ? `${fieldTip(key, f)} · ${f.type}${f.relation ? ` (${f.relation})` : ""}${f.temporal ? ", changes over time" : ""}` : key.startsWith(HERE) ? "The environment where the note is; read-only" : key ? `${key}: not in the schema` : undefined}
      aria-sort={sort.key === key ? (sort.dir === 1 ? "ascending" : "descending") : "none"} className={f || !key ? "" : "extra"}>
      {label}{f?.secret && <span className="gm">GM</span>}{sort.key === key ? (sort.dir === 1 ? " ▲" : " ▼") : ""}
    </th>
  );

  const curShown = !!cur && colKeys.includes(cur.key) && sorted.some((n) => n.path === cur.path);
  const isCur = (n: NoteRecord, key: string) => cur?.path === n.path && cur.key === key;

  return (
    <div className="table-view" data-testid="table-view">
      <div className="table-bar">
        <label>Type <select value={type} onChange={(e) => { setType(e.target.value); setSort({ key: "", dir: 1 }); }} aria-label="Type" data-testid="table-type">
          {types.map(([t, c]) => <option key={t} value={t}>{t} ({c})</option>)}
        </select></label>
        <span className="dot" style={{ background: colorOf(vault, type) }} />
        {p.filterControl}
        <span className="muted">{rows.length} note{rows.length === 1 ? "" : "s"}{p.match ? " matching the filters" : ""}{cursor !== null ? `, values at ${vault.calendars.format(Math.floor(cursor))}` : ""}</span>
        {cursor !== null && <label className="chk"><input type="checkbox" checked={onlyNow} onChange={(e) => setOnlyNow(e.target.checked)} /> Only what exists then</label>}
        <div className="spacer" />
        <details className="cols-pick">
          <summary>Columns ({cols.length}/{allCols.length})</summary>
          <div className="popover">
            <div className="cols-all">
              <button onClick={() => choose(allCols.filter((c) => !c.here).map((c) => c.key))} data-testid="table-cols-all">Show all</button>
              <button disabled={!chosen[type]} onClick={() => choose(null)} title={`The ${START_COLUMNS} columns a type starts with`} data-testid="table-cols-reset">Back to the first {START_COLUMNS}</button>
            </div>
            {allCols.map((c) => (
              <label key={c.key} className="chk"><input type="checkbox" checked={isShown(c)} onChange={() => choose(isShown(c) ? [...shownKeys].filter((k) => k !== c.key) : [...shownKeys, c.key])} /> {c.here ? `${c.here} (where it is)` : <span title={c.key}>{fieldName(vault, type, c.key)}</span>}{!c.field && !c.here && <span className="muted"> (not in schema)</span>}</label>
            ))}
          </div>
        </details>
        {p.onSetProperty && chosenRows.length > 0 && (
          <span className="picked-rows" data-testid="table-picked"><b>{chosenRows.length} selected</b>
            <button className="primary" onClick={() => p.onSetProperty!(chosenRows, cur?.key && !cur.key.startsWith(HERE) ? cur.key : undefined)} data-testid="table-set">Set property…</button>
            <button className="icon" title="Select none (Escape)" onClick={() => setPicked(new Set())}>×</button></span>
        )}
        <button onClick={exportCsv} title="Save these rows and columns as a CSV file">Export CSV</button>
      </div>
      {!readOnly && sorted.length > 0 && <div className="table-hint muted small">Arrows move · Enter edits · Tab goes on · Space selects a row</div>}
      <div className="table-scroll" ref={box}>
        <table className="notes-table" role="grid">
          <thead><tr>{p.onSetProperty && <th className="pick"><input type="checkbox" aria-label="Select all rows" checked={sorted.length > 0 && chosenRows.length === sorted.length} ref={(el) => { if (el) el.indeterminate = chosenRows.length > 0 && chosenRows.length < sorted.length; }}
            onChange={(e) => setPicked(e.target.checked ? new Set(sorted.map((n) => n.path)) : new Set())} /></th>}{head("", "Name")}{cols.map((c) => head(c.key, c.here ? `${c.here} here` : fieldName(vault, type, c.key), c.field))}</tr></thead>
          <tbody>
            {sorted.map((n, ri) => {
              const absent = cursor !== null && !vault.time.exists(n, cursor);
              return (
                <tr key={n.path} data-path={n.path} aria-selected={picked.has(n.path)} className={(n.path === p.selected ? "sel " : "") + (picked.has(n.path) ? "picked " : "") + (absent ? "absent" : "")} title={absent ? "Doesn't exist at the time cursor" : undefined}>
                  {p.onSetProperty && <td className="pick"><input type="checkbox" tabIndex={-1} aria-label={`Select ${n.title}`} checked={picked.has(n.path)} onChange={() => {}} onClick={(e) => toggleRow(n.path, e.shiftKey)} /></td>}
                  <td className={"name" + (isCur(n, "") ? " cur" : "")} data-cell="" tabIndex={isCur(n, "") || (!curShown && ri === 0) ? 0 : -1} onFocus={(e) => { if (e.target === e.currentTarget && !isCur(n, "")) setCur({ path: n.path, key: "" }); }}
                    onKeyDown={(e) => onCellKey(e, n, undefined)}><button tabIndex={-1} className="linkish" onClick={() => p.onSelect(n.path)}>{n.title}</button></td>
                  {cols.map((c) => {
                    const v = cell(n, c.key);
                    const eff = c.here ? undefined : vault.time.effectiveKey(n, c.key, cursor);
                    const dated = !!eff && isDatedKey(eff);
                    const isEd = editing?.path === n.path && editing.key === c.key;
                    if (isEd) return (
                      <td key={c.key} className="editing">
                        <input autoFocus value={editing.text} aria-label={`${c.key} of ${n.title}`} list={c.field?.type === "enum" ? `enum-${c.key}` : undefined}
                          onChange={(e) => setEditing({ ...editing, text: e.target.value })}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") { e.preventDefault(); void commit(e.shiftKey ? -1 : 1, 0); }
                            else if (e.key === "Tab") { e.preventDefault(); void commit(0, e.shiftKey ? -1 : 1); }
                            else if (e.key === "Escape") { e.stopPropagation(); toCell.current = true; setEditing(null); }
                          }} onBlur={() => void commit()} />
                        {c.field?.type === "enum" && <datalist id={`enum-${c.key}`}>{c.field.values?.map((x) => <option key={x} value={x} />)}</datalist>}
                      </td>
                    );
                    const l = linkName(v);
                    const lp = l ? vault.resolve(l) : undefined;
                    const editable = canEdit(n, c);
                    return (
                      <td key={c.key} data-cell={c.key} tabIndex={isCur(n, c.key) ? 0 : -1} className={(dated ? "dated " : "") + (typeof v === "number" ? "num" : "") + (isCur(n, c.key) ? " cur" : "")}
                        onFocus={(e) => { if (e.target === e.currentTarget && !isCur(n, c.key)) setCur({ path: n.path, key: c.key }); }} onKeyDown={(e) => onCellKey(e, n, c)}
                        title={c.here ? "From the environment where the note is" : dated ? `${eff}: a dated value. Edit its dates in the note panel.` : editable ? "Enter or double-click to edit" : undefined}
                        onDoubleClick={() => editable && startEdit(n, c)}>
                        {lp ? <button className="linkish" onClick={() => p.onSelect(lp)}>{vault.get(lp)!.title}</button>
                          : Array.isArray(v) ? v.map((x, i) => { const xl = linkName(x), xp = xl ? vault.resolve(xl) : undefined; return <span key={i} className="cell-item">{xp ? <button className="linkish" onClick={() => p.onSelect(xp)}>{vault.get(xp)!.title}</button> : xl ?? richText(valueToText(x))}</span>; })
                          : typeof v === "boolean" ? (v ? "✓" : "–")
                          : typeof v === "number" ? v.toLocaleString(undefined, { maximumFractionDigits: Math.abs(v) >= 100 ? 0 : 2 })
                          : l ?? richText(valueToText(v))}
                        {dated && <span className="dated-mark" aria-hidden>◷</span>}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
        {sorted.length === 0 && <div className="center muted pad">No {type} notes{p.match ? " match the filters" : ""}.</div>}
      </div>
    </div>
  );
}
