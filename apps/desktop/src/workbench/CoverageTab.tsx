/** What has been written about each nation, by type and by century (WORKBENCH.md §5.4). */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  coverageMutations, inWorkbench, meantEmpty, newMember, placeMutations, placings, shortTitle,
  type Cell, type Coverage, type CoverageRow, type NoteRecord, type Vault, type VaultPath,
} from "@worldbuilder/core";
import type { NewNoteRequest } from "../NewNoteDialog.tsx";
import { colorOf } from "../mapstyle.ts";
import { useEscape } from "../util.ts";
import { More, PAGE, type WorkbenchPrefs, type WorkbenchProps } from "./WorkbenchView.tsx";

type Props = WorkbenchProps & { grid: Coverage; set: (x: Partial<WorkbenchPrefs>) => void };
const plural = (k: number, one: string) => `${k} ${one}${k === 1 ? "" : "s"}`;
const HOW = { self: "", property: "", border: "by its place on the map", folder: "by folder", none: "" };

export function CoverageTab(p: Props) {
  const { grid, vault, prefs, set, onNewNote } = p;
  const [settings, setSettings] = useState(false);
  const [placing, setPlacing] = useState<NoteRecord[] | null>(null);
  const typeName = (t: string) => vault.schemas.resolve(t)?.name ?? t;
  const one = typeName(grid.type).toLowerCase();
  const columns = [...grid.columns.map((n) => ({ path: n.path, name: shortTitle(vault, n.title) })), { path: "", name: `No ${one}` }];
  /** An empty cell may then only be filtered out, so it doesn't offer to write the first. */
  const filtered = !!prefs.scoped && !!p.match;
  const nameOf = (path: VaultPath) => columns.find((c) => c.path === path)?.name ?? path;
  const century = (k: number) => `${k}–${k + 99}`;
  const guessed = useMemo(() => {
    const m = new Map<string, NoteRecord>();
    for (const r of grid.rows) for (const c of r.cells.values()) for (const x of c.notes) if (x.how === "folder") m.set(x.note.path, x.note);
    return [...m.values()];
  }, [grid]);

  const at = prefs.cell;
  const row = at && (at.grid === "history" ? grid.history.find((r) => String(r.key) === at.row) : grid.rows.find((r) => r.key === at.row));
  const cell = at && row?.cells.get(at.column);
  const open = (g: "types" | "history", key: string, column: string) => set({ cell: at && at.grid === g && at.row === key && at.column === column ? undefined : { grid: g, row: key, column } });
  const create = (type: string, column: VaultPath) => onNewNote(memberRequest(vault, type, column));
  if (!grid.columns.length) return (
    <>
      <div className="empty" data-testid="wk-empty">No note is a {one} yet. The columns of this grid can be another type. <button onClick={() => setSettings(true)}>Choose…</button></div>
      {settings && <SettingsDialog {...p} onClose={() => setSettings(false)} />}
    </>
  );
  const list = at && cell && <CellList key={`${at.grid}:${at.row}:${at.column}`} {...p} cell={cell} dates={at.grid === "history"}
    title={`${at.grid === "history" ? century(Number(at.row)) : typeName(at.row)} · ${nameOf(at.column)}`} onPlace={setPlacing} onClose={() => set({ cell: undefined })}
    onCreate={at.grid === "types" && at.column ? () => create(at.row, at.column) : undefined} />;
  return (
    <>
      <div className="wk-head">
        <p className="muted">How many notes each {one} has. Click a number to see them{filtered ? ". Only notes that match the filter are counted." : ", or an empty cell to write the first."}</p>
        <div className="wk-actions"><button onClick={() => setSettings(true)} data-testid="coverage-settings">Columns and rows…</button></div>
      </div>
      <Grid label={`Notes by ${one}`} testid="coverage-grid" columns={columns} rows={grid.rows} rowName={(k) => typeName(k)} dot={(k) => colorOf(vault, k)}
        on={at?.grid === "types" ? at : undefined} onOpen={(k, c) => open("types", k, c)} onEmpty={filtered ? undefined : create} meant={(k, c) => meantEmpty(vault.get(c)!, k)}
        emptyTitle={(k, c) => `${meantEmpty(vault.get(c)!, k) ? "Meant to be empty, says not-needed in its note. " : ""}New ${typeName(k).toLowerCase()} in ${nameOf(c)}…`} />
      {guessed.length > 0 && <p className="muted small">Dotted underline: some are counted there only because of the folder they're in, {guessed.length} in all. <button className="linkish" onClick={() => setPlacing(guessed)} data-testid="place-all">Write these as properties…</button></p>}
      {at?.grid === "types" && list}
      <h4 className="wk-section">History</h4>
      {grid.history.length
        ? <>
            <p className="muted">Dated notes, by the century they begin in.</p>
            <Grid label="Dated notes by century" testid="history-grid" columns={columns} rows={grid.history} rowName={century} gap={(a, b) => `${a}–${b + 99}`} on={at?.grid === "history" ? at : undefined} onOpen={(k, c) => open("history", String(k), c)} />
            {at?.grid === "history" && list}
          </>
        : <p className="muted">No note has a date yet.</p>}
      {settings && <SettingsDialog {...p} onClose={() => setSettings(false)} />}
      {placing && <PlaceDialog {...p} notes={placing} one={one} onClose={() => setPlacing(null)} />}
    </>
  );
}

/** What the New note dialog starts with for a note of a nation. */
export function memberRequest(vault: Vault, type: string, column: VaultPath): NewNoteRequest {
  const m = newMember(vault, type, column);
  return { name: "", type, folder: m.folder, props: m.props, what: `in ${shortTitle(vault, vault.get(column)!.title)}`, folderFor: (t) => newMember(vault, t, column).folder };
}

interface GridProps<K> {
  label: string; testid: string;
  columns: { path: VaultPath; name: string }[];
  rows: CoverageRow<K>[];
  rowName: (k: K) => string;
  dot?: (k: K) => string;
  /** Names a run of centuries with nothing in it. */
  gap?: (from: number, to: number) => string;
  on?: { row: string; column: string };
  onOpen: (k: K, column: VaultPath) => void;
  onEmpty?: (k: K, column: VaultPath) => void;
  emptyTitle?: (k: K, column: VaultPath) => string;
  /** Is an empty cell meant to be? */
  meant?: (k: K, column: VaultPath) => boolean;
}

function Grid<K extends string | number>({ label, testid, columns, rows, rowName, dot, gap, on, onOpen, onEmpty, emptyTitle, meant }: GridProps<K>) {
  const most = Math.max(1, ...rows.flatMap((r) => [...r.cells.values()].map((c) => c.notes.length)));
  /** Arrow keys go from cell to cell. */
  const onKeyDown = (e: KeyboardEvent<HTMLTableElement>) => {
    const step = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] }[e.key];
    const td = (e.target as HTMLElement).closest("td"), tr = td?.closest("tr");
    if (!step || !td || !tr) return;
    e.preventDefault(); e.stopPropagation();
    const lines = [...e.currentTarget.tBodies[0].rows], x = td.cellIndex;
    const button = (r?: HTMLTableRowElement, c = x) => r?.cells[c]?.querySelector<HTMLElement>("button");
    if (step[0]) { for (let i = lines.indexOf(tr) + step[0]; i >= 0 && i < lines.length; i += step[0]) { const b = button(lines[i]); if (b) return b.focus(); } return; }
    for (let i = x + step[1]; i > 0 && i < tr.cells.length; i += step[1]) { const b = button(tr, i); if (b) return b.focus(); }
  };
  const missing = (r: CoverageRow<K>, i: number) => {
    const prev = rows[i - 1];
    if (!gap || !prev || Number(r.key) - Number(prev.key) <= 100) return null;
    return <tr key={`gap-${r.key}`} className="wk-gap"><th scope="row">{gap(Number(prev.key) + 100, Number(r.key) - 100)}</th><td colSpan={columns.length}>nothing dated</td></tr>;
  };
  return (
    <div className="wk-grid-box">
      <table className="wk-grid" aria-label={label} onKeyDown={onKeyDown} data-testid={testid}>
        <thead><tr><td />{columns.map((c) => <th key={c.path} scope="col" className={c.path ? "" : "none"} title={c.name}><span>{c.name}</span></th>)}</tr></thead>
        {/* one body, so the arrow keys can walk its rows */}
        <tbody>{rows.flatMap((r, i) => [
          missing(r, i),
          <tr key={r.key}>
            <th scope="row">{dot && <span className="dot" style={{ background: dot(r.key) }} />}{rowName(r.key)}</th>
            {columns.map((c) => {
              const x = r.cells.get(c.path), k = x?.notes.length ?? 0;
              const where = `${rowName(r.key)}, ${c.name}`;
              if (!x) return <td key={c.path}>{onEmpty && c.path ? <button className="wk-empty" onClick={() => onEmpty(r.key, c.path)} title={emptyTitle?.(r.key, c.path)} aria-label={emptyTitle?.(r.key, c.path)}>{meant?.(r.key, c.path) ? "–" : "+"}</button> : <span className="muted" aria-label="none">·</span>}</td>;
              const said = `${where}: ${plural(k, "note")}${x.byFolder ? `, ${x.byFolder} by folder` : ""}`;
              return <td key={c.path}><button className={(on?.row === String(r.key) && on.column === c.path ? "on" : "") + (x.byFolder ? " guess" : "")} aria-expanded={on?.row === String(r.key) && on.column === c.path}
                style={{ background: `color-mix(in srgb, var(--accent) ${Math.round(8 + 34 * Math.sqrt(k / most))}%, transparent)` }} onClick={() => onOpen(r.key, c.path)} title={said} aria-label={said}>{k}</button></td>;
            })}
          </tr>,
        ])}</tbody>
      </table>
    </div>
  );
}

