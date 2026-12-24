/**
 * The table view (design §10.4): the notes of one type as rows, their properties as columns,
 * as they stand at the time cursor. Cells edit the note's frontmatter in place.
 */
import { useEffect, useMemo, useState } from "react";
import { expectedFields, isFilled, noteHere } from "@worldbuilder/core";
import type { Cursor, FieldDef, Mutation, NoteRecord, Vault } from "@worldbuilder/core";
import { colorOf } from "./mapstyle.ts";
import { textToValue, valueToText } from "./PropertiesForm.tsx";

interface Props {
  vault: Vault;
  version: number;
  cursor: Cursor;
  match: ((n: NoteRecord) => boolean) | null;
  selected: string | null;
  onSelect: (path: string) => void;
  run: (label: string, ms: Mutation[]) => Promise<boolean>;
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
  const commit = async () => {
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
    <th key={key || "_title"} onClick={() => setSort((s) => ({ key, dir: s.key === key ? (-s.dir as 1 | -1) : 1 }))} title={f ? `${f.type}${f.relation ? ` (${f.relation})` : ""}${f.temporal ? ", changes over time" : ""}` : key.startsWith(HERE) ? "The environment where the note is; read-only" : "not in the schema"}
      aria-sort={sort.key === key ? (sort.dir === 1 ? "ascending" : "descending") : "none"} className={f ? "" : "extra"}>
      {label}{f?.secret && <span className="gm">GM</span>}{sort.key === key ? (sort.dir === 1 ? " ▲" : " ▼") : ""}
    </th>
  );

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
              <label key={c.key} className="chk"><input type="checkbox" checked={isShown(c)} onChange={() => choose(isShown(c) ? [...shownKeys].filter((k) => k !== c.key) : [...shownKeys, c.key])} /> {c.here ? `${c.here} (where it is)` : c.key}{!c.field && !c.here && <span className="muted"> (not in schema)</span>}</label>
            ))}
          </div>
        </details>
        <button onClick={exportCsv} title="Save these rows and columns as a CSV file">Export CSV</button>
      </div>
      <div className="table-scroll">
        <table className="notes-table">
          <thead><tr>{head("", "Name")}{cols.map((c) => head(c.key, c.here ? `${c.here} here` : c.key, c.field))}</tr></thead>
          <tbody>
            {sorted.map((n) => {
              const absent = cursor !== null && !vault.time.exists(n, cursor);
              return (
                <tr key={n.path} className={(n.path === p.selected ? "sel " : "") + (absent ? "absent" : "")} title={absent ? "Doesn't exist at the time cursor" : undefined}>
                  <td className="name"><button className="linkish" onClick={() => p.onSelect(n.path)}>{n.title}</button></td>
                  {cols.map((c) => {
                    const v = cell(n, c.key);
                    const eff = c.here ? undefined : vault.time.effectiveKey(n, c.key, cursor);
                    const dated = !!eff && isDatedKey(eff);
                    const isEd = editing?.path === n.path && editing.key === c.key;
                    if (isEd) return (
                      <td key={c.key} className="editing">
                        <input autoFocus value={editing.text} aria-label={`${c.key} of ${n.title}`} list={c.field?.type === "enum" ? `enum-${c.key}` : undefined}
                          onChange={(e) => setEditing({ ...editing, text: e.target.value })}
                          onKeyDown={(e) => { if (e.key === "Enter") void commit(); else if (e.key === "Escape") setEditing(null); }} onBlur={() => void commit()} />
                        {c.field?.type === "enum" && <datalist id={`enum-${c.key}`}>{c.field.values?.map((x) => <option key={x} value={x} />)}</datalist>}
                      </td>
                    );
                    const l = linkName(v);
                    const lp = l ? vault.resolve(l) : undefined;
                    const editable = !readOnly && !c.here && !dated && !Array.isArray(v) && (v === undefined || v === null || typeof v !== "object");
                    return (
                      <td key={c.key} className={(dated ? "dated " : "") + (typeof v === "number" ? "num" : "")}
                        title={c.here ? "From the environment where the note is" : dated ? `${eff}: a dated value. Edit its dates in the note panel.` : editable ? "Double-click to edit" : undefined}
                        onDoubleClick={() => editable && setEditing({ path: n.path, key: c.key, text: l && c.field?.type === "link" ? l : valueToText(n.data[c.key]) })}>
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
