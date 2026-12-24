import { NameDice } from "../language/NameDice.tsx";
import { useMemo, useRef, useState } from "react";
import { compileQuery, formatArea, formatLength, shapeArea, shapeLength, type Cursor, type Mutation, type NoteRecord, type NoteShape, type Vault } from "@worldbuilder/core";
import { colorOf } from "../mapstyle.ts";
import type { LayerState } from "../MapView.tsx";
import { newVersionMutations } from "../shapeedit.ts";
import { BAD_NAME } from "../util.ts";
import { worldRange } from "../timeui.ts";
import type { ShapeOp, Tool } from "./tool.ts";
import { assignMutations, editSketchMutations, folderFor, SKETCH_ACTIVE } from "./sketches.ts";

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
  /** The feature the paint tools paint into. */
  active: string | null;
  onActive: (path: string | null) => void;
  /** The map note whose sketches are listed (MAP-EDITOR.md §8.6), and the selected sketch. */
  mapPath?: string;
  sketch?: string | null;
  onSketch?: (id: string | null) => void;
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

  // the feature layers (a type's `map.edit.layer`, else the type): shapes on this map at the map's
  // date, and notes of shape types without one
  const groups = useMemo(() => {
    const m = new Map<string, { shaped: { n: NoteRecord; s: NoteShape }[]; empty: NoteRecord[]; types: Set<string> }>();
    const layerOf = (t: string) => vault.schemas.editRule(t).layer;
    const g = (t: string) => { const l = layerOf(t); if (!m.has(l)) m.set(l, { shaped: [], empty: [], types: new Set() }); const x = m.get(l)!; x.types.add(t); return x; };
    const seen = new Set<string>();
    for (const x of vault.shapesIn(space, cursor)) { g(x.n.type).shaped.push(x); seen.add(x.n.type); }
    const shapeTypes = (t: string) => seen.has(t) || SHAPE_BASES.some((b) => vault.schemas.isA(t, b));
    for (const n of vault.notes.values()) {
      if (spaceOf(vault, n) !== space || n.type === "map" || !shapeTypes(n.type)) continue;   // a region with only a marker still wants a border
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
    const s = new Set(groups.flatMap(([, g]) => [...g.types]));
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
  const toggleAll = (set: Set<string>, types: Set<string>) => { const x = new Set(set); const on = [...types].every((t) => x.has(t)); for (const t of types) on ? x.delete(t) : x.add(t); return x; };
  const soloLayer = (layer: string) => {
    if (solo?.type === layer) { p.onLayers({ ...p.layers, hidden: new Set(solo.before) }); setSolo(null); return; }
    const before = solo ? solo.before : [...p.layers.hidden];
    const keep = groups.find(([l]) => l === layer)?.[1].types ?? new Set<string>();
    p.onLayers({ ...p.layers, hidden: new Set(groups.flatMap(([, g]) => [...g.types]).filter((x) => !keep.has(x))) });
    setSolo({ type: layer, before });
  };
  /** Make a feature active and pick the paint tool that fits it. */
  const paint = (n: NoteRecord) => {
    p.onActive(n.path);
    p.onSelect(n.path);
    const line = isLine(vault, n.type) || vault.shapeAt(n, p.editCursor)?.shape.kind === "line";
    const paintTool = ["brush", "fill", "lasso", "line-brush"].includes(p.tool.kind);
    if (line) p.onTool({ kind: "line-brush" });
    else if (!paintTool || p.tool.kind === "line-brush") p.onTool({ kind: "brush" });
  };
  const layerTitle = (layer: string, types: Set<string>) => {
    if (types.size === 1 && [...types][0] === layer) return vault.schemas.resolve(layer)?.name ?? layer;
    return layer.charAt(0).toUpperCase() + layer.slice(1);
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
        <NameDice compact vault={vault} version={p.version} cursor={cursor} type={type} onName={setNewName} />
        {nameError && <div className="hint">{nameError}</div>}
      </div>
      <input className="fp-filter" value={filter} placeholder="Find a feature, or a query: within [[Aldor]]" aria-label="Find a feature" onChange={(e) => setFilter(e.target.value)} />
      <div className="fp-tree">
        {groups.length === 0 && <div className="muted">Nothing on this map has a shape yet. Make a feature above.</div>}
        {groups.map(([t, g]) => {
          const shaped = test ? g.shaped.filter((x) => test(x.n)) : g.shaped;
          const empty = test ? g.empty.filter((n) => test(n)) : g.empty;
          if (test && !shaped.length && !empty.length) return null;
          const types = g.types, first = [...types].sort()[0];
          const hidden = [...types].every((x) => p.layers.hidden.has(x)), isLocked = [...types].every((x) => p.locked.has(x)), open = !collapsed.has(t) || !!test;
          const rule = vault.schemas.editRule(first);
          return (
            <div key={t} className={"fp-layer" + (hidden ? " hidden" : "")} data-testid={`layer-${t}`}>
              <div className="fp-layer-row">
                <button className="icon fp-caret" aria-expanded={open} onClick={() => setCollapsed(toggle(collapsed, t))}>{open ? "▾" : "▸"}</button>
                <span className="dot" style={{ background: colorOf(vault, first) }} />
                <span className="fp-layer-name" title={types.size > 1 ? `Types: ${[...types].sort().join(", ")}` : undefined}>{layerTitle(t, types)} <span className="count">{g.shaped.length}{g.empty.length ? ` +${g.empty.length}` : ""}</span>
                  {rule.exclusive && <span className="fp-excl" title={rule.exclusive === "siblings" ? "Exclusive among siblings: features with the same part-of don't overlap; painting takes from neighbours" : "Exclusive: features don't overlap; painting takes from neighbours"}>{rule.exclusive === "siblings" ? "excl. siblings" : "exclusive"}</span>}</span>
                <button className="icon" title={`New ${first}`} aria-label={`New ${first}`} onClick={() => { setNewType(first); nameRef.current?.focus(); }}>+</button>
                <button className={"icon" + (solo?.type === t ? " on" : "")} title={solo?.type === t ? "Show the other layers again" : "Show only this layer"} aria-pressed={solo?.type === t} onClick={() => soloLayer(t)}>Only</button>
                <button className="icon" title={isLocked ? "Unlock: can be picked and edited" : "Lock: can't be picked, painted or erased"} aria-pressed={isLocked}
                  onClick={() => p.onLocked(toggleAll(p.locked, types))}>{isLocked ? "🔒" : "🔓"}</button>
                <button className="icon" title={hidden ? "Show" : "Hide"} aria-pressed={!hidden}
                  onClick={() => p.onLayers({ ...p.layers, hidden: toggleAll(p.layers.hidden, types) })}><EyeIcon off={hidden} /></button>
              </div>
              {open && shaped.map(({ n, s }) => (
                <div key={n.path} className={"fp-feature" + (n.path === p.selected ? " on" : "") + (n.path === p.active ? " active" : "")} role="button" tabIndex={0} data-testid={`feature-${n.title}`}
                  onClick={() => { p.onSelect(n.path); p.onShow(n.path); }} onDoubleClick={() => p.onOpenNote(n.path)}
                  onKeyDown={(e) => { if (e.key === "Enter") p.onOpenNote(n.path); }}>
                  <button className={"icon fp-paint" + (n.path === p.active ? " on" : "")} aria-pressed={n.path === p.active} data-testid={`paint-${n.title}`}
                    title={n.path === p.active ? "The active feature: the brush paints into it" : "Make active: paint into it"} onClick={(e) => { e.stopPropagation(); paint(n); }}>✎</button>
                  <span className="fp-title">{n.title}</span>
                  {vault.isSecret(n) && <span className="gm" title="GM-only">GM</span>}
                  {vaultDated(vault, n) && <span className="fp-ver" title={`Shape version ${s.key}`}>{versionLabel(vault, n, s.key)}</span>}
                  {s.derived && <span className="fp-ver derived" title={`shape: children: the union of ${s.derived.from.map((x) => vault.get(x)?.title ?? x).join(", ")}. Edit a part to change it.`}>from {s.derived.from.length} part{s.derived.from.length === 1 ? "" : "s"}</span>}
                  <span className="muted fp-measure">{measure(s)}</span>
                </div>
              ))}
              {open && empty.length > 0 && <div className="fp-empty-head muted">No shape {cursor === null ? "yet" : "at this date"}</div>}
              {open && empty.map((n) => (
                <div key={n.path} className={"fp-feature empty" + (n.path === p.selected ? " on" : "") + (n.path === p.active ? " active" : "")} role="button" tabIndex={0} data-testid={`feature-${n.title}`}
                  title="Click to select; Paint makes it active and starts the brush"
                  onClick={() => p.onSelect(n.path)} onDoubleClick={() => p.onOpenNote(n.path)}>
                  <span className="fp-title">{n.title}</span>
                  <button className="linkish" onClick={(e) => { e.stopPropagation(); paint(n); }}>Paint</button>
                  <button className="linkish" title="Click its points with the pen" onClick={(e) => { e.stopPropagation(); p.onSelect(n.path); p.onTool({ kind: "draw", path: n.path, shape: isLine(vault, n.type) ? "line" : "area" }); }}>Pen</button>
                </div>
              ))}
            </div>
          );
        })}
        {p.mapPath && <SketchLayer {...p} mapPath={p.mapPath} types={newTypes} groups={groups} />}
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
  // a marker-only note can still get a shape if its type is a shape type (a region's border)
  const canShape = !note.place || SHAPE_BASES.some((b) => vault.schemas.isA(note.type, b));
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
      ) : <div className="muted">{!canShape ? "A place on the map (a marker)." : `No shape at the edit date. Paint it, or draw its ${line ? "course" : "border"} with the pen.`}</div>}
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
      <QuickFields {...p} />
      {s?.derived ? (
        <div className="notice small" data-testid="derived-shape">Made from its parts (<code>shape: children</code>): {s.derived.from.map((x, k) => <span key={x}>{k ? ", " : ""}<button className="linkish" onClick={() => p.onSelect(x)}>{vault.get(x)?.title ?? x}</button></span>)}. Edit a part to move this border.</div>
      ) : <DeriveOffer {...p} />}
      <div className="fp-actions">
        {canShape && !s?.derived && <button className={p.active === note.path ? "on" : ""} onClick={() => { p.onActive(note.path); p.onTool({ kind: line || s?.shape.kind === "line" ? "line-brush" : "brush" }); }}
          title="Make it the active feature and paint it (B; N for a river or road)">Paint</button>}
        <button onClick={() => p.onOpenNote(note.path)} title="Open the note (Enter)">Open note</button>
        {s && s.space === p.space && !s.derived && <button onClick={() => p.onTool({ kind: "edit-shape", path: note.path })} title="Drag its points (A)">Edit points</button>}
        {canShape && !s?.derived && <button onClick={() => p.onTool({ kind: "draw", path: note.path, shape: line ? "line" : "area" })} title={s ? "Redraw its shape at the edit date (P)" : "Draw its shape (P)"}>{s ? "Redraw" : "Draw"}</button>}
        {s && !s.derived && editCursor !== null && <button onClick={() => void newVersion()} title="The shape changes from the edit date (a border change); earlier dates keep the old one">New version from {vault.calendars.format(Math.floor(editCursor))}</button>}
      </div>
      {s && s.space === p.space && !s.derived && <ShapeOps {...p} />}
    </section>
  );
}

