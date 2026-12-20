import { useMemo, useRef, useState } from "react";
import { compileQuery, formatArea, formatLength, shapeArea, shapeLength, type Cursor, type Mutation, type NoteRecord, type NoteShape, type Vault } from "@worldbuilder/core";
import { colorOf } from "../mapstyle.ts";
import type { LayerState } from "../MapView.tsx";
import { newVersionMutations } from "../shapeedit.ts";
import { BAD_NAME } from "../util.ts";
import { worldRange } from "../timeui.ts";
import type { Tool } from "./tool.ts";

interface Props {
  vault: Vault;
  version: number;
  space: string;
  /** The map's date (what is listed) and the edit date (what the selection card describes). */
  cursor: Cursor;
  editCursor: Cursor;
  selected: string | null;
  onSelect: (path: string | null) => void;
  /** Pan the map to a feature. */
  onShow: (path: string) => void;
  onOpenNote: (path: string) => void;
  layers: LayerState;
  onLayers: (l: LayerState) => void;
  locked: Set<string>;
  onLocked: (l: Set<string>) => void;
  tool: Tool;
  onTool: (t: Tool) => void;
  run: (label: string, ms: Mutation[]) => Promise<boolean>;
  /** Create a feature note and start drawing it; false if it couldn't be made. */
  onNew: (type: string, name: string) => Promise<boolean>;
  onEditDate: (day: number) => void;
  onGhost: (g: { path: string; at: number } | null) => void;
  onStatus: (text: string, kind?: "error") => void;
}

/** Types whose notes are drawn as shapes (regions, zones, rivers, routes and what extends them). */
const SHAPE_BASES = ["region", "zone", "river", "route", "landmass", "water-body"];
const isLine = (vault: Vault, type: string) => vault.schemas.isA(type, "river") || vault.schemas.isA(type, "route");
const spaceOf = (vault: Vault, n: NoteRecord) => (typeof n.data.space === "string" ? n.data.space : vault.defaultSpace);
const hasShapeKeys = (n: NoteRecord) => Object.keys(n.data).some((k) => k === "shape" || k.startsWith("shape@"));

/**
 * The Features panel (MAP-EDITOR.md §5.2): everything with a shape on this map, grouped by layer,
 * features still waiting for a shape, quick creation, and the selection card.
 */
