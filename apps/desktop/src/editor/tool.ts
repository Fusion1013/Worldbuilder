import type L from "leaflet";
import type { ArtDoc, Cursor, MapInfo, MultiPoly, Mutation, NoteRecord, PaintMode, Pt, RoadStyle, Shape, SnapHit, Vault } from "@worldbuilder/core";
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
  | { kind: "measure" }
  | { kind: "inspect" }
  | { kind: "draw"; path: string; shape: "area" | "line" }
  | { kind: "edit-shape"; path?: string }
  | { kind: PaintToolKind }
  | { kind: "art"; tool: ArtTool };

/** The paint tools (MAP-EDITOR.md §6): they work on the active feature. */
export type PaintToolKind = "brush" | "eraser" | "lasso" | "fill" | "line-brush";
export const PAINT_TOOLS: PaintToolKind[] = ["brush", "eraser", "lasso", "fill", "line-brush"];

/** Where a brush may paint: the type's default (`map.edit.clip-to`), or a choice for this session. */
export type MaskKind = "default" | "none" | "land" | "water" | "parent" | "selection";
/** Snap sources (MAP-EDITOR.md §7). */
export type SnapSource = "layer" | "coast" | "lines" | "markers" | "other" | "grid";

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
  measure: { pts: Pt[]; hover?: Pt; done: boolean };
  // pen
  draft: Pt[];
  hover: Pt | null;
  // direct select: a working copy of the shape while points move
  editShape: Shape | null;
  editKey: string;
  vertexDrag: null | { start: Pt; orig: Shape; ring: number; index: number; moved: boolean };
  // select: a whole feature being moved, rotated or scaled
  xform: null | { path: string; kind: "move" | "rotate" | "scale"; start: Pt; startPx: L.Point; orig: Shape; center: Pt; preview: Shape | null; moved: boolean };
  // inspect: where the press started (a drag pans instead)
  inspectDown: L.Point | null;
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

export function newSession(): EditSession {
  return {
    measure: { pts: [], done: false }, draft: [], hover: null, editShape: null, editKey: "", vertexDrag: null, xform: null, inspectDown: null,
    paint: { size: 40, shape: "round", edge: "smooth", mode: "take", mask: "default", detail: "normal", pressure: true },
    stroke: null, preview: null, fillHover: null, snap: { on: true, sources: new Set(["layer", "coast"]), tolPx: 8 }, snapHit: null, lastPt: null,
    art: {
      brush: 24, rough: 0.5, terrain: "forest", symbol: "mountain", symbolPx: 22, roadStyle: "road", riverPx: 4, labelPx: 18,
      selItem: null, selImage: null, selPt: null, calib: null, calibDist: "", labelInput: null, promoteName: "", zoneType: "island", stroke: null, drag: null,
    },
  };
}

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
  onInspect?: (x: { at: Pt; note?: string } | null) => void;
  pin?: { space: string; at: Pt } | null;
  // paint
  /** The vault's version (caches of masks and snap targets go by it). */
  version: number;
  /** The feature the paint tools paint into. */
  active: string | null;
  setActive: (path: string | null) => void;
  /** The visible map, in space units. */
  viewBox: () => [number, number, number, number];
}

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