/** The type's quick fields (`map.edit.quick`): edit a few properties without opening the note. */
function QuickFields(p: Props & { note: NoteRecord }) {
  const { vault, note } = p;
  const quick = vault.schemas.editRule(note.type).quick;
  if (!quick.length) return null;
  const save = (key: string, raw: string) => {
    const f = vault.schemas.field(note.type, key);
    const cur = note.data[key];
    let v: unknown = raw.trim();
    if (v === "") v = undefined;
    else if (f?.type === "number") { const x = Number(v); if (!Number.isFinite(x)) { p.onStatus(`${key} should be a number`, "error"); return; } v = x; }
    else if ((f?.type === "link" || f?.type === "links") && !/^\[\[/.test(String(v))) v = `[[${v}]]`;
    if (v === cur || (v === undefined && cur === undefined)) return;
    void p.run(`Set ${key} of ${note.title}`, [v === undefined ? { kind: "deleteProperty", path: note.path, key } : { kind: "setProperty", path: note.path, key, value: v }] as Mutation[]);
  };
  return (
    <div className="fp-quick" data-testid="quick-fields">
      {quick.map((key) => {
        const f = vault.schemas.field(note.type, key);
        const v = note.data[key];
        const text = v === undefined || v === null ? "" : typeof v === "string" ? v.replace(/^\[\[([^\]|]+).*\]\]$/, "$1") : String(v);
        return (
          <label key={`${note.path}|${key}|${text}`}>
            <span>{key}</span>
            {f?.type === "enum" && f.values?.length
              ? <select defaultValue={text} onChange={(e) => save(key, e.target.value)}><option value="">—</option>{f.values.map((x) => <option key={x} value={x}>{x}</option>)}</select>
              : <input defaultValue={text} placeholder={f?.type === "link" ? "a note's name" : ""} onBlur={(e) => save(key, e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />}
          </label>
        );
      })}
    </div>
  );
}

/** Structural operations on the selected feature (MAP-EDITOR.md §5.4): tools, or an operation with a preview. */
function ShapeOps(p: Props & { note: NoteRecord }) {
  const { vault, note, editCursor } = p;
  const s = vault.shapeAt(note, editCursor);
  if (!s) return null;
  const area = s.shape.kind === "area";
  const op = (o: ShapeOp) => { p.onSelect(note.path); p.onTool({ kind: "shape-op", path: note.path, op: o }); };
  const ops: [ShapeOp | "hole", string][] = area
    ? [["merge", "Merge…"], ["hole", "Cut a hole"], ["offset", "Grow or shrink…"], ["smooth", "Smooth"], ["simplify", "Simplify"], ["roughen", "Roughen"], ["clip-land", "Clip to land"], ["clip-parent", "Clip to parent"], ["convert", "Convert to a line"]]
    : [["smooth", "Smooth"], ["simplify", "Simplify"], ["convert", "Convert to an area…"]];
  return (
    <div className="fp-actions fp-ops" data-testid="shape-ops">
      {area && <button title="Draw a line across it to split it (K)" data-testid="op-split" onClick={() => { p.onSelect(note.path); p.onTool({ kind: "knife" }); }}>Split</button>}
      <button title="Draw from its border out and back to replace that stretch (R)" data-testid="op-reshape" onClick={() => { p.onSelect(note.path); p.onTool({ kind: "reshape" }); }}>Reshape</button>
      {area && <button title="Join near-miss borders of its layer onto this feature's border (within 4 px)" data-testid="op-weld" onClick={() => op("weld")}>Weld</button>}
      {area && <button title="Drop seed points to split it into parts, each a new note part of this one" data-testid="op-subdivide" onClick={() => { p.onSelect(note.path); p.onTool({ kind: "subdivide", path: note.path }); }}>Subdivide</button>}
      <select value="" aria-label="More operations" data-testid="op-more" onChange={(e) => {
        const v = e.target.value as ShapeOp | "hole";
        if (v === "hole") { p.onActive(note.path); p.onTool({ kind: "lasso" }); p.onStatus(`Hold Alt and drag round the hole to cut it out of ${note.title}`); }
        else if (v) op(v);
      }}>
        <option value="">More…</option>
        {ops.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
      </select>
    </div>
  );
}

/**
 * The Sketches layer (MAP-EDITOR.md §8.6): shapes with no note yet. ✎ makes it the active layer (the
 * brush, lasso, wand and line brush then sketch); a selected sketch can be renamed, given the type it
 * is meant to be, assigned to a new or existing note, or deleted.
 */
function SketchLayer(p: Props & { mapPath: string; types: string[]; groups: [string, { shaped: { n: NoteRecord; s: NoteShape }[]; empty: NoteRecord[] }][] }) {
  const { vault, mapPath } = p;
  const { file, errors } = vault.sketchesFor(mapPath);
  const [open, setOpen] = useState(true);
  const [to, setTo] = useState<string>("new");
  const [name, setName] = useState("");
  const [type, setType] = useState("");
  const on = p.active === SKETCH_ACTIVE;
  const units = vault.spaceDef(p.space).units ?? "";
  const sel = file.sketches.find((s) => s.id === p.sketch) ?? null;
  const kind = sel?.shape.kind;
  const ty = type || sel?.type || p.types.find((t) => kind === "line" ? isLine(vault, t) : !isLine(vault, t)) || p.types[0] || "zone";
  const targets = p.groups.flatMap(([, g]) => [...g.shaped.map((x) => x.n), ...g.empty])
    .filter((n) => (kind === "line") === isLine(vault, n.type) && !vault.shapeAt(n, p.editCursor)?.derived).sort((a, b) => a.title.localeCompare(b.title));
  const measure = (sh: { kind: string }) => (sh.kind === "area" ? formatArea(shapeArea(sh as any), units) : formatLength(shapeLength(sh as any), units));
  const bad = !!name.trim() && BAD_NAME.test(name.trim());
  const assign = async () => {
    if (!sel) return;
    const target = to === "new" ? { kind: "new" as const, name: name.trim() || sel.label, type: ty, folder: folderFor(vault, ty) } : { kind: "existing" as const, path: to };
    const r = assignMutations(vault, { mapPath, id: sel.id, space: p.space, cursor: p.editCursor, to: target });
    if (typeof r === "string") { p.onStatus(r, "error"); return; }
    if (await p.run(r.label, r.ms)) {
      p.onSketch?.(null); setName(""); setType("");
      const made = to === "new" ? `${target.kind === "new" ? target.folder : ""}/${(target as { name: string }).name}.md` : to;
      if (vault.get(made)) p.onSelect(made);
    }
  };
  const edit = (change: { label?: string; type?: string } | null, label: string) => { if (sel) void p.run(label, editSketchMutations(vault, mapPath, sel.id, change)); };
  return (
    <div className={"fp-layer sketches" + (on ? " active" : "")} data-testid="layer-sketches">
      <div className="fp-layer-row">
        <button className="icon fp-caret" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "▾" : "▸"}</button>
        <span className="dot sketch-dot" />
        <span className="fp-layer-name" title="Shapes with no note yet. GM-only: never shown to players or exported.">Sketches <span className="count">{file.sketches.length}</span> <span className="gm" title="GM-only">GM</span></span>
        <button className={"icon fp-paint" + (on ? " on" : "")} aria-pressed={on} data-testid="sketch-mode"
          title={on ? "Sketching: the brush, lasso, wand and line brush make sketches. Click to stop." : "Sketch: draw shapes with no note yet (brush, lasso, wand, line brush)"}
          onClick={() => { if (on) { p.onActive(null); return; } p.onActive(SKETCH_ACTIVE); if (!["brush", "lasso", "line-brush", "wand"].includes(p.tool.kind)) p.onTool({ kind: "brush" }); }}>✎</button>
      </div>
      {errors.length > 0 && <div className="hint warn-text">{errors.join("; ")}</div>}
      {open && file.sketches.length === 0 && <div className="muted fp-empty-head">{on ? "Draw on the map: each stroke is a sketch" : "None. Click ✎ to sketch without a note."}</div>}
      {open && file.sketches.map((sk) => (
        <div key={sk.id} className={"fp-feature sketch" + (sk.id === p.sketch ? " on" : "")} role="button" tabIndex={0} data-testid={`sketch-${sk.label}`}
          onClick={() => { p.onSketch?.(sk.id === p.sketch ? null : sk.id); setName(""); setType(""); setTo("new"); }}>
          <span className="fp-title">{sk.label}</span>
          {sk.type && <span className="muted">{sk.type}</span>}
          <span className="muted fp-measure">{measure(sk.shape)}</span>
        </div>
      ))}
      {open && sel && (
        <div className="sketch-card" data-testid="sketch-card">
          <div className="fp-row">
            <input defaultValue={sel.label} key={sel.id + sel.label} aria-label="Sketch label" data-testid="sketch-label"
              onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== sel.label) edit({ label: v }, `Rename sketch ${sel.label} to ${v}`); }}
              onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />
            <button className="linkish" title="Delete the sketch (Ctrl+Z brings it back)" data-testid="sketch-delete" onClick={() => edit(null, `Delete sketch ${sel.label}`)}>Delete</button>
          </div>
          <div className="fp-row">
            <span>Assign to</span>
            <select value={to} aria-label="Assign the sketch to" data-testid="sketch-assign-to" onChange={(e) => setTo(e.target.value)}>
              <option value="new">a new note…</option>
              {targets.map((n) => <option key={n.path} value={n.path}>{n.title}{vault.shapeAt(n, p.editCursor) ? " (add to its shape)" : ""}</option>)}
            </select>
          </div>
          {to === "new" && (
            <div className="fp-row">
              <select value={ty} aria-label="Type of the new note" data-testid="sketch-type" onChange={(e) => setType(e.target.value)}>
                {p.types.map((t) => <option key={t} value={t}>{vault.schemas.resolve(t)?.name ?? t}</option>)}
              </select>
              <input value={name} placeholder={sel.label} aria-label="Name of the new note" data-testid="sketch-name" onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && !bad && void assign()} />
            </div>
          )}
          {bad && <div className="hint">{"Names can't contain \\ / : * ? \" < > | # ^ [ ]"}</div>}
          <button className="primary" disabled={bad} data-testid="sketch-assign" onClick={() => void assign()}
            title="One step: the note (and its shape file) is made or changed, and the sketch is removed">Assign{to === "new" ? ` as ${vault.schemas.resolve(ty)?.name ?? ty}` : ""}</button>
        </div>
      )}
    </div>
  );
}