/** The notes of one cell. */
function CellList({ cell, title, dates, vault, onOpen, selected, onPlace, onClose, onCreate }: Props & { cell: Cell; title: string; dates: boolean; onPlace: (ns: NoteRecord[]) => void; onClose: () => void; onCreate?: () => void }) {
  const [limit, setLimit] = useState(PAGE);
  const box = useRef<HTMLElement>(null);
  // bring it into view in this panel only: scrollIntoView can move the whole app when the list is long
  useEffect(() => {
    const el = box.current, pane = el?.closest<HTMLElement>(".wk-body");
    if (!el || !pane) return;
    const a = el.getBoundingClientRect(), b = pane.getBoundingClientRect();
    if (a.bottom > b.bottom) pane.scrollTop += Math.min(a.bottom - b.bottom, a.top - b.top - 40);
  }, []);
  const date = (n: NoteRecord) => { const s = vault.time.noteTime(n).start; return s ? vault.calendars.format(s.from, s.precision) : ""; };
  const guesses = cell.notes.filter((x) => x.how === "folder").map((x) => x.note);
  return (
    <section ref={box} className="wk-cell" data-testid="cell-list">
      <div className="wk-head">
        <b>{title}</b><span className="muted small">{plural(cell.notes.length, "note")}{cell.byFolder > 0 && `, ${cell.byFolder} by folder`}</span>
        <div className="spacer" />
        <div className="wk-actions">
          {guesses.length > 0 && <button onClick={() => onPlace(guesses)} data-testid="place-cell">Write these as properties…</button>}
          {onCreate && <button onClick={onCreate}>New…</button>}
          <button onClick={onClose}>Close</button>
        </div>
      </div>
      <ul>{cell.notes.slice(0, limit).map(({ note, how }) => (
        <li key={note.path}><button className={"linkish wk-main" + (selected === note.path ? " on" : "")} onClick={() => onOpen(note.path)} title={note.path}>{note.title}</button>
          <span className="muted small">{[dates ? date(note) : "", HOW[how]].filter(Boolean).join(" · ")}</span></li>
      ))}</ul>
      <More total={cell.notes.length} shown={limit} onMore={() => setLimit(limit + PAGE)} />
    </section>
  );
}

