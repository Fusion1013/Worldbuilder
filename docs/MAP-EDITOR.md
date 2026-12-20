---
title: Worldbuilder — Map Editor Redesign
status: draft
version: 0.1
date: 2026-12-20
tags: [design, worldbuilder, maps, editor]
---

# Worldbuilder — Map Editor Redesign

> **Companion to [DESIGN.md](DESIGN.md) and [GEOGRAPHY.md](GEOGRAPHY.md).** This document designs a proposed Phase 8: a rework of how map features are created and edited. Map features are note shapes such as regions, nation borders, biomes, islands, rivers and roads. Placed markers count too. The redesign has three headline features:
> 1. **Multi-map mode**: view and edit several maps at once, side by side or stacked. This makes it easier to line up maps of different spaces, scales or dates and check that their features match.
> 2. **An edit mode built around features**: select a feature on the map and change it there. You no longer go through the note panel's *Draw area* / *Edit shape* buttons for one note at a time. Merging, splitting, cutting holes, shared borders and snapping are all built in.
> 3. **Paint mode for features**: brushes, a fill bucket and a lasso draw note shapes directly, the same way map art is painted today. You no longer have to click out every point of a polygon in order.
>
> [§8](#8-further-features-with-the-same-goal) adds features with the same goal: shared borders and gap checks, editing over time, hierarchy-aware regions, tracing from reference images, grid painting, live environment feedback, and more.

---

## 1. Goals and principles

### 1.1 Goals

- **E1. Drawing a nation should feel like painting, not surveying.** Making a rough 30-point border should take seconds of brushing, not a minute of careful clicking.
- **E2. Neighbours stay neighbours.** Moving the border between Aldor and The Marches moves it for both. Painting one region into another takes the land from the other, with no gaps or overlaps unless the user wants them.
- **E3. Edit what you see.** Any feature on the map can be selected, reshaped, split, merged, renamed or retyped from the map. You don't have to find its note first.
- **E4. See several maps together.** A city map beside its world map, the political map over the terrain map, and 1030 beside 1040 are all one click away. An edit in one pane shows in the others at once.
- **E5. Time is never a surprise.** Every edit says which shape version it changes. Making a new border version is as easy as editing the current one.
- **E6. Nothing new to learn twice.** Feature brushes, art brushes and the field brushes planned in GEOGRAPHY.md 7c share one tool framework, one options bar and one set of shortcuts.

### 1.2 Principles carried over

These come from [DESIGN.md](DESIGN.md) and [GEOGRAPHY.md](GEOGRAPHY.md), and the redesign keeps them strictly:

| Principle | What it means here |
|---|---|
| The vault is the database (DESIGN.md §1) | Shapes stay plain GeoJSON sidecar files linked by `shape` / `shape@date`. The editor adds no hidden geometry store, so topology is computed, not saved ([D-E2](#12-decisions-and-alternatives)). |
| Art is decoration, features are facts (DESIGN.md §7.9, D-G3) | Paint mode writes **note shapes**, never art, and art brushes never write notes. Art outlines are only ever *copied* into features ([§8.5](#85-trace-from-art-and-reference-images)) or offered as snap targets. |
| Every edit is one undo step (DESIGN.md §6.4) | A brush stroke that changes three regions is one step: "Paint Aldor (takes 120 km² from The Marches)". |
| Round-trip safe files (DESIGN.md §5.1) | Shape files are written in the same stable layout as now: one ring per line. Painting doesn't reorder untouched rings. |
| Dated values switch, they don't morph (D16) | Editing at a date changes one version. Editing across versions is an explicit choice ([§8.2](#82-editing-over-time)). |
| Secrets never leak (DESIGN.md §10) | GM-only features are marked in every editor list and pane. Multi-map panes in player preview hide them as the main map does. |

### 1.3 Non-goals

- **Pixel painting.** Brushes produce vector polygons (D13). There is no raster "nation layer".
- **Procedural world generation.** Generating coastlines or nations from noise is out of scope. Procedural *helpers* such as smoothing, roughening and Voronoi subdivision are in scope ([§8.3](#83-hierarchy-aware-regions)).
- **Real-world GIS.** No projections and no shapefile import beyond GeoJSON. Spaces stay flat (`CRS.Simple`).
- **Morphing borders between dates** (D16).

---

## 2. The editor today

This section lists what the current editor ([MapEditor.tsx](../apps/desktop/src/MapEditor.tsx), [shapeedit.ts](../apps/desktop/src/shapeedit.ts), the Shape section of [NotePanel.tsx](../apps/desktop/src/NotePanel.tsx)) can do and where it gets in the way. Phase 4 built it ([PHASE4.md](PHASE4.md)) and Phase 7a added zones from art ([PHASE7A.md](PHASE7A.md)).

### 2.1 What exists

| Area | Today |
|---|---|
| Tools | One `Tool` at a time: `none`, `measure`, `inspect`, `draw` (one note, area or line), `edit-shape` (one note) and `art` (ten art sub-tools). |
| Drawing a shape | Open the note, then press **Draw area** or **Draw line** in its Shape section. Click every point in order, then double-click or press Enter. Backspace removes the last point. |
| Editing a shape | **Edit shape** on the note panel. Drag a vertex, drag a midpoint to add one, Alt+click to delete one. All rings and parts can be dragged, but none can be added or removed. |
| Shape versions | **New version from <date>** copies the version in force to `shape@date`. A plain edit rewrites whichever version is in force at the cursor. |
| Painting | Brushes exist **only for map art**: land and water (union and difference with roughening), terrain, rivers, roads, stamps, labels and an eraser. The geometry for this is already in core: `strokeArea`, `union`, `difference`, `intersection`, `simplify` and `roughen`. |
| Art → feature | Select an art area and choose **Make zone**, or select an art river or road and choose **Make note**. Either copies the outline once. |
| Checks | Region checks compare `region` properties with the drawn borders. |
| Multiple maps | One map view at a time. The view modes are Map, Timeline, Both (map over timeline), Table and Graph. Maps of one space share features, and child spaces with an `extent` show as a footprint on the parent map. |

### 2.2 Pain points

| # | Problem | Where it shows |
|---|---|---|
| P1 | **Point-by-point drawing.** An area is a sequence of clicks in order, so a coastline-hugging border needs hundreds of them. You can't paint, lasso or fill. | `finishDraw`, `draft` in MapEditor |
| P2 | **Note first, map second.** To draw or edit a shape you find the note, open it, and press a button in its side panel. You can't click a region on the map and start reshaping it. Creating a new region means creating the note first. | NotePanel Shape section; shapes are only `interactive` when `tool.kind === "none"` |
| P3 | **Borders are independent polygons.** Aldor and The Marches each store their own copy of their shared border. Moving one leaves a gap or an overlap, and nothing warns about it. The sample world's 1039 border change had to be traced twice. | `shapeMutations` writes one note |
| P4 | **No boolean or structural tools.** You can't merge, split, cut a hole, add an island to a region, or turn a line into an area. PHASE4.md lists multi-ring editing as left for later. | `ringsOf` flattens rings for dragging only |
| P5 | **No snapping.** New borders don't snap to coastlines, other borders, art outlines, the grid or rivers. Rivers don't snap to coasts or to each other. | PHASE4.md "Not done" |
| P6 | **One map at a time.** Lining up the Varn city map with Varn on the world map, or the Atlas art with the political image, means switching back and forth. Comparing two dates means scrubbing. | Single `mapHandle` and `tool` in App.tsx |
| P7 | **Silent time behaviour.** An edit rewrites the version in force at the cursor, which may be a version that started centuries earlier. Nothing says which version is being changed. | `shapeMutations` uses `shapeAt(n, cursor)` |
| P8 | **Art and features look alike but behave differently.** The *Map art* panel has brushes, and features have only vertex editing. Users try to paint a nation with the terrain brush and get art that the inspector ignores. | Two separate tool sets |
| P9 | **The editor is one 900-line component.** Pointer handlers are attached once and read every option through refs. Adding a tool means touching `down`, `move`, `up`, `dbl`, `click`, `key`, the preview code and the hint text. | MapEditor.tsx |

The redesign answers each of these. [§10](#10-how-the-design-answers-the-pain-points) maps the pain points to the features that fix them.

---

## 3. Concepts and glossary

| Term | Meaning |
|---|---|
| **Feature** | A note with a `shape` (area or line) or a location (`coords` / `at`) on the current space. Features are facts. |
| **Feature layer** | A group of features edited together. By default there is one per type (`region`, `biome`, `island`, `river`…), like the existing Layers panel. Schemas can group types into one layer ([§6.4](#64-layer-rules-in-schemas)). |
| **Active layer** | The layer that new shapes and brush strokes go to. Clicks on other layers select features but don't paint them. |
| **Active feature** | The feature a brush paints into, such as "Aldor". It is shown in the options bar. |
| **Exclusive layer** | A layer whose areas may not overlap: political regions at the same level, or biomes. Painting one feature takes area from its neighbours in the same layer ([§6.2](#62-exclusive-and-overlapping-layers)). |
| **Mask** | An area that strokes are clipped to, such as "land only" (landmass zones) or "inside Aldor" (the parent region). |
| **Shared edge** | A run of border that two features in a layer have in common. It is computed when editing ([§8.1](#81-shared-borders-and-topology)), never stored. |
| **Edit date** | The date edits apply to. It is the time cursor by default, and can be pinned. It shows which shape version a change goes into ([§8.2](#82-editing-over-time)). |
| **Pane** | One map viewport in multi-map mode. Each pane has its own map, date and view, and all panes share one tool and one selection ([§4](#4-multi-map-mode)). |
| **Sketch** | A shape drawn before deciding which note it belongs to. It is kept in the map's sketch file until it is assigned or discarded ([§8.6](#86-sketches-draw-first-decide-later)). |

---

## 4. Multi-map mode

### 4.1 What it is for

| Use | Example in the sample world |
|---|---|
| Line up a nested map with its parent | *Varn City* (space `varn`, metres) beside *Erathis* (space `world`, km), to place the city's footprint and check that its harbour faces the same sea. |
| Compare two maps of one space | *Erathis* (image) beside *Erathis - Atlas* (art), to check that the art coastline matches the image, and that both match the landmass zones. |
| Compare two dates | Aldor in 1030 (Port Salen enclave) beside Aldor in 1040, while editing the 1039 border change. |
| Compare two themes | Political regions in one pane and biomes or a range layer in the other. |
| Check a battlefield | *Greyford Field* beside the world map around Greyford, to check that the river crossing is where the Grey actually runs. |

### 4.2 Layouts

A **Panes** control in the map toolbar picks the layout. The choice is saved per vault in local UI state, not in the vault.

| Layout | Description |
|---|---|
| **Single** | Today's view. |
| **Side by side** | Two panes, split vertically, with a draggable divider. |
| **Stacked** | Two panes, split horizontally. |
| **Grid** | Up to four panes, 2 × 2. |
| **Overlay** | Two maps in **one** pane, the second drawn over the first. A **swipe** bar or an **opacity** slider shows one or the other. This works best for two maps of one space, or a child map over its parent's extent. |
| **Inset** | A small floating pane in a corner of the main pane. It follows the main pane's pointer or selection ("where am I on the world map?"). It can be docked to any corner and resized. |

Every pane has a small header: a map picker (any map note, grouped by space), a date control (*follows main* or *own date*), a link toggle ([§4.3](#43-linking-panes)) and a close button. A map note can be dropped from the explorer onto a pane header to open it there.

### 4.3 Linking panes

Panes can be **linked**, so panning and zooming one moves the others. How the link works depends on how the spaces relate:

| Relation between the two maps | Link behaviour |
|---|---|
| Same space | Exact: same centre and zoom. |
| Child space with an `extent` in the parent (`varn` in `world`) | An affine transform from the extent and the child's `bounds`. Pan the city and the world pane follows. The zoom is offset by `log2(scale ratio)`, so both show the same ground. |
| Child space with only an `anchor` (no extent) | The child pane's centre is tied to the anchor. Panning the parent re-centres on the anchor, and zoom is not linked. A hint offers **Set extent…** ([§4.5](#45-alignment-tools)). |
| Further up or down the tree (`mill-map` → `greyford-field` → `world`) | The transforms are chained. |
| Unrelated spaces | No pan link. Only the pointer ghost is offered, and only if the user aligns them ([§4.5](#45-alignment-tools)). |

The transform chain comes from the existing space definitions (`parent`, `anchor`, `extent`, `bounds`). It is computed once per vault version and lives in core as `spaceTransform(from, to): Affine | null`. MapView already projects child markers into the parent, so the same transform serves both.

**Pointer ghost.** In linked panes the pointer's position is shown in every other pane as a crosshair. The ghost also shows the readout in each pane's own units ("1180.2, 1420.1 km" beside "214, 610 m"). This is the fastest way to check that features match: hover the harbour mouth in one pane and see where it lands in the other.

**Selection ghost.** A feature selected in one pane is outlined in every pane that can show it. If the other pane is a different space, the outline is projected through the transform.

### 4.4 Editing in any pane

- All panes share **one tool and one selection**. Each pane has its own map, date and view.
- A stroke or vertex drag in any pane writes to the vault. The other panes redraw from the vault change, as they would after an outside edit.
- A pane can be **locked** so that it is only a reference and ignores tool input. A pane showing an *own date* that differs from the edit date shows a small "different date" badge on edit tools, so it's clear which version a stroke there changes ([§8.2](#82-editing-over-time)).
- **Cross-pane snapping.** When the panes are linked, snapping can use features from the other pane, projected through the transform. Example: trace the city wall in *Varn City* while snapping to the coastline of the Isle of Thessa drawn on the world map. This is a snap source like any other ([§7](#7-snapping)).

### 4.5 Alignment tools

These tools exist to get two maps to agree:

| Tool | What it does |
|---|---|
| **Set extent by two points** | Click two points in the child pane, then the matching two points in the parent pane. This writes `extent` for the child space in `config.yaml`, as one undo step. Rotation is not supported (spaces are axis-aligned), so the fit is scale and shift, like image calibration today. |
| **Drag the footprint** | In overlay layout, drag or scale the child map over the parent. The extent updates when you let go. |
| **Calibrate an image across panes** | The existing *Match points* calibration ([MapEditor.tsx](../apps/desktop/src/MapEditor.tsx), `calibrate`) can take its "where it really is" points from another pane. For example, a scanned regional map in one pane is calibrated against places on the world map in the other. |
| **Mismatch report** | For two linked maps, list features whose positions disagree beyond a tolerance. A typical case is a note placed on both the parent and the child map whose child-map position projects to somewhere else. Examples: *The Drowned Lantern* placed in `varn` but its anchor in `world` falls outside the `varn` extent, or a river that crosses the child's extent edge at a point that doesn't meet its parent-map course. Each entry has **Show** (flashes both panes) and, where possible, **Fix** (moves the child item to the projected position). |

### 4.6 Compare views for time

The *Compare dates* preset opens two panes on the same map, linked, with the left on *edit date* and the right on a second date. A **difference overlay** can be turned on: area that changed hands between the two dates is hatched, coloured by the gaining feature, and labelled with the area ("Aldor → The Marches, 1,840 km²"). The same computation powers the version strip in [§8.2](#82-editing-over-time).

---

## 5. Edit mode

### 5.1 One mode for editing

Today editing is spread over the map toolbar (*Measure*, *Map art*, *Checks*), the note panel (*Draw area*, *Edit shape*, *New version*) and a floating art panel. The redesign adds one **Edit** toggle to the map toolbar (shortcut `E`). Leaving edit mode returns to browsing, which is the current default with markers that open notes on click.

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│ [Browse | Edit]  Panes ▾  Layers ▾  Filter …          Edit date: 1040-04-15 📌│  map toolbar
├──────────────────────────────────────────────────────────────────────────────┤
│ Options bar: Brush ● 40px  Hardness ▮▮▯  Mode: Take from neighbours ▾          │  depends on tool
│              Active: [■ Aldor ▾]   Mask: Land only ▾   Snap: ⧉ edges ⧉ coast   │
├────┬─────────────────────────────────────────────────────┬────────────────────┤
│ ↖  │                                                     │ FEATURES           │
│ ⬚  │                                                     │ ▾ Regions (excl.)  │
│ ✎  │                                                     │   ■ Aldor     ✎ 👁 │
│ 🖌  │                   map pane(s)                       │   ■ The Marches 👁 │
│ ◩  │                                                     │   ■ Thessan Isles  │
│ ⌫  │                                                     │ ▸ Biomes (excl.)   │
│ ✂  │                                                     │ ▸ Islands          │
│ ⟋  │                                                     │ ▸ Rivers           │
│ 📍 │                                                     │ ▸ Routes           │
│ ── │                                                     │ ▸ Sketches (2)     │
│ ✎A │                                                     │ ─────────────────  │
│    │                                                     │ SELECTION          │
│    │                                                     │ Aldor · region     │
│    │                                                     │ 412,000 km² · 3 pts│
│    │                                                     │ Version: since 1039│
├────┴─────────────────────────────────────────────────────┴────────────────────┤
│ 1203.5, 884.2 km · hex 0412 · snapped to: The Marches (edge)  · 2 issues ⚠     │  status bar
└──────────────────────────────────────────────────────────────────────────────┘
```

- **Tool rail** (left): the tools in [§5.3](#53-tools). Feature tools come first and art tools sit below a divider (✎A opens the art group), so feature tools are the default.
- **Options bar** (top): the current tool's options, the **active feature**, the **mask** and **snapping**. It is the same component for every tool, and it replaces the art panel's option rows.
- **Features panel** (right, shown in place of the note panel while in edit mode, and resizable): [§5.2](#52-the-features-panel).
- **Status bar** (bottom): coordinates and grid cell as today, plus what the pointer is snapped to and the live validation count ([§8.8](#88-live-validation)).

The note panel stays one click away: double-click a feature, or press `Enter` with a feature selected, to open its note.

### 5.2 The Features panel

A tree of everything editable on the current space at the edit date, grouped by feature layer.

| Element | Behaviour |
|---|---|
| Layer row | Name, count, **exclusive** badge, show/hide, lock, **solo** (show only this layer), opacity, and a radio to make it the **active layer**. This reuses and extends `LayerState`. |
| Feature row | Colour swatch, title, area or length, version badge (`since 1039`), GM badge if secret. Click to select it (the map pans to it if it is off screen). Double-click to open the note. The pencil icon makes it the active feature. |
| **+ New** on a layer | Prompts for a name only, since the type is the layer's. It creates the note from the type's template, with `space` and `fc-date` filled in as *New note here* does today, makes it the active feature, and switches to the brush. You draw the shape next, without going through the note panel. |
| Search box | Filters the tree by title. It also accepts the query language (`within [[Aldor]]`). |
| Features with no shape | Listed greyed out under each layer ("3 regions have no shape yet"). Click one to make it active and paint it. This turns "find every region without a border" into a to-do list. |
| Sketches | Shapes not yet assigned to a note ([§8.6](#86-sketches-draw-first-decide-later)). |

The **Selection** card under the tree shows the selected feature or features. It lists the type, area, length, ring and part count, the version in force and its date range, containing regions (as the note panel shows today), and quick property fields from the schema marked `map.quick: true` (a region's `ruler`, a biome's `biome`). It holds the structural actions in [§5.4](#54-structural-operations) as buttons.

### 5.3 Tools

| Key | Tool | What it does |
|---|---|---|
| `V` | **Select** | Click selects a feature. Shift-click adds to the selection, and dragging empty space box-selects. Dragging a selected feature moves it (all its rings). Handles rotate and scale it. Markers can be dragged as they are today. |
| `A` | **Direct select** (vertices) | The current *Edit shape* behaviour, on any feature you click, with no note-panel step: drag a vertex, drag a midpoint to add one, Alt+click to delete one. New: box-select vertices and move them together, press Delete to remove them, and **shared vertices move together** ([§8.1](#81-shared-borders-and-topology)). |
| `P` | **Pen** | Click-by-click drawing, as today, kept for precise work. New: click and drag to make a smooth curve segment (sampled into vertices on commit). Close by clicking the first point. Hold Shift to constrain angles. Snapping applies. |
| `B` | **Brush** | Paints into the active feature ([§6](#6-paint-mode)). Alt (or the right mouse button) subtracts. |
| `G` | **Fill** | A bucket fill. Click inside a closed area bounded by other features, coastlines or the mask, and that area is added to the active feature ([§6.3](#63-fill-and-lasso)). |
| `L` | **Lasso** | A freehand or polygonal (Alt) lasso that adds the enclosed area. With Alt+Shift it subtracts. |
| `X` | **Eraser** | Removes area or line from any unlocked feature under the brush. |
| `K` | **Knife** | Draw a line across a feature to **split** it. Each side becomes a part, and the dialog offers to make the new part a new note ([§5.4](#54-structural-operations)). |
| `R` | **Reshape** | Draw a line that leaves a border and comes back to it. The border between the two crossings is replaced with the drawn line. For a shared border, both neighbours change. This is the fastest way to fix a stretch of border without moving vertices one by one. |
| `N` | **Line brush** | Freehand line for rivers and roads: it smooths as you draw, starts and ends on snap targets (coasts, other rivers, settlements), and can **continue** a selected line from its end. |
| `T` | **Place** | Click to create a marker note of a chosen type at that point (rapid placement: "Village 1", "Village 2"…, renamed later in the panel). It snaps to roads and rivers if snapping is on. |
| `M` | **Measure** | As today. |
| `I` | **Inspect** | As today, and also available in edit mode. |

The **art tools** (land, water, terrain, river, road, stamp, label, image) move into an *Art* group on the same rail and use the same options bar. Their behaviour is unchanged. What changes is that the options bar says **"Art: decoration only"** in a muted colour while an art tool is active, and offers **Paint as feature instead** when the art layer has a matching feature layer (terrain forest → Biomes). This tackles P8 at the point where users go wrong.

### 5.4 Structural operations

These are available from the Selection card, the right-click menu and the command palette. Each is one undo step, and each writes only the shape files and properties it must.

| Operation | Input | Result |
|---|---|---|
| **Merge** | Two or more area features | The union goes into the first selected feature. The others either keep their notes and lose their shape (the default, since the notes still have lore) or are added as `part-of` the merged feature (an option). Shown as "Merge The Marches into Aldor". |
| **Split** | One area and a knife line, or two features and *Split along shared edge* | One feature becomes several parts. The dialog shows the parts coloured and asks for each: keep it in this note, move it to an existing note, or create a new note (name, type defaults to the same). |
| **Cut hole** | An area, then a lasso or pen shape inside it | The shape becomes a hole. In an exclusive layer, the dialog offers to give the hole to a neighbour or to a new feature, such as an enclave. |
| **Add part** | An area, then any area tool | Adds a separate island or exclave as a new polygon in the MultiPolygon. Brushing outside the current area does this automatically. |
| **Remove part** | Click a part with Direct select, then press Delete | Removes one polygon of a MultiPolygon. |
| **Convert** | A line or an area | Line → area: buffer by a width ("River valley 2 km wide"), or close the ring. Area → line: take the outline, or the centre line of a long thin area. |
| **Smooth / simplify / roughen** | Any shape or a vertex selection | These use `simplify` and `roughen` from core, with a live preview and a strength slider. Smoothing adds a Chaikin pass, which core gains. Shared edges stay shared ([§8.1](#81-shared-borders-and-topology)). |
| **Clip to mask** | An area | Intersects the area with the land mask or the parent region. "Clip Aldor to land" removes the parts that run into the sea. |
| **Copy shape from…** | An area, plus another feature or an art area | Replaces or adds to the shape with a copy of the other outline. This generalises today's *Make zone* to any feature, existing notes included. |
| **Offset** | An area or line | Grows or shrinks it by a distance. Useful for a coastal strip, a border march or a buffer zone. |

---

## 6. Paint mode

### 6.1 Brushes for features

The **Brush** tool reuses the art brush machinery that already exists in core:
1. The pointer stroke is collected in space units, as `stroke.pts` is today.
2. It is simplified (`simplify`) at a tolerance tied to the screen.
3. It is turned into an area (`strokeArea`) with the brush radius.
4. It is combined with the active feature's current shape (`union` to add, `difference` to subtract).

What is new is the layer rules ([§6.2](#62-exclusive-and-overlapping-layers)), the mask, snapping and how the result is written.

| Option | Meaning |
|---|---|
| **Size** | Screen pixels, stored in space units, as art brushes are today ("sizes are as they look now"). `[` and `]` change it. |
| **Shape** | Round, or square (good for grids and city blocks). |
| **Edge** | *Smooth*: the stroke outline is simplified. *Rough*: `roughen` is applied for natural borders. *Follow*: the edge snaps to nearby snap targets within the brush radius ([§7](#7-snapping)). |
| **Mode** (exclusive layers only) | *Take from neighbours*, *Fill empty only* or *Overlap* ([§6.2](#62-exclusive-and-overlapping-layers)). |
| **Mask** | *None*, *Land only*, *Water only*, *Inside parent region* or *Inside selection*. The stroke area is intersected with the mask before it is applied. |
| **Detail** | The vertex density of the result, from coarse to fine. It is applied with `simplify` at commit, so a whole-continent stroke doesn't write 20,000 points. The default is about 1.5 screen pixels at the zoom you paint at. |
| **Pressure** | With a pen tablet, pressure changes the size. This uses the `pressure` field on pointer events. |

**Live preview.** While a stroke is in progress the preview shows the result, not just the stroke: the active feature's new outline, plus hatching on the area being taken from neighbours. It uses the art canvas's preview hook (`setPreview`). Boolean operations run at most every 50 ms during the stroke, on the area near the stroke only, and fully once on commit.

**Commit.** When you let go, the editor builds one mutation list with the new shape of every affected feature (`shapeMutations` for each) and runs it as one undo step. The step's label names the active feature and every neighbour it changed.

### 6.2 Exclusive and overlapping layers

Some features must tile without overlap, and others may overlap freely:

| Layer | Default rule | Why |
|---|---|---|
| Regions at the same level (`region`, siblings under one parent) | **Exclusive** | Two nations can't both own the same field, unless the user says they do. |
| Biomes | **Exclusive** | The locality resolver picks the smallest zone anyway (D-G7). Painting biomes as a tiling avoids accidental overlaps. |
| Landmass / island vs water-body | **Exclusive with each other** | Land and water don't overlap. Painting land takes from water-body zones. |
| Geology, climate zones | Exclusive within the layer | Same reasoning as biomes. |
| Generic `zone`, hazards, distributions' own shapes | **Overlap** | These are meant to overlap. |
| Lines (rivers, routes) | Not applicable | Lines are never clipped by layer rules. |

In an exclusive layer the brush **Mode** picks what happens where the stroke meets another feature:
- **Take from neighbours** (the default): the stroke area is added to the active feature and removed from every other feature in the layer. This is how you move a border by painting over it.
- **Fill empty only**: the stroke only adds area that no feature in the layer owns. It's good for filling up to existing borders without disturbing them, for example painting a new nation into unclaimed land.
- **Overlap**: ignore the rule for this stroke. The result is flagged by validation ([§8.8](#88-live-validation)) unless the overlap is marked intentional ([§8.1](#81-shared-borders-and-topology)).

Rules come from schemas ([§6.4](#64-layer-rules-in-schemas)), so a world can declare its own exclusive groups.

### 6.3 Fill and lasso

**Fill** works like a vector paint bucket:
1. It collects the **boundaries** on the current space: every feature edge in the active layer, plus mask edges such as coastlines (landmass zones), plus optionally rivers and art outlines.
2. It finds the face that contains the click by polygonizing the boundary lines.
3. The face is added to the active feature using the current mode.

Example: in the sample world, choose *Thessan Isles* as the active feature, set the mask to *Land only*, and click each island. Every island fills to its coastline in one click. Fill is the main answer to "trace a coastline-hugging border". Polygonizing is the heaviest computation in the design. It is bounded to the view plus a margin and runs in a new geometry Web Worker ([§9.3](#93-core-additions-packagescore)) , and a hint appears if the face is unbounded ("this area isn't closed: it leaks to the edge of the map").

**Lasso** adds or removes the enclosed polygon, with snapping on its vertices. A freehand lasso is simplified like a brush stroke.

### 6.4 Layer rules in schemas

A small optional addition to the `map:` section of type schemas, next to the existing `map.area`:

```yaml
# _worldbuilder/types/region.yaml
name: Region
map:
  area: { opacity: 0.12 }
  edit:
    layer: political          # feature layer; default: the type name
    exclusive: siblings       # true | false | siblings (exclusive among notes with the same part-of)
    clip-to: parent           # none | land | water | parent: the default mask for this layer
    quick: [ruler, region]    # fields shown in the Selection card
```

```yaml
# _worldbuilder/types/biome.yaml
map:
  edit: { layer: environment, exclusive: true, clip-to: land, quick: [biome, climate] }
```

- `exclusive: siblings` means regions with the same `part-of` parent tile among themselves, while a province may sit inside its nation ([§8.3](#83-hierarchy-aware-regions)).
- Types without `map.edit` behave as overlap layers named after the type. That is today's behaviour, so existing worlds change nothing until they opt in. The starter schemas for `region`, `biome`, `landmass`, `island` and `water-body` ship with sensible defaults.
- These are schema settings, so the schema editor gains an *Editing* section for them.

### 6.5 Painting lines

The **Line brush** handles rivers, roads and other line features:
- It smooths freehand input with a moving average, then simplifies.
- **Start and end snapping**: a river can start at a lake and end on a coastline or another river (making a tributary). A road can end on a settlement marker or join another route. The snapped endpoint uses the target's actual coordinate, so lines really meet, which `river-distance` and route travel times depend on.
- **Continue**: with a line selected, starting a stroke near either end extends it.
- **Redraw a section**: like Reshape for areas, a stroke that starts and ends on the selected line replaces the section in between.
- **Width** for rivers is a property of the feature (for rendering only), not the brush.

### 6.6 Grid painting

On maps with a `grid` (square, hex-flat or hex-pointy), the brush gains a **Cells** shape. Each cell the brush touches is added as a whole cell polygon (from `gridCell`), so painted borders follow the grid exactly. This suits hex-crawl maps and the hex support planned in GEOGRAPHY.md §9.10. Fill works on cells too. The grid cell labels that PHASE4.md left for later get drawn while the Cells brush is active.

---

## 7. Snapping

One snapping service, used by Pen, Direct select, Lasso, Reshape, Knife, the line brush, Place and the brush's *Follow* edge.

| Snap source | Default | Notes |
|---|---|---|
| Vertices of features in the active layer | On | |
| Edges of features in the active layer | On | Snapping to an edge inserts a matching vertex in the neighbour, so the edge becomes shared ([§8.1](#81-shared-borders-and-topology)). |
| Coastlines (landmass / island / water-body edges) | On | |
| Other visible feature layers | Off | |
| Rivers and routes | Off for areas, on for the line brush and Place | A border that follows a river; a town on a road (DESIGN.md §7.3 lists this as an optional helper). |
| Art outlines (land, terrain areas, art rivers and roads) | Off | This is the "art outlines as snap targets" idea from GEOGRAPHY.md §3.1. Snapping only copies coordinates: it creates no link to the art. |
| Grid | Off | Cell corners and centres. |
| Features in a linked pane | Off | Projected through the space transform ([§4.4](#44-editing-in-any-pane)). |

- Snapping tolerance is in **screen pixels** (default 8), so it behaves the same at every zoom.
- The snap target is highlighted, and the status bar names it ("snapped to: The Marches (edge)").
- Hold `Ctrl` to turn snapping off for the current action. The options bar has a toggle for each source.
- A spatial index (an R-tree over segments, per space and edit date) keeps snapping under 2 ms per pointer move with 300 zones of 2,000 points each. Core gains this index, which the fill tool and validation also use.

---

## 8. Further features with the same goal

These grow out of the same framework and target the same goal: making features faster to create and harder to get wrong.

### 8.1 Shared borders and topology

**Problem P3.** Borders are stored per note, so neighbours each hold their own copy of the shared edge.

**Design.** Topology is **computed when editing, never stored** ([D-E2](#12-decisions-and-alternatives)):
- When a layer becomes editable, the editor builds a planar graph for it at the edit date: vertices within a small tolerance (0.5 screen pixels at max zoom, or an absolute value per space) are merged, and segments shared by two features are marked as shared edges.
- **Moving a shared vertex** moves it in every feature that uses it. **Dragging a shared edge's midpoint** adds the vertex to both features.
- **Reshape** across a shared edge rewrites it in both features.
- Smoothing or simplifying a shared edge processes the edge once and writes the result to both sides, so they stay identical.
- Direct select shows shared vertices as squares and unshared ones as circles, so users can see at a glance where neighbours are joined.
- A **Weld** command joins near-miss borders: vertices within a tolerance (default 4 screen pixels) of another feature's edge in the same layer are snapped onto it. Its preview shows every vertex that would move. Running it on the sample world's Aldor / The Marches pair joins their separately traced borders.
- **Intentional overlap**: a disputed territory is real in many worlds. An overlap can be marked as intended with a `disputed-with: [[The Marches]]` property on either note. The overlap is then drawn hatched in both colours, and validation leaves it alone.

Because nothing extra is stored, editing a shape file in Obsidian or by script stays fully supported. The next time the layer is opened for editing, the graph is rebuilt from the files.

### 8.2 Editing over time

**Problem P7.** It's not clear which version an edit changes.

- **Edit date.** Edit mode shows the edit date in the toolbar. It follows the time cursor by default, and the pin (📌) keeps it fixed while the cursor is scrubbed for reference.
- **Version strip.** The Selection card shows the selected feature's shape versions as a strip along the world's timeline, with the version in force highlighted:

  ```text
  Aldor   [ 0562 ─────────────── 1039-08-20 ][ 1039-08-20 ───── present ]
                                               ▲ editing this version
  ```

  Clicking a segment moves the edit date into it. Hovering shows that version as a ghost outline on the map.
- **Before the first edit of a session on a dated feature**, the options bar asks once, inline: *Change the version since 1039-08-20* or *Start a new version from 1040-04-15*. The answer is remembered for that feature until the edit date changes. This puts the existing **New version from <date>** flow into the map, at the moment it matters.
- **Onion skin.** An optional ghost of the previous version (and the next one, if any) is drawn under the shape being edited, with gained and lost area hatched ([§4.6](#46-compare-views-for-time)).
- **Apply to other versions.** A vertex selection or reshape can be applied to **every version that has the same edge**. This covers fixing a coastline-following stretch of Aldor's border that is identical in the 562 and the 1039 versions. The dialog lists the versions it would change, and the change is one undo step across several shape files.
- **Border changes as events.** When a new version is created, the dialog offers to link it to an event: pick an existing event note (*Treaty of Thessa*) or create one at the version date. The link is written as the event's `changes: [[Aldor]]` relation, so the timeline can show border changes in the event's lane. Nothing about the shape file changes.

### 8.3 Hierarchy-aware regions

Regions nest with `part-of` (provinces in nations), and the editor can use that:
- **Clip to parent**: with `clip-to: parent`, a province brush stays inside its nation's border at the edit date.
- **Subdivide**: select a region and choose *Subdivide*. Draw knife lines, or drop seed points for a quick **Voronoi** split clipped to the region, and name the parts. Each part becomes a new note `part-of` the parent, with its own shape. Optionally, the parent's shape becomes the union of its children (see the next point).
- **Derive from children**: a region with `shape: children` (a new allowed value) has no shape file of its own. Its shape is the union of its `part-of` children at each date, computed like a range. Moving a province border then moves the nation border, with no duplicate data. This is opt-in. A region with its own shape file works as before.
- **Region property sync**: after a paint stroke that moves a marker from one region's area to another's, the existing region checks ([RegionChecks.tsx](../apps/desktop/src/RegionChecks.tsx)) run for just the affected places. The status bar offers "Port Salen is now inside The Marches: set its region? [Set] [Ignore]". Worldbuilder still never changes `region` silently (DESIGN.md §7.6).

### 8.4 Quick creation of features

- **New feature from the Features panel** (+ New on a layer): name it, paint it. See [§5.2](#52-the-features-panel).
- **Paint a new feature directly**: in an exclusive layer, start a brush stroke with no active feature, or press `Shift+N`. A small inline prompt asks for a name when you let go, and the stroke becomes the shape of the new note.
- **Rapid placement** (Place tool): click, click, click to make markers of one type with numbered names. Rename later in the panel, or press `F2` with one selected.
- **Duplicate** a feature with `Ctrl+D`: a new note of the same type with a copy of the shape, offset slightly, ready to reshape. Useful for drawing many similar provinces or city districts.

### 8.5 Trace from art and reference images

GEOGRAPHY.md keeps art out of the data, and the existing *Make zone* copies an art outline once. The redesign makes this faster:
- **Fill from art**: with the Fill tool, Alt+click an art area (a painted forest) to add a **copy** of its outline to the active feature. Fill can also use art outlines as boundaries when the art snap source is on.
- **Magic wand on reference images**: click a colour region on a reference image, such as a scanned political map where Aldor is pink. The editor selects similar colours (with a tolerance slider), traces the region's outline (marching squares, then simplification) and adds it to the active feature. The tracing runs on the image's pixels in a worker, and the result is in space units through the image's calibrated bounds. This turns "trace every border of my old map by hand" into one click per region.
- **Edge detection assist** (later): the *Follow* edge snaps the brush to strong edges in the reference image, as well as to features.

The image is still never read as data: only the traced copy is, once.

### 8.6 Sketches: draw first, decide later

Sometimes the shape comes before the note: "there's a forest here, I'll name it later". A **sketch** is a shape with no note yet:
- Drawn with any area or line tool while no feature is active and the active layer is *Sketches*.
- Stored in one sidecar per map, `<map>.sketch.geojson`, linked from the map note as `sketches: "[[…]]"`. It's a FeatureCollection with a `label` and an optional intended `type` per feature, so it stays plain GeoJSON that Obsidian and GIS tools can open.
- Listed in the Features panel under *Sketches*. **Assign** turns a sketch into the shape of an existing note or a new one (one undo step: create the note, create its shape file, remove the sketch).
- Sketches are GM-only by default and never shown to players or in exports.

This also gives the existing *sketch pins* idea (DESIGN.md §7.8) a home for areas and lines.

### 8.7 Live environment feedback

Zones feed the inspector and distributions (Phase 7), so editing a biome or a coastline changes what lives where. The editor makes that visible while you work:
- With a range layer on, the range updates after each stroke. PHASE7B.md measured this at under one second.
- After a stroke, a small toast summarises **knock-on effects** at the edit date: "Emberwood −320 km²: Emberleaf range −12 %, Isle macaque range −8 %, 1 settlement moved from jungle to grassland". Clicking it opens the details. The data comes from the existing range cache and `matchNote`, recomputed only for distributions that depend on the edited layer.
- **Inspect while editing**: holding `I` temporarily shows the locality under the pointer as a hover card, without leaving the current tool.

### 8.8 Live validation

A validation pass runs on the edited features after every commit (and over the whole space on demand in **Checks**). It reuses the region checks dialog and adds:

| Check | Fix offered |
|---|---|
| Overlap between features in an exclusive layer | Give to one side or the other, split along the midline, or mark as disputed |
| Gap between neighbours narrower than a tolerance (a sliver) | Give to either side (Weld) |
| Self-intersecting ring | Clean up (splits at the crossing) |
| Tiny parts or holes below a minimum area (often brush noise) | Remove all, or keep |
| Very dense shapes (over N vertices per screen pixel at max zoom) | Simplify |
| A feature outside the space's bounds | Clip to bounds |
| A river that ends just short of a coast or another river | Snap the end |
| A settlement in water, or a port that is not on a coast (GEOGRAPHY.md §9.11) | Show it |

The status bar shows the count. Clicking it opens the list, and every entry can flash its location on the map.

### 8.9 History, keyboard and precision

- **Edit history panel**: a list of the session's undo steps by label ("Paint Aldor (takes 120 km² from The Marches)"). Click one to undo back to it. The list comes from the existing undo stack, so it is a view, not a new mechanism.
- **Keyboard-first**: single-key tool shortcuts ([§5.3](#53-tools)), `[`/`]` for brush size, `Shift+[`/`]` for hardness or detail, `Tab` to cycle the active feature among neighbours under the pointer, and every operation in the command palette.
- **Numeric entry**: while using Pen or Measure, typing a number sets the length of the next segment in space units ("120" then Enter). This is useful for straight borders such as treaty lines.
- **Straight-line borders**: Shift+click in the brush or pen draws a straight segment from the last point, for surveyed colonial-style borders.

### 8.10 Player safety while editing

- GM-only features show a GM badge in every list and a hatched outline in edit mode.
- A new feature inherits secrecy from its layer or the active folder (`secret-folders`), and the inline name prompt shows "GM-only" when that applies.
- Multi-map panes follow player preview exactly like the main map: a pane can be switched to *as players see it* to check the player version while editing the GM version beside it.

---

## 9. Architecture

### 9.1 A tool framework

MapEditor.tsx is split. The pointer handling becomes one dispatcher that forwards to the active **tool object**:

```ts
// apps/desktop/src/editor/tool.ts (sketch)
export interface EditorTool {
  id: string;
  cursor(ctx: ToolCtx): string;                 // CSS cursor
  options?: React.FC<{ ctx: ToolCtx }>;         // contents of the options bar
  hint(ctx: ToolCtx): string;                   // status hint
  down?(e: ToolPointer, ctx: ToolCtx): boolean; // true = handled (stop the map from panning)
  move?(e: ToolPointer, ctx: ToolCtx): void;
  up?(e: ToolPointer, ctx: ToolCtx): Promise<void> | void;
  key?(e: KeyboardEvent, ctx: ToolCtx): boolean;
  preview?(g: CanvasRenderingContext2D, v: View, ctx: ToolCtx): void;
}

export interface ToolPointer { pt: Pt; px: Point; pane: PaneId; pressure: number; alt: boolean; shift: boolean; ctrl: boolean; snap?: SnapHit }

export interface ToolCtx {
  vault: Vault; pane: PaneState; editDate: number;
  session: EditSession;                         // active layer, feature, selection, options, topology
  snap(pt: Pt, px: Point, pane: PaneId): SnapHit | null;
  run(label: string, ms: Mutation[]): Promise<boolean>;
  status(text: string, kind?: "error"): void;
}
```

- Each tool lives in its own file (`editor/tools/brush.ts`, `pen.ts`, `knife.ts`…). The art tools move into the same structure without changing behaviour.
- **EditSession** holds edit-mode state: active layer and feature, selection, brush options, the edit date, the per-feature version choice ([§8.2](#82-editing-over-time)) and the cached topology for the active layer. It replaces the dozen `useState` and ref pairs in MapEditor today.
- Pointer events are captured per pane, as today. The dispatcher adds the pane id and the snap hit before calling the tool.

### 9.2 Multiple panes

App.tsx holds one `mapHandle`, one `tool` and one `where`. That becomes:

```ts
interface PaneState { id: PaneId; target: MapTarget; date: "main" | number; linked: boolean; locked: boolean; view?: { center: Pt; zoom: number }; playerPreview?: boolean }
interface PanesState { layout: "single" | "side" | "stacked" | "grid" | "overlay" | "inset"; panes: PaneState[]; focused: PaneId }
```

- Each pane renders its own `MapView` and an editor overlay. The tool and EditSession are shared, and the vault and undo stack are global already.
- Link sync goes through `spaceTransform`. Panes that aren't the source of a move apply it without echoing it back.
- **Performance budget**: each extra pane is a full Leaflet map. With four panes the target is 50+ fps while panning one linked pane on the sample world. Panes that aren't focused can drop history animation and draw art from the cached bitmap. Phase 0's measurements (57–60 fps with 5,000 markers in one map) leave room for this, but it must be measured.

### 9.3 Core additions (`packages/core`)

Everything geometric goes in core, where it can be tested without a browser:

| Module | Contents |
|---|---|
| `edit/paint.ts` | `paintFeature(layer, featureId, strokeArea, mode, mask)` → new shapes for every affected feature. It applies exclusive rules with `union` / `difference` / `intersection`. |
| `edit/topology.ts` | Builds the planar graph per layer and date: shared vertices, shared edges, `moveSharedVertex`, `reshapeEdge`, `weld`. |
| `edit/ops.ts` | Merge, split by line, cut hole, add and remove part, convert, offset (buffer), smooth (Chaikin) and clip. |
| `edit/fill.ts` | Polygonizes boundary lines and finds the face at a point. |
| `edit/snap.ts` | R-tree over vertices and segments, with snap queries in space units and a tolerance in pixels. |
| `edit/validate.ts` | The checks in [§8.8](#88-live-validation). |
| `spaces.ts` | `spaceTransform(from, to)` and `setExtentFromPoints(...)`. |
| `trace.ts` | Marching squares and simplification for the magic wand. It works on an `ImageData`-like grid, so it runs in a worker. |

`polygon-clipping` (already a dependency) covers the boolean operations. There is no Web Worker in the app yet: 8b adds a **geometry worker** that runs Fill, full-space validation and magic-wand tracing off the main thread, with core's pure functions loaded inside it. Buffers for **Offset** and **Convert line → area** can use the existing stroke-to-area code (`strokeArea`) for lines, and a union of `strokeArea` along each ring for areas. Polygonizing for Fill is new code. It should be bounded to the view and benchmarked early because it is the riskiest piece ([§13](#13-risks)).

### 9.4 What gets written

| Action | Files changed |
|---|---|
| Paint, fill, lasso, erase, reshape, vertex edits | The shape file of each affected feature at the edit date (`setText`). New shape files and `shape` links for features that had none. |
| New version | A new shape file plus `shape@date` (the existing `newVersionMutations`). |
| Apply to other versions | Several shape files, one undo step. |
| Merge, split, subdivide | Shape files, new notes (from templates), `part-of` properties. |
| Set extent | `config.yaml` (`spaces.<id>.extent`), using the round-trip-safe YAML writer. |
| Sketches | `<map>.sketch.geojson` and the map note's `sketches` link. |
| Layer rules | Type schemas (`map.edit`), only when the user changes them in the schema editor. |

Pane layout, active layer, brush options and snap toggles are UI state in the app's data folder (D18), not in the vault.

---

## 10. How the design answers the pain points

| Pain point | Answered by |
|---|---|
| P1 Point-by-point drawing | Brush, Fill, Lasso, Line brush ([§6](#6-paint-mode)); smooth curves in Pen ([§5.3](#53-tools)) |
| P2 Note first, map second | Edit mode, Features panel, + New and paint-to-create ([§5](#5-edit-mode), [§8.4](#84-quick-creation-of-features)) |
| P3 Independent borders | Exclusive layers ([§6.2](#62-exclusive-and-overlapping-layers)), shared borders, Weld ([§8.1](#81-shared-borders-and-topology)), validation ([§8.8](#88-live-validation)) |
| P4 No structural tools | Merge, split, cut hole, parts, convert, offset ([§5.4](#54-structural-operations)) |
| P5 No snapping | Snapping service ([§7](#7-snapping)) |
| P6 One map at a time | Multi-map mode ([§4](#4-multi-map-mode)) |
| P7 Silent time behaviour | Edit date, version strip, inline version choice, onion skin ([§8.2](#82-editing-over-time)) |
| P8 Art and features confused | One rail with feature tools first, the "decoration only" label, Paint as feature instead ([§5.3](#53-tools)) |
| P9 Monolithic editor | Tool framework and EditSession ([§9.1](#91-a-tool-framework)) |

---

## 11. Phasing

Each slice ends with a *done when* checked in the sample world, in the style of DESIGN.md §15. Multi-map mode depends on the pane refactor, and paint mode depends on the tool framework, so the framework comes first.

```mermaid
gantt
    dateFormat YYYY-MM-DD
    axisFormat %b %y
    section Phase 8
    8a Edit mode and tool framework     :p8a, 2027-05-03, 3w
    8b Paint mode and snapping          :p8b, after p8a, 4w
    8c Topology, structure and time     :p8c, after p8b, 4w
    8d Multi-map mode                   :p8d, after p8c, 4w
    8e Tracing, sketches and extras     :p8e, after p8d, 3w
```

**8a. Edit mode and tool framework.** EditSession; the tool dispatcher; existing tools ported (pen = today's draw, direct select = today's edit-shape, measure, inspect, all art tools) with no change in behaviour; Edit toggle; tool rail and options bar; Features panel with + New, shapeless features and the Selection card; Select tool with move, rotate and scale; edit date and the version strip (read-only).
*Status: built* (2026-12-20, see [PHASE8A.md](PHASE8A.md)).
*Done when:* every existing map test still passes. A user can create *The Old Tower* grounds as a new zone from the Features panel and draw it with the pen without opening the note panel. Clicking Aldor on the map lets them drag its vertices directly.

**8b. Paint mode and snapping.** Brush (add and subtract), eraser, lasso, fill; masks; `map.edit` schema rules with starter defaults; exclusive modes; live stroke preview; the line brush with endpoint snapping; the snapping service and R-tree; the Cells brush on gridded maps.
*Status: built* (2026-12-20, see [PHASE8B.md](PHASE8B.md)). The geometry worker was deferred: on the sample world, fill runs in about 3 ms on the main thread.
*Done when:* painting Aldor over part of The Marches with *Take from neighbours* changes both shape files in one undo step, with no overlap and no gap. Filling the Thessan Isles with *Land only* takes one click per island. A river drawn with the line brush ends exactly on the coastline.

**8c. Topology, structure and time.** Shared vertices and edges, Reshape, Weld; merge, split (knife), cut hole, parts, convert, offset, smooth, clip; inline version choice, onion skin, apply to other versions, border-change events; Subdivide and clip to parent; live validation with fixes; region property sync prompts.

*Status: built* (2026-12-20, see [PHASE8C.md](PHASE8C.md)). Derived parent shapes (`shape: children`) and the midline overlap fix were deferred.
*Done when:* moving a vertex on the Aldor / The Marches border moves it in both notes. The 1039 Port Salen cession can be made by choosing *New version from 1039-08-20* inline and painting Port Salen into The Marches. *Apply to other versions* fixes a coastal stretch in both Aldor versions at once. Checks reports no overlaps on the sample world.

**8d. Multi-map mode.** Pane state and layouts (side, stacked, grid, overlay with swipe, inset); `spaceTransform`; linked pan and zoom; pointer and selection ghosts; editing in any pane and pane locks; cross-pane snapping; Set extent by two points; footprint dragging; cross-pane image calibration; the mismatch report; Compare dates with the difference overlay.
*Done when:* *Varn City* and *Erathis* side by side pan together, with the pointer ghost landing on the same spot. Setting Varn's extent by two points updates `config.yaml` in one undo step. Compare dates shows the 1039 cession hatched with its area. Four panes pan at 50+ fps.
*Status: built* (2026-12-20, see [PHASE8D.md](PHASE8D.md)). Checks and the Layers panel still follow the main pane, and unfocused panes don't pause their animations.

**8e. Tracing, sketches and extras.** Magic wand on reference images; Fill from art; sketches and Assign; Derive from children (`shape: children`); live environment feedback toasts; edit history panel; numeric entry; rapid placement; Duplicate.
*Done when:* one click per region traces Aldor and The Marches from a calibrated colour-coded reference image to within 5 km of the hand-made borders. A sketch drawn without a note can be assigned to a new biome. Shrinking Emberwood shows the Emberleaf range change in the toast.
*Status: built* (2026-12-20, see [PHASE8E.md](PHASE8E.md)). The wand runs on the main thread (about 30–50 ms a trace), and F2 renames only notes with no links to them.

---

## 12. Decisions and alternatives

| # | Decision | Chosen | Alternatives considered | Reason |
|---|---|---|---|---|
| D-E1 | What paint mode produces | Vector polygons in the existing shape files | A raster "feature canvas" vectorised on save; a separate paint layer | Keeps D13 (vector-first) and "the vault is the database". Brushes already produce polygons for art, so the user sees the same result as stored. |
| D-E2 | Shared borders | Topology computed at edit time from plain GeoJSON | Store TopoJSON; store shared edges as their own files; one FeatureCollection per layer | Shape files stay independent, plain and editable in Obsidian or by script, and one note still owns one file. The cost is rebuilding a graph when a layer is opened, which is cheap at the sample sizes and bounded by the view for large worlds. |
| D-E3 | Exclusive layers | Opt-in per type through `map.edit.exclusive`, on by default only in starter region and biome schemas | Always exclusive; never exclusive, with validation only | Some layers must tile and some must overlap. Validation alone leaves the gaps for the user to clean up. |
| D-E4 | Default brush mode in exclusive layers | *Take from neighbours* | *Fill empty only* | Moving a border by painting over it is the most common edit. *Fill empty only* is one click away for careful work. |
| D-E5 | Where art tools live | Same rail and options bar, in an Art group under the feature tools | Keep the separate Map art panel | One framework (E6), and the labelling at the point of use fixes the confusion (P8). |
| D-E6 | Multi-map edits | Every pane edits, sharing one tool and selection; panes can be locked | Only the focused pane edits; other panes are read-only | Lining things up often means drawing in one map while looking at another. Locks cover the read-only case. |
| D-E7 | Pane linking across spaces | Affine transform from `extent` and `bounds`, axis-aligned only | Free rotation and skew; manual control points per pane pair | Matches how spaces and image calibration work today. Rotation would need a change to the space model. |
| D-E8 | Sketches | A per-map `*.sketch.geojson` sidecar | Shapes in the map note body; shapes in the art file; unsaved in-memory drafts | Plain GeoJSON, synced, and never mistaken for art or facts. In-memory drafts would be lost on restart. |
| D-E9 | Region `shape: children` | Opt-in derived shape | Always derive parents; never derive | Some worlds draw nations first and provinces later, others the reverse. Opt-in supports both. |
| D-E10 | Topology tolerance | Screen-based when snapping, absolute per space for welding (configurable) | One absolute tolerance for everything | Snapping must feel the same at every zoom. Welding must give the same result whatever zoom it is run at. |

---

## 13. Risks

| Risk | Impact | Mitigation |
|---|---|---|
| Boolean operations on large, detailed shapes are slow or unstable (precision slivers) | Laggy strokes; tiny gaps after painting | Bound the work to the stroke area during the stroke. Simplify on commit. Snap results to a per-space precision grid before writing. Fuzz-test `paintFeature` with property-based tests (no overlap and no gap after any stroke in an exclusive layer). |
| Polygonizing for Fill is costly and fiddly | Fill is slow or leaks | Bound to the view plus a margin. Run in the new geometry worker. Show the face outline before committing. Prototype it first in 8b. |
| Several Leaflet maps at once strain the renderer | Low fps in grid layout | Unfocused panes draw cached art bitmaps and skip animation. Measure in 8d with a fps target. |
| Exclusive painting silently changes notes the user didn't look at | Surprise edits to neighbours | The step label names every changed feature. The preview hatches taken area. The edit history lists every step. |
| Topology rebuilt from independent files can disagree after outside edits | Shared vertices "unshare" | Rebuild when the layer's files change (the vault already watches them). Weld repairs near-misses. Validation reports slivers. |
| Larger UI surface makes the app feel heavy | Users can't find simple things | Browse stays the default. Edit mode is one toggle. The tool rail shows six feature tools before the art group. Hints in the status bar explain every tool. |

---

## 14. Testing

| Area | Approach |
|---|---|
| Paint and exclusive rules | Property-based tests (fast-check): random strokes into random tilings of a layer keep **no overlap and no gap** (within tolerance), and keep the total area equal to the union before plus the stroke within the mask. |
| Structural operations | Tables of input shapes → expected output for merge, split, cut, convert, offset and clip, including MultiPolygons with holes. |
| Topology | Moving a shared vertex changes both files. Reshape across a shared edge. Weld on near-miss fixtures. Rebuild after an outside edit. |
| Time | Edits at an edit date write only the version in force. Inline *new version* matches `newVersionMutations`. *Apply to other versions* writes exactly the versions that share the edge. Undo restores every file byte for byte. |
| Snapping | Snap hits at several zooms with pixel tolerances. R-tree query time on the 300-zone fixture. |
| Fill | Faces from boundaries on fixtures: closed, leaking to the map edge, islands with lakes. |
| Space transforms | `spaceTransform` round trips (world → varn → world) on the sample config. Chained transforms (mill-map → world). Set extent by two points. |
| Files | Shape files stay in the stable one-ring-per-line layout, and untouched rings keep their text. `config.yaml` keeps comments when `extent` is written. |
| End to end (browser) | The *done when* items of each slice. Undo and redo of every operation. Four-pane fps measurement. Player preview of a pane shows no GM features. |

---

## 15. Open questions

| # | Question | Options |
|---|---|---|
| 1 | Should exclusive regions be exclusive among all regions, or only among siblings (`part-of`)? | Siblings is the proposed default ([§6.4](#64-layer-rules-in-schemas)); a world-level setting could make it global. |
| 2 | Should the magic wand also work on map art rasters (for imported Wonderdraft or Inkarnate backgrounds), not only reference images? | **Answered in 8e:** yes. The wand traces the art's reference images and the map's own background image. |
| 3 | Is `changes: [[…]]` the right relation name for border-change events, or should it reuse an existing history relation? | **Answered in 8c:** reuse the treaty type's `affects` field (relation *changes*). |
| 4 | Should pane layouts be saveable as named workspaces ("Varn alignment") in `config.yaml`, so they sync between devices? | Local only (proposed), or named workspaces in config. |
| 5 | Do we need rotation between spaces (a city map drawn north-up in a world drawn at an angle)? | Not in this phase (D-E7); revisit if users ask. |

---

## Appendix A: The 1039 cession, end to end

The border change from PHASE4.md's *done when*, redone with the new editor. It starts from a world where Aldor and The Marches have one undated shape each, before the 1039 versions that the sample script now writes.

1. The user opens *Erathis* and presses `E`. In the Features panel, *Regions (exclusive)* is the active layer.
2. They set the time cursor to 1039-08-20 (the *Treaty of Thessa* bookmark). The edit date follows.
3. They click Port Salen's enclave on the map. The Selection card shows **Aldor**, with the version strip `0562 ─ present`.
4. They press `B` and choose *The Marches* as the active feature with `Tab`. On the first stroke the options bar asks: *Change the version since 0562* or *Start a new version from 1039-08-20*. They choose the new version and link it to the *Treaty of Thessa* event when offered.
5. They paint over the enclave. The preview hatches the area being taken from Aldor. The mask is *Land only*, so the paint stops at the coast. When they let go, one undo step, "Paint The Marches (takes 1,840 km² from Aldor)", creates `aldor.1039-08-20.geojson` and `the-marches.1039-08-20.geojson` and sets both `shape@1039-08-20` keys.
6. The status bar offers: "Port Salen is now inside The Marches: set its region from 1039-08-20? [Set]". They choose Set, which adds `region@1039-08-20`.
7. They switch the panes to *Compare dates* (1030 | 1040). The difference overlay shows the enclave hatched in The Marches' colour with its area.
8. Checks shows no overlaps or gaps.

Today this takes tracing two borders by hand, two *New version* clicks in two note panels, and a manual `region` edit.

## Appendix B: Shortcut sheet

```text
E  edit mode            V  select            A  direct select (vertices)
P  pen                  B  brush             G  fill
L  lasso                X  eraser            K  knife (split)
R  reshape              N  line brush        T  place markers
M  measure              I  inspect (hold: hover card)
[ ]       brush size              Shift+[ ]  detail / hardness
Alt       subtract (brush, lasso) Ctrl       no snapping for this action
Shift     straight segment / constrain       Tab  next feature under the pointer
Shift+N   paint a new feature     Ctrl+D     duplicate feature
Enter     open the selected note  F2         rename
Space     hold to pan             Esc        cancel / clear selection
```