export function FeaturesPanel(p: Props) {
  const { vault, space, cursor } = p;
  const [filter, setFilter] = useState("");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [solo, setSolo] = useState<{ type: string; before: string[] } | null>(null);
  const [newType, setNewType] = useState<string>("");
  const [newName, setNewName] = useState("");
  const nameRef = useRef<HTMLInputElement>(null);

  // the feature layers: shapes on this map at the map's date, and notes of shape types without one
  const groups = useMemo(() => {
    const m = new Map<string, { shaped: { n: NoteRecord; s: NoteShape }[]; empty: NoteRecord[] }>();
    const g = (t: string) => { if (!m.has(t)) m.set(t, { shaped: [], empty: [] }); return m.get(t)!; };
    for (const x of vault.shapesIn(space, cursor)) g(x.n.type).shaped.push(x);
    const shapeTypes = (t: string) => m.has(t) || SHAPE_BASES.some((b) => vault.schemas.isA(t, b));
    for (const n of vault.notes.values()) {
      if (n.place || spaceOf(vault, n) !== space || n.type === "map" || !shapeTypes(n.type)) continue;
      if (cursor !== null && !vault.time.exists(n, cursor)) continue;
      const s = vault.shapeAt(n, cursor);
      if (s) continue;   // listed above, or on another map
      if (hasShapeKeys(n) && n.data["map-hidden"] === true) continue;
      g(n.type).empty.push(n);
    }
    for (const v of m.values()) { v.shaped.sort((a, b) => a.n.title.localeCompare(b.n.title)); v.empty.sort((a, b) => a.title.localeCompare(b.title)); }
    return [...m].sort((a, b) => a[0].localeCompare(b[0]));
  }, [vault, p.version, space, cursor]);

  // types a new feature can have: these layers, plus the shape types the world declares
  const newTypes = useMemo(() => {
    const s = new Set(groups.map(([t]) => t));
    for (const t of vault.schemas.types()) if (SHAPE_BASES.some((b) => vault.schemas.isA(t, b))) s.add(t);
    return [...s].sort();
  }, [groups, vault]);
  const type = newType || newTypes[0] || "zone";

  // the search box takes a title, or a query (`within [[Aldor]]`, `type = biome`)
  const test = useMemo(() => {
    const q = filter.trim();
    if (!q) return null;
    if (/[=<>[]|\b(within|type|tag:|linksTo|region)\b/.test(q)) {
      const c = compileQuery(q, vault.queryContext(cursor));
      if (c.ok && !c.empty) return c.test;
    }
    const low = q.toLowerCase();
    return (n: NoteRecord) => n.title.toLowerCase().includes(low);
  }, [filter, vault, p.version, cursor]);

  const units = vault.spaceDef(space).units ?? "";
  const measure = (s: NoteShape) => (s.shape.kind === "area" ? formatArea(shapeArea(s.shape), units) : formatLength(shapeLength(s.shape), units));
  const toggle = (set: Set<string>, t: string) => { const x = new Set(set); x.has(t) ? x.delete(t) : x.add(t); return x; };
  const soloLayer = (t: string) => {
    if (solo?.type === t) { p.onLayers({ ...p.layers, hidden: new Set(solo.before) }); setSolo(null); return; }
    const before = solo ? solo.before : [...p.layers.hidden];
    p.onLayers({ ...p.layers, hidden: new Set(groups.map(([x]) => x).filter((x) => x !== t)) });
    setSolo({ type: t, before });
  };
  const nameError = !newName.trim() ? "" : BAD_NAME.test(newName.trim()) ? "Names can't contain \\ / : * ? \" < > | # ^ [ ]" : "";
  const create = async () => {
    const name = newName.trim();
    if (!name || nameError) return;
    if (await p.onNew(type, name)) setNewName("");
  };

  return (
    <aside className="note-panel features-panel" data-testid="features-panel">
      <div className="fp-new">
        <h3>New feature</h3>
        <div className="fp-row">
          <select value={type} aria-label="Type of the new feature" onChange={(e) => setNewType(e.target.value)}>
            {newTypes.map((t) => <option key={t} value={t}>{vault.schemas.resolve(t)?.name ?? t}</option>)}
          </select>
          <input ref={nameRef} value={newName} placeholder="Name" aria-label="Name of the new feature" data-testid="new-feature-name"
            onChange={(e) => setNewName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void create()} />
          <button className="primary" disabled={!newName.trim() || !!nameError} onClick={() => void create()} data-testid="new-feature-create"
            title={`Make a ${type} note on this map, then draw its ${isLine(vault, type) ? "course" : "shape"}`}>Create</button>
        </div>
        {nameError && <div className="hint">{nameError}</div>}
      </div>
      <input className="fp-filter" value={filter} placeholder="Find a feature, or a query: within [[Aldor]]" aria-label="Find a feature" onChange={(e) => setFilter(e.target.value)} />
      <div className="fp-tree">
        {groups.length === 0 && <div className="muted">Nothing on this map has a shape yet. Make a feature above.</div>}
        {groups.map(([t, g]) => {
          const shaped = test ? g.shaped.filter((x) => test(x.n)) : g.shaped;
          const empty = test ? g.empty.filter((n) => test(n)) : g.empty;
          if (test && !shaped.length && !empty.length) return null;
          const hidden = p.layers.hidden.has(t), isLocked = p.locked.has(t), open = !collapsed.has(t) || !!test;
          return (
            <div key={t} className={"fp-layer" + (hidden ? " hidden" : "")} data-testid={`layer-${t}`}>
              <div className="fp-layer-row">
                <button className="icon fp-caret" aria-expanded={open} onClick={() => setCollapsed(toggle(collapsed, t))}>{open ? "▾" : "▸"}</button>
                <span className="dot" style={{ background: colorOf(vault, t) }} />
                <span className="fp-layer-name">{vault.schemas.resolve(t)?.name ?? t} <span className="count">{g.shaped.length}{g.empty.length ? ` +${g.empty.length}` : ""}</span></span>
                <button className="icon" title={`New ${t}`} aria-label={`New ${t}`} onClick={() => { setNewType(t); nameRef.current?.focus(); }}>+</button>
                <button className={"icon" + (solo?.type === t ? " on" : "")} title={solo?.type === t ? "Show the other layers again" : "Show only this layer"} onClick={() => soloLayer(t)}>S</button>
                <button className="icon" title={isLocked ? "Unlock: can be picked and edited" : "Lock: can't be picked or edited"} aria-pressed={isLocked}
                  onClick={() => p.onLocked(toggle(p.locked, t))}>{isLocked ? "🔒" : "🔓"}</button>
                <button className="icon" title={hidden ? "Show" : "Hide"} aria-pressed={!hidden}
                  onClick={() => p.onLayers({ ...p.layers, hidden: toggle(p.layers.hidden, t) })}>{hidden ? "◌" : "●"}</button>
              </div>
              {open && shaped.map(({ n, s }) => (
                <div key={n.path} className={"fp-feature" + (n.path === p.selected ? " on" : "")} role="button" tabIndex={0} data-testid={`feature-${n.title}`}
                  onClick={() => { p.onSelect(n.path); p.onShow(n.path); }} onDoubleClick={() => p.onOpenNote(n.path)}
                  onKeyDown={(e) => { if (e.key === "Enter") p.onOpenNote(n.path); }}>
                  <span className="fp-title">{n.title}</span>
                  {vault.isSecret(n) && <span className="gm" title="GM-only">GM</span>}
                  {vaultDated(vault, n) && <span className="fp-ver" title={`Shape version ${s.key}`}>{versionLabel(vault, n, s.key)}</span>}
                  <span className="muted fp-measure">{measure(s)}</span>
                </div>
              ))}
              {open && empty.length > 0 && <div className="fp-empty-head muted">No shape {cursor === null ? "yet" : "at this date"}</div>}
              {open && empty.map((n) => (
                <div key={n.path} className={"fp-feature empty" + (n.path === p.selected ? " on" : "")} role="button" tabIndex={0} data-testid={`feature-${n.title}`}
                  title="Click to select, then draw its shape with the pen"
                  onClick={() => p.onSelect(n.path)} onDoubleClick={() => p.onOpenNote(n.path)}>
                  <span className="fp-title">{n.title}</span>
                  <button className="linkish" onClick={(e) => { e.stopPropagation(); p.onSelect(n.path); p.onTool({ kind: "draw", path: n.path, shape: isLine(vault, n.type) ? "line" : "area" }); }}>Draw</button>
                </div>
              ))}
            </div>
          );
        })}
      </div>
      {p.selected && vault.get(p.selected) && <SelectionCard {...p} note={vault.get(p.selected)!} />}
    </aside>
  );
}

const vaultDated = (vault: Vault, n: NoteRecord) => (vault.time.noteTime(n).changes.get("shape")?.length ?? 0) > 0;
function versionLabel(vault: Vault, n: NoteRecord, key: string): string {
  const d = vault.time.noteTime(n).changes.get("shape")?.find((x) => x.key === key);
  return d ? `since ${vault.calendars.format(d.day, d.precision === "year" || d.precision === "month" ? d.precision : "year")}` : "present";
}

/** A feature's shape versions: one segment per dated `shape@` key (or one for an undated shape). */
export function shapeVersions(vault: Vault, n: NoteRecord): { key: string; from: number; to: number }[] {
  const dated = vault.time.noteTime(n).changes.get("shape") ?? [];
  if (!dated.length) return "shape" in n.data ? [{ key: "shape", from: -Infinity, to: Infinity }] : [];
  return dated.map((d, i) => ({ key: d.key, from: d.day, to: dated[i + 1]?.day ?? Infinity }));
}

/** What is selected: size, version in force at the edit date, the version strip, and actions. */
function SelectionCard(p: Props & { note: NoteRecord }) {
  const { vault, note, editCursor } = p;
  const s = vault.shapeAt(note, editCursor);
  const units = s ? vault.spaceDef(s.space).units ?? "" : "";
  const versions = shapeVersions(vault, note);
  const keyNow = vault.shapeKeyAt(note, editCursor);
  const [lo, hi] = worldRange(vault);
  const clamp = (x: number) => Math.min(hi, Math.max(lo, x));
  const fmt = (t: number) => (Number.isFinite(t) ? vault.calendars.format(t, "year") : t < 0 ? "start" : "present");
  const parts = s ? (s.shape.kind === "area" ? s.shape.polys.length : s.shape.lines.length) : 0;
  const holes = s?.shape.kind === "area" ? s.shape.polys.reduce((k, poly) => k + poly.length - 1, 0) : 0;
  const points = s ? (s.shape.kind === "area" ? s.shape.polys.flat().reduce((k, r) => k + r.length, 0) : s.shape.lines.reduce((k, l) => k + l.length, 0)) : 0;
  const containing = s ? vault.regionsContaining(note, editCursor) : [];
  const line = isLine(vault, note.type);
  const newVersion = async () => {
    if (editCursor === null) return;
    const ms = newVersionMutations(vault, note, editCursor);
    if (typeof ms === "string") { p.onStatus(ms, "error"); return; }
    if (await p.run(`New border for ${note.title} from ${vault.calendars.format(Math.floor(editCursor))}`, ms)) p.onTool({ kind: "edit-shape", path: note.path });
  };
  const pickDay = (v: { from: number; to: number }) => {
    if (Number.isFinite(v.from)) return v.from;
    return Number.isFinite(v.to) ? Math.min(Math.floor(lo), v.to - 1) : Math.floor(editCursor ?? lo);
  };
  return (
    <section className="fp-selection" data-testid="selection-card">
      <h3>Selection</h3>
      <div className="fp-sel-head">
        <span className="dot" style={{ background: colorOf(vault, note.type) }} />
        <b>{note.title}</b> <span className="muted">{note.type}</span>
        {vault.isSecret(note) && <span className="gm">GM only</span>}
      </div>
      {s ? (
        <div className="muted" data-testid="selection-measure">
          {s.shape.kind === "area" ? formatArea(shapeArea(s.shape), units) : formatLength(shapeLength(s.shape), units)}
          {` · ${parts} part${parts === 1 ? "" : "s"}${holes ? ` · ${holes} hole${holes === 1 ? "" : "s"}` : ""} · ${points} points`}
          {s.space !== p.space ? ` · on the ${s.space} map` : ""}
        </div>
      ) : <div className="muted">{note.place ? "A place on the map (a marker)." : `No shape at the edit date. Draw its ${line ? "course" : "border"} with the pen.`}</div>}
      {versions.length > 0 && (
        <div className="version-strip" data-testid="version-strip" onMouseLeave={() => p.onGhost(null)}>
          {versions.map((v) => (
            <button key={v.key} className={"vs-seg" + (v.key === keyNow ? " on" : "")} style={{ flexGrow: Math.max(1, clamp(v.to) - clamp(v.from)) }}
              title={`${v.key}: ${fmt(v.from)} – ${fmt(v.to)}. Click to edit this version (pins the edit date).`}
              onMouseEnter={() => p.onGhost({ path: note.path, at: pickDay(v) })} onClick={() => p.onEditDate(pickDay(v))}>
              <span>{fmt(v.from)}</span>
            </button>
          ))}
        </div>
      )}
      {versions.length > 0 && keyNow && <div className="muted small">Editing <code>{keyNow}</code>{versions.length > 1 ? `, in force ${fmt(versions.find((v) => v.key === keyNow)?.from ?? -Infinity)} – ${fmt(versions.find((v) => v.key === keyNow)?.to ?? Infinity)}` : ""}</div>}
      {containing.length > 0 && <div className="muted">Inside: {containing.map((r, k) => <span key={r.path}>{k ? ", " : ""}<button className="linkish" onClick={() => p.onSelect(r.path)}>{r.title}</button></span>)}</div>}
      <div className="fp-actions">
        <button onClick={() => p.onOpenNote(note.path)} title="Open the note (Enter)">Open note</button>
        {s && s.space === p.space && <button onClick={() => p.onTool({ kind: "edit-shape", path: note.path })} title="Drag its points (A)">Edit points</button>}
        {!note.place && <button onClick={() => p.onTool({ kind: "draw", path: note.path, shape: line ? "line" : "area" })} title={s ? "Redraw its shape at the edit date (P)" : "Draw its shape (P)"}>{s ? "Redraw" : "Draw"}</button>}
        {s && editCursor !== null && <button onClick={() => void newVersion()} title="The shape changes from the edit date (a border change); earlier dates keep the old one">New version from {vault.calendars.format(Math.floor(editCursor))}</button>}
      </div>
    </section>
  );
}
