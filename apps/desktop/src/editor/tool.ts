import type L from "leaflet";
import type { Affine, FieldOp, KnockOn, ArtDoc, Cursor, MapInfo, MultiPoly, Mutation, NoteRecord, PaintMode, Pt, RoadStyle, Shape, ShapeIssue, SnapHit, Vault, VertexRef } from "@worldbuilder/core";
import type { View } from "../artdraw.ts";
import type { LayerState } from "../MapView.tsx";

export type ArtTool = "select" | "land" | "water" | "terrain" | "erase" | "river" | "road" | "stamp" | "label" | "image";

/**
 * The tool in use. `none` is browsing. In edit mode the default is `select`.
 * `draw` is the pen (click points of one feature), `edit-shape` is direct select (the points of
 * one feature; with no path yet, the next feature clicked).
 */
export type Tool =
  | { kind: "none" }
  | { kind: "select" }
  | { kind: "measure"; /** Start with this point. */ from?: { space: string; pt: Pt } }
  | { kind: "inspect" }
  | { kind: "draw"; path: string; shape: "area" | "line" }
  | { kind: "edit-shape"; path?: string }
  | { kind: PaintToolKind }
  /** Paint a field: elevation, rainfall… */
  | { kind: "field-brush" }
  | { kind: "knife" }
  | { kind: "reshape" }
  | { kind: "subdivide"; path: string }
  | { kind: "shape-op"; path: string; op: ShapeOp }
  /** Rapid placement (§8.4): click to make numbered markers of one type. */
  | { kind: "place"; type: string; /** One click only: this note goes there, or a new one of this name. */ once?: { path?: string; name?: string } }
  | { kind: "art"; tool: ArtTool };

/** The paint tools (MAP-EDITOR.md §6): they work on the active feature. */
export type PaintToolKind = "brush" | "eraser" | "lasso" | "fill" | "line-brush" | "wand";
export const PAINT_TOOLS: PaintToolKind[] = ["brush", "eraser", "lasso", "fill", "line-brush", "wand"];

/** Structural operations with options and a preview (MAP-EDITOR.md §5.4), run on one feature. */
export type ShapeOp = "weld" | "merge" | "offset" | "smooth" | "simplify" | "roughen" | "clip-land" | "clip-parent" | "convert";

/** How an edit treats a feature with dated shape versions: change the version in force, or start a new one. */
export type VersionChoice = "change" | "new";

/** A part of a split, and what becomes of it. */
export interface SplitPart { polys: MultiPoly; to: "keep" | "new" | "existing"; name: string; target: string }

/** Shapes waiting to be written: an edit, and everything it touches. */
export interface PendingWrite { label: string; shapes: Map<string, Shape>; extra: Mutation[]; extraLabel?: string; need: string[] }

/** Where a brush may paint: the type's default (`map.edit.clip-to`), or a choice for this session. */
export type MaskKind = "default" | "none" | "land" | "water" | "parent" | "selection";
/** Snap sources (MAP-EDITOR.md §7). */
export type SnapSource = "layer" | "coast" | "lines" | "markers" | "other" | "grid" | "panes";

export interface PaintOptions {
  /** Brush diameter in screen pixels. */
  size: number;
  shape: "round" | "square" | "cells";
  edge: "smooth" | "rough";
  mode: PaintMode;
  mask: MaskKind;
  detail: "coarse" | "normal" | "fine";
  pressure: boolean;
}

/** A pointer event as tools see it: in space units and screen pixels. */
export interface ToolPointer { pt: Pt; px: L.Point; alt: boolean; shift: boolean; ctrl: boolean; button: number; pointerId: number; target: EventTarget | null; pressure: number; pointerType: string }