/** Turn guesses from folders into properties: see each first, then one undo step. */
function PlaceDialog({ vault, version, run, notes, one, onClose }: Props & { notes: NoteRecord[]; one: string; onClose: () => void }) {
  useEscape(onClose);
  const plan = useMemo(() => placings(vault, notes.map((n) => vault.get(n.path)).filter((n): n is NoteRecord => !!n)), [vault, version, notes]);   // eslint-disable-line react-hooks/exhaustive-deps
  const [off, setOff] = useState(() => new Set(plan.set.filter((x) => x.outside).map((x) => x.note.path)));
  const [busy, setBusy] = useState(false), [failed, setFailed] = useState(false);
  const chosen = plan.set.filter((x) => !off.has(x.note.path));
  const flip = (path: string) => { const s = new Set(off); if (!s.delete(path)) s.add(path); setOff(s); };
  const go = async () => { setBusy(true); const ok = await run(`Write the ${one} of ${plural(chosen.length, "note")}`, placeMutations(chosen)); setBusy(false); if (ok) onClose(); else setFailed(true); };
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal wide wk-relink" role="dialog" aria-label="Write folder guesses as properties" data-testid="place-dialog">
        <h3>Write these as properties</h3>
        <p className="muted">These notes are counted by the folder they're in. As a property, maps, queries and boards can use it too. Untick any that are wrong.</p>
        {failed && <div className="banner error" role="alert">Nothing was changed: a note changed in the meantime or couldn't be saved.</div>}
        <ul className="wk-lines" data-testid="place-lines">{plan.set.map((x) => (
          <li key={x.note.path}><label className="chk"><input type="checkbox" checked={!off.has(x.note.path)} onChange={() => flip(x.note.path)} /> <b>{x.note.title}</b> <span className="muted">{x.key}: {[x.value].flat().join(", ")}</span></label>
            {x.outside && <div className="wk-gm">On the map it lies outside that border</div>}</li>
        ))}</ul>
        {plan.cannot.length > 0 && <p className="muted">{plural(plan.cannot.length, "note")} can't be written this way, because the type has no property for it or the note already says something there: {plan.cannot.slice(0, 5).map((n) => n.title).join(", ")}{plan.cannot.length > 5 && " and others"}.</p>}
        <div className="modal-buttons">
          <button onClick={onClose}>Cancel</button>
          <button className="primary" disabled={busy || !chosen.length} onClick={() => void go()} data-testid="place-go">Change {plural(chosen.length, "note")}</button>
        </div>
      </div>
    </div>
  );
}

/** Which type the columns are, and which types are rows. Saved in the vault, for everyone who works on it. */
function SettingsDialog({ vault, run, grid, onClose }: Props & { onClose: () => void }) {
  useEscape(onClose);
  const s = vault.workbench.coverage, sch = vault.schemas;
  const [columns, setColumns] = useState(grid.type);
  const [rows, setRows] = useState(() => s.rows.filter((t) => sch.has(t)));
  const [out, setOut] = useState(s.leaveOut);
  const [failed, setFailed] = useState(false);
  const notes = useMemo(() => {
    const m = new Map<string, number>();
    for (const n of vault.notes.values()) if (inWorkbench(vault, n) && sch.has(n.type)) m.set(n.type, (m.get(n.type) ?? 0) + 1);
    return m;
  }, [vault, sch]);
  const name = (t: string) => sch.resolve(t)?.name ?? t;
  const types = [...new Set([...notes.keys(), ...rows])].filter((t) => !sch.isA(t, columns)).sort((a, b) => name(a).localeCompare(name(b)));
  const candidates = [...new Set([...sch.types().filter((t) => [...notes.keys()].some((k) => sch.isA(k, t))), columns])].sort((a, b) => name(a).localeCompare(name(b)));
  /** The ticked type that would count this one. */
  const parent = (t: string) => { for (let x = sch.byType.get(t)?.extends, k = 0; x && k < 20; x = sch.byType.get(x)?.extends, k++) if (rows.includes(x)) return x; return undefined; };
  const save = async () => {
    // rows this world has no type for stay as they were
    const ms = coverageMutations(vault, { columns, rows: [...s.rows.filter((t) => rows.includes(t) || !sch.has(t)), ...rows.filter((t) => !s.rows.includes(t))], leaveOut: out.filter((t) => !rows.includes(t)) });
    if (!ms.length || await run("Choose the columns and rows of Coverage", ms)) onClose(); else setFailed(true);
  };
  const broken = vault.workbench.errors.length > 0;
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal wide wk-relink" role="dialog" aria-label="Columns and rows" data-testid="coverage-dialog">
        <h3>Columns and rows</h3>
        <label>One column for each <select value={columns} onChange={(e) => setColumns(e.target.value)} data-testid="coverage-columns">{candidates.map((t) => <option key={t} value={t}>{name(t)}</option>)}</select></label>
        <p className="muted">A row for each of these. A row counts the types that extend it too, unless they have their own row or are left out.</p>
        <ul className="wk-lines wk-rows">{types.map((t) => {
          const on = rows.includes(t), by = parent(t), left = out.includes(t);
          return (
            <li key={t}><label className="chk"><input type="checkbox" checked={on} onChange={() => setRows(on ? rows.filter((x) => x !== t) : [...rows, t])} data-testid={`row-${t}`} /> {name(t)} <span className="muted small">{notes.get(t) ?? "none"}</span></label>
              {!on && by && <span className="muted small">{left ? "left out" : `counted under ${name(by)}`} <button className="linkish" onClick={() => setOut(left ? out.filter((x) => x !== t) : [...out, t])}>{left ? `Count under ${name(by)}` : "Leave out"}</button></span>}</li>
          );
        })}</ul>
        {(failed || broken) && <div className="banner error" role="alert">{broken ? "workbench.yaml has a mistake in it. Correct that first." : "This couldn't be saved."}</div>}
        <div className="modal-buttons">
          <button onClick={onClose}>Cancel</button>
          <button className="primary" disabled={broken || !rows.length} onClick={() => void save()} data-testid="coverage-save">Save</button>
        </div>
      </div>
    </div>
  );
}