/**
 * Derive from children (MAP-EDITOR.md §8.3): a region whose parts (`part-of`) have shapes can take
 * their union as its own shape, `shape: children`, from then on. Opt-in; the old file is kept.
 */
function DeriveOffer(p: Props & { note: NoteRecord }) {
  const { vault, note, editCursor } = p;
  if (!vault.schemas.isA(note.type, "region")) return null;
  const parts = vault.partsOf(note.path).map((x) => vault.get(x)).filter((x): x is NoteRecord => !!x && !!vault.shapeAt(x, editCursor));
  if (!parts.length) return null;
  const dated = (vault.time.noteTime(note).changes.get("shape")?.length ?? 0) > 0 && editCursor !== null;
  const key = dated ? `shape@${vault.calendars.fc(Math.floor(editCursor!), "day", vault.time.noteTime(note).calendar)}` : "shape";
  const go = () => void p.run(`Derive ${note.title}'s shape from its ${parts.length} part${parts.length === 1 ? "" : "s"}`, [{ kind: "setProperty", path: note.path, key, value: "children" }]);
  return (
    <div className="fp-derive muted small">
      {parts.length} part{parts.length === 1 ? " has a" : "s have"} shapes.{" "}
      <button className="linkish" data-testid="derive-children" onClick={go}
        title={`Set ${key}: children. Its shape becomes the union of ${parts.map((x) => x.title).join(", ")}${dated ? " from the edit date on" : ""}; moving a part's border moves it too. Its own shape file is kept.`}>Derive from parts</button>
    </div>
  );
}

/** Shown on the map, or not. */
function EyeIcon({ off }: { off: boolean }) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden opacity={off ? 0.6 : 1}>
      <path d="M1.5 8C3.2 5 5.4 3.6 8 3.6S12.8 5 14.5 8C12.8 11 10.6 12.4 8 12.4S3.2 11 1.5 8Z" /><circle cx="8" cy="8" r="2" />
      {off && <path d="M2.5 14 13.5 2" />}
    </svg>
  );
}