/** Options and transient state of every tool, kept in one mutable object (see `refresh`). */
export interface EditSession {
  // measure
  measure: { pts: Pt[]; hover?: Pt; done: boolean; /** The way of travelling, for times. */ mode?: string; /** The points are a suggested route. */ suggested?: boolean };
  /** Field brush: the field painted, what a stroke does, and the value under the pointer. */
  field: { note: string | null; op: FieldOp; amount: number; mask: MaskKind; here: string };
  // pen
  draft: Pt[];
  hover: Pt | null;
  // direct select: a working copy of the shape while points move
  editShape: Shape | null;
  editKey: string;
  vertexDrag: null | { start: Pt; orig: Shape; ring: number; index: number; moved: boolean; from?: Pt | null; edge?: [Pt, Pt] | null };
  /** Direct select: the part (polygon) clicked, which Delete removes. */
  part: number | null;
  // select: a whole feature being moved, rotated or scaled
  xform: null | { path: string; kind: "move" | "rotate" | "scale"; start: Pt; startPx: L.Point; orig: Shape; center: Pt; preview: Shape | null; moved: boolean };
  // inspect: where the press started (a drag pans instead)
  inspectDown: L.Point | null;
  /** The next click belongs to a drag that is over. */
  inspectSkip: boolean;
  // art
  art: ArtState;
  // paint tools
  paint: PaintOptions;
  /** A stroke in progress (brush, eraser, lasso, line brush): points in space units, with pressure. */
  stroke: null | { pts: Pt[]; pressure: number[]; subtract: boolean; lastPx: L.Point };
  /** What a stroke will do, recomputed while it is drawn: the area added, and what is taken from whom. */
  preview: null | { add: MultiPoly; taken: MultiPoly[]; line?: Pt[] };
  /** The fill face under the pointer, and where it was computed. */
  fillHover: null | { at: Pt; px: L.Point; face: MultiPoly; leaks: boolean; note?: string };
  snap: { on: boolean; sources: Set<SnapSource>; tolPx: number };
  /** The last snap, drawn and named in the hint. */
  snapHit: SnapHit | null;
  /** Where the pointer last was (Tab picks the next feature under it). */
  lastPt: Pt | null;
  // ---- topology and time (8c)
  /** Direct select: other features that share the dragged point or edge, and their moved shapes. */
  shared: null | { refs: VertexRef[]; orig: Map<string, Shape>; moved: Map<string, Shape> };
  /** Also change other versions of a feature that have the same points (MAP-EDITOR.md §8.2). */
  otherVersions: boolean;
  /** Per feature, which version an edit at `choiceAt` changes. Forgotten when the edit date moves. */
  versionChoice: Map<string, VersionChoice>;
  choiceAt: Cursor | undefined;
  /** An edit waiting for the version choice. */
  pending: PendingWrite | null;
  /** New versions were made: offer to link the change to an event. */
  eventOffer: null | { paths: string[]; date: string };
  /** Places that are now inside another region (the region checks for what an edit changed). */
  regionOffer: null | { items: { path: string; key: string; region: string }[] };
  /** Issues the last edit introduced (live validation). */
  liveIssues: ShapeIssue[];
  /** Ghosts of the previous and next version under the edited feature. */
  onion: boolean;
  /** Knife: the parts of a split, before they are written. */
  split: null | { path: string; parts: SplitPart[] };
  /** Subdivide: seed points. */
  seeds: Pt[];
  /** Options of the structural operations. */
  op: { strength: number; distance: string; width: string; mergeWith: string; mergeKeep: "drop" | "part-of"; convertTo: "outline" | "area" };
  /** A preview of a structural operation: the new shapes, and what moves (weld). */
  opPreview: null | { key: string; shapes: Map<string, Shape>; moves?: { from: Pt; to: Pt }[]; text: string; error?: string };
  /** A place on the map to show (a check's location). */
  flash: null | { at: Pt; area?: MultiPoly; until: number };
  // ---- tracing, sketches and extras (8e)
  /** The magic wand: its options, and what it would trace under the pointer. */
  wand: { tolerance: number; contiguous: boolean; intoLines: boolean; hover: import("./wand.ts").WandHover | null };
  /** Knock-on effects of the last edit on ranges and places (MAP-EDITOR.md §8.7), and whether the details are open. */
  envToast: null | { k: KnockOn; at: number; open: boolean; ms: number };
  /** Numeric entry (§8.9): a length typed while the pen or measure is on, for the next segment. */
  numeric: string;
  /** Rapid placement: the base of the numbered names ("Village" → Village 1, Village 2…). */
  placeBase: string;
  /** F2: renaming the selected note, inline. */
  renaming: null | { path: string; name: string };
}

export interface ArtState {
  brush: number; rough: number; terrain: string; symbol: string; symbolPx: number; roadStyle: RoadStyle; riverPx: number; labelPx: number;
  selItem: { layerId: string; index: number } | null;
  selImage: string | null;
  selPt: Pt | null;
  calib: null | { mode: "distance" | "match"; pts: Pt[] };
  calibDist: string;
  labelInput: null | { at: Pt; x: number; y: number; text: string };
  promoteName: string;
  zoneType: string;
  stroke: null | { tool: ArtTool; pts: Pt[]; startPx: L.Point };
  drag: null | { kind: "item" | "image" | "image-scale"; start: Pt; orig: any; moved: boolean };
}

