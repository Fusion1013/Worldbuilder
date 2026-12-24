// The chronicle (HISTORY-UX.md §6): everything with a date as one list, in order. It reads like a
// history, its dates and values are edited in place, and it can be copied, also as players know it.
import { useEffect, useMemo, useRef, useState } from "react";
import { chronicle, chronicleHeading, chronicleMarkdown, chronicleText, playerVault, type ChronicleGroup, type ChronicleRow, type Cursor, type Lens, type Mutation, type NoteRecord, type Vault } from "@worldbuilder/core";
import { fieldName } from "../fieldnames.ts";
import { colorOf } from "../mapstyle.ts";
import { DateInput } from "../PropertyInputs.tsx";
import { PropertyInput } from "../PropertiesForm.tsx";
import { fieldFor } from "../SetProperty.tsx";
import { MenuList, SEP, type MenuItem } from "../workspace/Menu.tsx";
import type { HistoryEdits } from "./edits.ts";

const ROW = 28;
type Line = { head: string; i: number } | { head?: undefined; row: ChronicleRow; i: number };
interface View { group: ChronicleGroup; changes: boolean }

export function Chronicle({ vault, version, cursor, match, selected, onSelect, onCursor, edits, storeKey, focus, filterControl, viewControl, issues, gm, gmVersion, lens, onCopy }: {
  vault: Vault; version: number; cursor: Cursor; match: ((n: NoteRecord) => boolean) | null; selected: string | null;
  onSelect: (path: string | null) => void; onCursor: (t: Cursor) => void; edits?: HistoryEdits; storeKey?: string;
  /** Asked to show this note. */
  focus?: { path: string; nonce: number } | null;
  filterControl?: React.ReactNode; viewControl?: React.ReactNode; issues?: Map<string, unknown[]>;
  /** For "For players": the GM's vault, and what players know. */
  gm: Vault; gmVersion: number; lens: Lens;
  onCopy: (text: string, rows: number) => void;
}) {
  const saveKey = `wb.chronicle:${storeKey ?? ""}`;
  const [view, setViewRaw] = useState<View>(() => { try { return { group: "century", changes: true, ...JSON.parse(localStorage.getItem(saveKey) ?? "{}") }; } catch { return { group: "century", changes: true }; } });
  const setView = (v: View) => { setViewRaw(v); localStorage.setItem(saveKey, JSON.stringify(v)); };
  // what players may know, with everything secret taken out
  const [forPlayers, setForPlayers] = useState(false), [pv, setPv] = useState<Vault | null>(null);
  useEffect(() => {
    if (!forPlayers) { setPv(null); return; }
    let on = true;
    const h = window.setTimeout(() => void playerVault(gm, lens).then((v) => { if (on) setPv(v); }), 150);
    return () => { on = false; window.clearTimeout(h); };
  }, [forPlayers, gm, gmVersion, lens]);
  const waiting = forPlayers && !pv, shown = pv ?? vault, can = forPlayers ? undefined : edits;
  const rows = useMemo(() => {
    // the filter reads the GM's notes: a player's copy may lack what it asks for
    const test = match && pv ? (n: NoteRecord) => { const g = vault.get(n.path); return !!g && match(g); } : match;
    return chronicle(shown, test).filter((r) => view.changes || r.kind !== "change");
  }, [shown, pv, vault, version, match, view.changes]);
  const lines = useMemo(() => {
    const out: Line[] = [];
    let head = "";
    rows.forEach((row, i) => { const h = chronicleHeading(shown, row.day, view.group); if (h !== head) { out.push({ head: h, i }); head = h; } out.push({ row, i }); });
    return out;
  }, [rows, shown, view.group]);
  const name = (r: ChronicleRow) => fieldName(shown, (r.path && shown.get(r.path)?.type) || "", r.prop ?? "");

  // ---- the part of it that is on screen
  const host = useRef<HTMLDivElement>(null), [top, setTop] = useState(0), [height, setHeight] = useState(500);
  useEffect(() => { const el = host.current!, ro = new ResizeObserver(() => setHeight(el.clientHeight)); ro.observe(el); return () => ro.disconnect(); }, []);
  const first = Math.max(0, Math.floor(top / ROW) - 10), last = Math.min(lines.length, Math.ceil((top + height) / ROW) + 10);
  const lineOf = (i: number) => lines.findIndex((l) => !l.head && l.i === i);
  const scrollTo = (i: number, middle = false) => {
    const el = host.current, y = lineOf(i) * ROW;
    if (!el || y < 0) return;
    if (middle && (y < el.scrollTop + ROW || y > el.scrollTop + el.clientHeight - 2 * ROW)) el.scrollTop = y - el.clientHeight / 2;
    else if (y < el.scrollTop + ROW) el.scrollTop = y - ROW;
    else if (y > el.scrollTop + el.clientHeight - ROW) el.scrollTop = y - el.clientHeight + ROW;
  };
  /** The last thing that happened on or before the cursor's date. */
  const now = useMemo(() => { if (cursor === null) return -1; let k = -1; rows.forEach((r, i) => { if (r.day <= cursor) k = i; }); return k; }, [rows, cursor]);
  useEffect(() => { if (now >= 0) scrollTo(now, true); }, [cursor, view.group, forPlayers]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!focus) return; const i = rows.findIndex((r) => r.path === focus.path); if (i >= 0) { setPicked(new Set([rows[i].id])); setActive(rows[i].id); setTimeout(() => scrollTo(i, true), 0); } }, [focus]);   // eslint-disable-line react-hooks/exhaustive-deps

  // ---- selecting
  const [picked, setPicked] = useState<Set<string>>(() => new Set()), [active, setActive] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; what: "date" | "end" | "value" } | null>(null);
  const [menu, setMenu] = useState<{ at: { x: number; y: number }; doc: Document; row: ChronicleRow } | null>(null);
  const pick = (row: ChronicleRow, e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) => {
    setEditing(null);
    if (e.shiftKey && active) {
      const a = rows.findIndex((r) => r.id === active), b = rows.indexOf(row);
      if (a >= 0) { setPicked(new Set(rows.slice(Math.min(a, b), Math.max(a, b) + 1).map((r) => r.id))); return; }
    }
    if (e.ctrlKey || e.metaKey) { setPicked((s) => { const n = new Set(s); if (!n.delete(row.id)) n.add(row.id); return n; }); setActive(row.id); return; }
    setPicked(new Set([row.id])); setActive(row.id);
    if (row.path && row.path !== selected) onSelect(row.path);
  };
  const chosen = rows.filter((r) => picked.has(r.id));

  // ---- changing
  const keys = (rs: ChronicleRow[]) => rs.flatMap((r) => (r.path && r.key ? [`${r.path}|${r.key}`, ...(r.end ? [`${r.path}|fc-end`] : [])] : []));
  const shift = (rs: ChronicleRow[]) => { const only = keys(rs); if (only.length) can!.setShifting({ paths: [...new Set(rs.flatMap((r) => r.path ?? []))], only }); };
  /** History goes with its note; of what lasts only the date goes, of a change the value. */
  const remove = async (rs: ChronicleRow[]) => {
    const notes = [...new Set(rs.filter((r) => r.kind === "event" || r.kind === "session").map((r) => r.path!))], gone = new Set(notes);
    const ms: Mutation[] = rs.filter((r) => ["change", "start", "end"].includes(r.kind) && !gone.has(r.path!)).map((r) => ({ kind: "deleteProperty", path: r.path!, key: r.key! }));
    if (ms.length) await can!.run(ms.length === 1 ? `Remove ${(ms[0] as { key: string }).key} from ${vault.get((ms[0] as { path: string }).path)!.title}` : `Remove ${ms.length} dates`, ms);
    for (const r of rs) if (r.kind === "bookmark") await can!.changeBookmark(r.title, null);
    if (notes.length) await can!.trash(notes);
    setPicked(new Set());
  };
  const setDate = (r: ChronicleRow, what: "date" | "end", text: string) => {
    setEditing(null);
    const t = text.trim();
    if (r.kind === "bookmark") { if (t) void can!.changeBookmark(r.title, { name: r.title, date: t }); return; }
    if (r.kind === "present") { const d = vault.calendars.parse(t); if (!("error" in d)) can!.setPresent(d.from); return; }
    const n = vault.get(r.path!)!, d = vault.calendars.parse(t, vault.time.noteTime(n).calendar);
    if (!t || "error" in d) return;   // the box says what is wrong with it while it's typed
    if (r.kind === "change") {
      const key = `${r.prop}@${t}`;
      if (key !== r.key && !(key in n.data)) void can!.move(`Change date of ${r.prop} in ${n.title}`, [{ kind: "deleteProperty", path: n.path, key: r.key! }, { kind: "setProperty", path: n.path, key, value: r.value }]);
      return;
    }
    void can!.move(`Set the date of ${n.title}`, [{ kind: "setProperty", path: n.path, key: what === "end" ? "fc-end" : r.key!, value: t }]);
  };
  const items = (r: ChronicleRow): MenuItem[] => {
    const many = picked.has(r.id) && picked.size > 1 ? chosen : null;
    return [
      ...(many ? [{ label: `${many.length} rows`, heading: true }] : []),
      ...(!many && r.path && can ? [{ label: "Open", onClick: () => can.open(r.path!) }, { label: "Open in Text view", onClick: () => can.openText(r.path!) }] : []),
      ...(!many ? [{ label: "Move cursor here", onClick: () => onCursor(r.day) }] : []),
      ...(can ? [
        ...(!many ? [{ label: "Edit the date", hint: "Enter", onClick: () => setEditing({ id: r.id, what: "date" as const }) }, ...(r.kind === "change" ? [{ label: "Edit the value", onClick: () => setEditing({ id: r.id, what: "value" as const }) }] : [])] : []),
        ...(keys(many ?? [r]).length ? [{ label: "Shift dates…", testid: "ch-shift", onClick: () => shift(many ?? [r]) }] : []), SEP,
        ...(many || r.kind !== "present" ? [{ label: many ? `Delete ${many.length} rows` : r.kind === "change" ? "Remove this change" : r.kind === "start" || r.kind === "end" ? "Take out this date" : r.kind === "bookmark" ? "Remove this bookmark" : "Delete the note", hint: "Delete", testid: "ch-delete", onClick: () => void remove(many ?? [r]) }] : []),
      ] : []),
    ];
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.target !== e.currentTarget) return;
    const i = rows.findIndex((r) => r.id === active);
    const go = (k: number) => {
      const r = rows[Math.max(0, Math.min(rows.length - 1, k))];
      if (!r) return;
      setActive(r.id); scrollTo(rows.indexOf(r));
      if (e.shiftKey) setPicked((s) => new Set([...s, r.id])); else { setPicked(new Set([r.id])); if (r.path) onSelect(r.path); }
    };
    const page = Math.max(1, Math.floor(height / ROW) - 2);
    const act: Record<string, () => void> = {
      ArrowDown: () => go(i < 0 ? Math.max(0, now) : i + 1), ArrowUp: () => go(i < 0 ? Math.max(0, now) : i - 1), PageDown: () => go(i + page), PageUp: () => go(i - page), Home: () => go(0), End: () => go(rows.length - 1),
      ...(can && i >= 0 && { Enter: () => setEditing({ id: rows[i].id, what: "date" }), Delete: () => void remove(chosen.length ? chosen : [rows[i]]) }),
      Escape: () => setPicked(new Set()),
    };
    if (!act[e.key] || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault(); e.stopPropagation(); act[e.key]();
  };
  const stopEditing = (e: React.FocusEvent | React.KeyboardEvent) => {
    if ("key" in e) { if (e.key === "Escape") { e.stopPropagation(); setEditing(null); host.current?.focus(); } return; }
    // still in the picker, or in the list of notes
    if (!e.currentTarget.contains(e.relatedTarget as Node | null) && !(e.currentTarget as HTMLElement).querySelector(".date-picker")) setEditing(null);
  };

  const dateText = (r: ChronicleRow, end = false) => { const d = end ? r.end! : r; return (d.approximate ? "c. " : "") + shown.calendars.format(end ? r.end!.from : r.day, d.precision); };
  const rowOf = (r: ChronicleRow, i: number, y: number) => {
    const n = r.path ? shown.get(r.path) : undefined, ed = editing?.id === r.id ? editing.what : null, bad = r.path && !forPlayers ? issues?.get(r.path) : undefined;
    const cal = n ? shown.time.noteTime(n).calendar : shown.calendars.default;
    const raw = (what: "date" | "end") => (r.kind === "change" ? r.key!.slice(r.prop!.length + 1) : r.kind === "bookmark" ? String(vault.config.bookmarks[r.title]) : r.kind === "present" ? String(vault.config.present) : String(n?.data[what === "end" ? "fc-end" : r.key!] ?? ""));
    const dateBox = (what: "date" | "end") => (
      <span className="ch-edit" ref={(el) => { if (el && !el.dataset.on) { el.dataset.on = "1"; const x = el.querySelector("input"); x?.focus(); x?.select(); } }} onKeyDown={stopEditing} onBlur={stopEditing}>
        <DateInput vault={vault} k={`Date of ${r.title}`} value={raw(what)} cal={cal} cursor={cursor} onCommit={(t) => { setDate(r, what, t); host.current?.focus(); }} />
      </span>
    );
    const btn = (what: "date" | "end" | "value", text: React.ReactNode) => (can && what !== "value" || (can && r.kind === "change") ? <button className="ch-btn" tabIndex={-1} title={what === "value" ? "Click to change the value" : "Click to change the date"} data-testid={`ch-${what}`} onClick={(e) => { e.stopPropagation(); setActive(r.id); setEditing({ id: r.id, what }); }}>{text}</button> : <span>{text}</span>);
    const text = chronicleText(r, name), split = r.kind === "change" ? text.lastIndexOf(" → ") : -1, field = r.kind === "change" && n ? fieldFor(shown, [n], r.prop!) : undefined;
    return (
      <div key={r.id} id={"ch-" + i} role="option" aria-selected={picked.has(r.id)} data-id={r.id} data-kind={r.kind} data-testid="ch-row" style={{ top: y, height: ROW, zIndex: ed ? 5 : undefined }}
        className={`ch-row ${r.kind}` + (picked.has(r.id) ? " on" : "") + (i === now ? " now" : "") + (r.id === active ? " active" : "")}
        onClick={(e) => pick(r, e)} onDoubleClick={() => { if (r.path) can?.open(r.path); else onCursor(r.day); }}
        onContextMenu={(e) => { e.preventDefault(); if (!picked.has(r.id)) pick(r, { shiftKey: false, ctrlKey: false, metaKey: false }); setMenu({ at: { x: e.clientX, y: e.clientY }, doc: e.currentTarget.ownerDocument, row: r }); }}>
        <button className="icon ch-go" tabIndex={-1} title="Move the time cursor here" aria-label={`Go to ${dateText(r)}`} onClick={(e) => { e.stopPropagation(); onCursor(r.day); }}>◉</button>
        <span className="ch-date">{ed === "date" ? dateBox("date") : btn("date", dateText(r))}{r.end && <> – {ed === "end" ? dateBox("end") : btn("end", dateText(r, true))}</>}</span>
        <span className="dot" style={{ background: n ? colorOf(shown, n.type) : "transparent" }} title={n?.type} />
        <span className="ch-text" title={text}>{ed === "value" && n
          ? <><b>{r.title}</b>: {name(r)} → <span className="ch-edit value" onKeyDown={stopEditing} ref={(el) => { if (el && !el.dataset.on) { el.dataset.on = "1"; el.querySelector<HTMLElement>("input, select, textarea")?.focus(); } }}><PropertyInput vault={vault} note={n} k={r.key!} value={r.value} field={field} cursor={cursor} disabled={false}
              onSet={(k, v) => { setEditing(null); void can!.run(`Set ${k} of ${n.title}`, [{ kind: "setProperty", path: n.path, key: k, value: v }]); }} onDelete={(k) => { setEditing(null); void can!.run(`Remove ${k} from ${n.title}`, [{ kind: "deleteProperty", path: n.path, key: k }]); }} /></span></>
          : split > 0 ? <>{text.slice(0, split)} → {btn("value", text.slice(split + 3) || "nothing")}</> : text}{r.partOf && <span className="muted"> · part of {r.partOf}</span>}</span>
        {!!bad?.length && r.kind !== "change" && <button className="icon tl-warn" tabIndex={-1} title={`${bad.length} contradiction${bad.length === 1 ? "" : "s"}: show in Checks`} onClick={(e) => { e.stopPropagation(); can?.checks(); }}>⚠</button>}
      </div>
    );
  };
  return (
    <div className="timeline chronicle" data-testid="chronicle">
      <div className="tl-toolbar">
        {viewControl}
        <label>Group by <select value={view.group} aria-label="Group by" onChange={(e) => setView({ ...view, group: e.target.value as ChronicleGroup })} data-testid="ch-group"><option value="era">era</option><option value="century">century</option><option value="year">year</option></select></label>
        <label className="chk" title="Dated values of properties: who ruled, how many lived there"><input type="checkbox" checked={view.changes} onChange={(e) => setView({ ...view, changes: e.target.checked })} data-testid="ch-changes" /> Changes</label>
        {filterControl}
        {(edits || forPlayers) && <label className="chk" title="Only what players know, as set in the Players menu; read-only"><input type="checkbox" checked={forPlayers} onChange={(e) => { setForPlayers(e.target.checked); setEditing(null); }} data-testid="ch-players" /> For players</label>}
        <button disabled={waiting || !rows.length} onClick={() => onCopy(chronicleMarkdown(shown, chosen.length > 1 ? chosen : rows, view.group, name), chosen.length > 1 ? chosen.length : rows.length)} title={chosen.length > 1 ? "The selected rows, as a dated list" : "The whole list, as a dated outline"} data-testid="ch-copy">Copy {chosen.length > 1 ? `${chosen.length} rows ` : ""}as Markdown</button>
        <div className="spacer" />
        <span className="muted" data-testid="ch-count">{waiting ? "Working out what players know…" : `${rows.length} ${rows.length === 1 ? "entry" : "entries"}`}</span>
      </div>
      <div className="ch-list" ref={host} tabIndex={0} role="listbox" aria-multiselectable aria-label="Chronicle: arrows move, Enter edits the date, Delete removes" aria-activedescendant={active && rows.some((r) => r.id === active) ? "ch-" + rows.findIndex((r) => r.id === active) : undefined} onScroll={(e) => setTop(e.currentTarget.scrollTop)} onKeyDown={onKey}>
        {!waiting && (rows.length ? <div style={{ height: lines.length * ROW, position: "relative" }}>
          {lines.slice(first, last).map((l, k) => (l.head !== undefined ? <div key={"h" + l.i} className="ch-head" role="presentation" style={{ top: (first + k) * ROW, height: ROW }}>{l.head}</div> : rowOf(l.row, l.i, (first + k) * ROW)))}
        </div> : <div className="empty">{match ? "Nothing with a date matches the filter." : "Nothing has a date yet."}</div>)}
      </div>
      {menu && <MenuList label={menu.row.title} at={menu.at} doc={menu.doc} items={items(menu.row)} onClose={() => setMenu(null)} />}
    </div>
  );
}