const savedMode = () => { try { return localStorage.getItem("wb.travel-mode") ?? undefined; } catch { return undefined; } };
export function newSession(): EditSession {
  return {
    measure: { pts: [], done: false, mode: savedMode() }, field: { note: null, op: "raise", amount: 200, mask: "none", here: "" }, draft: [], hover: null, editShape: null, editKey: "", vertexDrag: null, part: null, xform: null, inspectDown: null, inspectSkip: false,
    paint: { size: 40, shape: "round", edge: "smooth", mode: "take", mask: "default", detail: "normal", pressure: true },
    stroke: null, preview: null, fillHover: null, snap: { on: true, sources: new Set(["layer", "coast"]), tolPx: 8 }, snapHit: null, lastPt: null,
    shared: null, otherVersions: false, versionChoice: new Map(), choiceAt: undefined, pending: null, eventOffer: null, regionOffer: null, liveIssues: [],
    wand: { tolerance: 24, contiguous: false, intoLines: true, hover: null }, envToast: null, numeric: "", placeBase: "", renaming: null,
    onion: false, split: null, seeds: [], op: { strength: 2, distance: "", width: "", mergeWith: "", mergeKeep: "drop", convertTo: "outline" }, opPreview: null, flash: null,
    art: {
      brush: 24, rough: 0.5, terrain: "forest", symbol: "mountain", symbolPx: 22, roadStyle: "road", riverPx: 4, labelPx: 18,
      selItem: null, selImage: null, selPt: null, calib: null, calibDist: "", labelInput: null, promoteName: "", zoneType: "island", stroke: null, drag: null,
    },
  };
}

/** What the inspector looks at: a point, a second one to compare it with, or an area. */
export interface Inspected { at: Pt; note?: string; compare?: Pt; area?: MultiPoly }

/** What a tool can see and do. Rebuilt every render; handlers always get the current one. */
export interface ToolCtx {
  vault: Vault;
  space: string;
  info?: MapInfo;
  /** The date the map shows. */
  cursor: Cursor;
  /** The date edits apply to (the cursor, unless pinned). */
  editCursor: Cursor;
  map: L.Map;
  container: HTMLElement;
  tool: Tool;
  setTool: (t: Tool) => void;
  session: EditSession;
  /** Redraw previews and the panels after changing the session. */
  refresh: () => void;
  run: (label: string, ms: Mutation[]) => Promise<boolean>;
  status: (text: string, kind?: "error") => void;
  /** Put a note that is being placed at a point. */
  placeOnce?: (what: { path?: string; name?: string }, at: Pt) => void;
  selected: string | null;
  select: (path: string | null) => void;
  layers: LayerState;
  /** Layers (types) that can't be picked or edited. */
  locked: Set<string>;
  match: ((n: NoteRecord) => boolean) | null;
  filterMode: "hide" | "dim";
  /** Screen pixels per space unit. */
  scale: () => number;
  pxOf: (q: Pt) => L.Point;
  // art
  doc: ArtDoc;
  saveArt: (next: ArtDoc, label: string) => Promise<boolean>;
  artPreview: (fn: ((g: CanvasRenderingContext2D, v: View) => void) | null) => void;
  // inspect
  onInspect?: (x: Inspected | null) => void;
  pin?: ({ space: string } & Inspected) | null;
  /** Show this attribute on the map (while its field is painted). */
  showField?: (attr: string) => void;
  // paint
  /** The vault's version (caches of masks and snap targets go by it). */
  version: number;
  /** The feature the paint tools paint into. */
  active: string | null;
  setActive: (path: string | null) => void;
  /** The visible map, in space units. */
  viewBox: () => [number, number, number, number];
  /** Other panes showing other spaces, with the map from their space into this one (cross-pane snapping, MAP-EDITOR.md §4.4). */
  others?: OtherPane[];
  /** Ask for a point from another pane (in this space's units); no label clears the request. */
  offerPoint?: (label: string | null, take?: (pt: Pt) => void) => void;
}

/** Another pane in multi-map mode, as a snap source. */
export interface OtherPane { id: string; space: string; title: string; cursor: Cursor; T: Affine }

/** Drawing helpers for a tool's overlay (a Leaflet layer group cleared before each draw). */
export interface Draw {
  line: (pts: Pt[], o: L.PolylineOptions) => void;
  area: (polys: Pt[][][], o: L.PolylineOptions) => void;
  dot: (q: Pt, o: L.CircleMarkerOptions) => void;
  /** A small text label (grid cell names). */
  text: (q: Pt, text: string, className?: string) => void;
}

/** A tool's behaviour. Every handler gets the current context. */
export interface ToolImpl {
  /** Return true to take the press (the map doesn't pan). */
  down?: (e: ToolPointer, c: ToolCtx) => boolean | void;
  move?: (e: ToolPointer, c: ToolCtx) => void;
  up?: (e: ToolPointer, c: ToolCtx) => Promise<void> | void;
  /** Return true to take the double-click (the default for every tool but browsing). */
  dbl?: (e: ToolPointer, c: ToolCtx) => boolean;
  /** Return false to let the map have the click (the default takes it). */
  click?: (e: ToolPointer, c: ToolCtx) => boolean;
  /** Return true if the key was handled. */
  key?: (e: KeyboardEvent, c: ToolCtx) => boolean;
  hint: (c: ToolCtx) => string;
  overlay?: (c: ToolCtx, d: Draw) => void;
}
