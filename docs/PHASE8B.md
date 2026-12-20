# Phase 8b report: Paint mode and snapping

Date: 2026-12-20. Scope (from [MAP-EDITOR.md §11](MAP-EDITOR.md#11-phasing)):
- Brush (add and subtract), eraser, lasso and fill.
- Masks.
- `map.edit` schema rules with starter defaults.
- Exclusive modes.
- Live stroke preview.
- The line brush with endpoint snapping.
- The snapping service and R-tree.
- The Cells brush on gridded maps.

*Done when:*
- Painting Aldor over part of The Marches with *Take from neighbours* changes both shape files in one undo step, with no overlap and no gap.
- Filling the Thessan Isles with *Land only* takes one click per island.
- A river drawn with the line brush ends exactly on the coastline.

**All three pass** in the web build with the sample world (see "Checked" below). The native window was not run.

## What was built

### Core (`packages/core`)

| Module | Contents |
|---|---|
| `schema.ts` | `map.edit` with `layer`, `exclusive` (`true`, `false` or `siblings`), `clip-to` (`none`, `land`, `water` or `parent`) and `quick`. Bad values are reported in the schema's errors. It is inherited through `extends`. `SchemaSet.editRule(type)` fills in the defaults: a type without `map.edit` is an overlap layer named after the type, which is how every existing world behaves. `writeSchemaText` writes the section and keeps comments. |
| Starter defaults | See the table below. They are also written into the sample world's type files. Existing worlds keep their own schemas until they opt in. |
| `edit/paint.ts` | `paintFeature` handles *take*, *fill empty only*, *overlap* and *subtract*, with a mask. Neighbours are cut by the same polygon the active feature gains, so a tiling stays a tiling. Also: `eraseFeatures`; `brushArea`, which is round or square, takes a per-point radius for pen pressure, and joins stamps along a fast stroke so it never leaves beads; `lassoArea`; `roundMulti`, which rounds every feature to one grid so shared points stay shared. |
| `edit/fill.ts` | `fillFace` finds the face around a click. Its bounds are the view, the mask (coastlines), other features of the layer, and optional barriers. It reports a face that leaks to the view's edge, and a click inside a neighbour (that face is taken with *Take from neighbours*). |
| `edit/snap.ts` | `SnapIndex`, a static R-tree (sort-tile-recursive, 16 per node) over vertices, segments and points. `snap` prefers a vertex or point to an edge, takes a tolerance in space units, and can skip targets or limit the sources. |
| `edit/lines.ts` | `smoothLine` (a moving average with fixed ends), `continueLine`, `replaceSection`, `cellRing`, and `cellsAlong` (whole square or hex cells along a stroke, with corners on a fine grid so neighbouring cells merge cleanly). |
| `geometry.ts` | Boolean operations are now robust. polygon-clipping fails on nearly coincident points, so on failure the inputs are snapped to a fine grid (1e-9, then 1e-7, then 1e-5 of the extent) and the operation runs again. The property tests found this. |

Starter `map.edit` defaults:

| Type | Layer | Rule | Default mask | Quick fields |
|---|---|---|---|---|
| region | political | exclusive among siblings | parent | ruler |
| biome | environment | exclusive | land | biome, climate |
| geology | geology | exclusive | land | geology |
| climate zone | climate | exclusive | none | climate |
| landmass, island | land and water | exclusive | none | none |
| water body | land and water | exclusive | none | water-kind |

### Editor (`apps/desktop`)

| Part | Where | What it does |
|---|---|---|
| Paint tools | `editor/painttools.ts` | **Brush** (`B`): round, square or Cells; a smooth or rough edge; Alt subtracts; `[` `]` change the size; pen pressure changes the size. **Eraser** (`X`): removes area from every unlocked, pickable feature under it. **Lasso** (`L`): a freehand loop whose points snap; Alt subtracts. **Fill** (`G`): hovering shows the face's outline; it refuses a face that leaks to the view's edge or lies outside the mask, says so, and takes from a neighbour when clicked inside one. **Line brush** (`N`): smooths the stroke and snaps both ends to coasts, rivers, roads and places. It continues a line when started near an end, redraws a section when started and ended on the line, and otherwise adds a branch. The step's label names the snap ("ends on The Western Ocean"). |
| Active feature | `App.tsx`, `editor/layers.ts` | The feature the tools paint into. Set it with ✎ in the Features panel, the *Active* menu in the options bar, Paint in the Selection card, or `Tab`, which cycles through the features under the pointer, smallest first. With nothing active, the selected feature is used. A new feature from the Features panel becomes active and starts the brush (or the line brush for rivers and routes). The pen is still `P`. |
| Layer rules | `editor/layers.ts` | Neighbours are the other features in the active feature's layer: all of them for `exclusive`, those with the same `part-of` for `siblings`, none for an overlap layer. Features in locked layers are never taken from. Every changed feature is written at the edit date (`shapeMutations`) in one undo step, labelled "Paint Aldor (takes 14,215 km² from The Marches)". Painting that would leave nothing of a feature is refused. |
| Masks | `editor/layers.ts` | Default (the type's `clip-to`), None, Land only (the union of landmass and island shapes), Water only (water bodies, or what isn't land), Inside parent region (`part-of`) and Inside selection. A missing mask is named in the options bar ("no parent region", "no landmass on this map yet"). Masks are cached by vault version, space, edit date, hidden layers and locks. |
| Live preview | `editor/painttools.ts` | It is recomputed at most every 50 ms while a stroke is drawn. The area added is drawn in the active feature's colour, and what it takes from each neighbour is drawn in red with a dashed outline. The active feature's outline is dashed in gold. |
| Snapping | `editor/layers.ts`, `editor/tools.ts` | One `snapPoint` for the pen, direct select (a dragged vertex), the lasso and the line brush. The default tolerance is 8 screen pixels. Ctrl turns snapping off for one action. Sources can be toggled in the options bar: layer and coasts are on by default; rivers and roads, places, other features and the grid can be added. The line brush and the pen (for lines) always add coasts, lines and places. The target is marked on the map, and the hint says "snapped to: The Marches (edge)". |
| Options bar | `editor/PaintOptions.tsx` | Active feature, the layer and its rule, size, shape, edge, mode (exclusive layers only), mask, detail (coarse, normal or fine stroke simplification), pressure and snapping. It now spans the map's width below the map buttons and wraps instead of hiding options. |
| Features panel | `editor/FeaturesPanel.tsx` | Grouped by **edit layer**, so landmasses, islands and water bodies share one group. Each group shows an *exclusive* or *excl. siblings* badge, and show, hide, lock and solo apply to every type in the layer. Each feature row has a ✎ (make active) and a gold bar on the active feature. Features with no shape offer **Paint** and **Pen**. Regions that have a marker but no border are now listed as having no shape (before 8b they were left out). The Selection card has **quick fields** (`map.edit.quick`: enum menus, link and text inputs, each change one undo step) and a **Paint** button. |
| Cells | `editor/painttools.ts` | On maps with a grid, the brush gains *Cells*: whole cells, merged. Cell labels (`0304`) are drawn while it is on and the cells are big enough to read, which is the label view that PHASE4.md left for later. |
| Schema editor | `SchemaEditor.tsx` | An **Editing** section with layer, overlap rule, *paint inside* and quick fields, showing inherited values as placeholders. |

## Not as designed (yet)

- **No geometry worker.** Fill works with boolean operations, not by polygonizing lines, and on the sample world everything is fast on the main thread. Timings: a 60-point brush area takes 14.6 ms, painting Aldor into The Marches with the land mask 1.4 ms, and a fill on the whole map 2.6 ms. The worker should come when a large world needs it, along with full-space validation (8c) and the magic wand (8e).
- **Fill barriers.** Rivers don't bound a fill yet; `fillFace` takes barriers, but the editor passes none. Art outlines aren't fill boundaries either.
- **The *Follow* edge**, which snaps a brush edge to nearby targets, is not built. *Smooth* and *Rough* are.
- **Snapping to an edge** copies the coordinate, but doesn't add the matching vertex to the neighbour. Shared vertices are topology (8c).
- **The active layer** comes from the active feature: there is no separate layer radio.
- **Lasso:** Alt subtracts, as with the brush; the polygonal lasso (click points) is the pen's job for now. The design's Alt/Alt+Shift split was dropped to match the shortcut sheet.
- **The eraser** doesn't cut lines.
- **Line width** for rivers, **Shift+N** (paint a new feature) and **Paint as feature instead** on art tools are not built.
- **The preview** recomputes the whole stroke every 50 ms. That's fine for normal strokes, but a very long stroke slows the preview down (the commit still runs once).
- **Quick fields** edit the plain key, not dated keys (`ruler@1039`).
- Brush options, snap toggles and the active feature are not remembered between sessions.

## Checked

- **Core:** 97 tests pass (14 new in `phase8b.test.ts`), and both packages typecheck.
  - **Rules:** `map.edit` parsing, inheritance, defaults and errors; it round-trips through the schema editor and comments survive.
  - **Paint:** take, empty only, overlap, subtract, masks and the eraser. A **property test** (fast-check, 60 runs) paints random strokes into a four-tile tiling with a mask, rounds to 0.001 and finds no overlap and no gap; it found the polygon-clipping failure that is now handled.
  - **Brushes:** round, square and pressure. Fast strokes stay connected.
  - **Fill:** islands to the coast, a neighbour's face, leaks, outside the mask, inside the active feature, a hole closed by a neighbour.
  - **Snapping:** a vertex beats an edge, tolerance, skip and sources. An index of 300 zones × 2,000 points (600,000 segments) answers in well under 2 ms per query.
  - **Lines:** smoothing, continuing, redrawing a section. **Cells:** square and hex.
- **Browser, done-when** (viewport 1440 × 900):
  1. With Aldor active, *Take from neighbours* and the brush across the border into The Marches, one step: "Paint Aldor (takes 14,215 km² from The Marches)". `aldor.0562.geojson` and `the-marches.0562.geojson` changed (the versions in force in 1037). Aldor grew by exactly what The Marches lost. Their union and the sum of their areas didn't change (5,064,127.8 and 5,068,400 km²), so no gap was made, and their overlap didn't change. Undo restored both files byte for byte.
  2. With the Thessan Isles' shape link removed, Thessan Isles active, *Land only* and Fill, three clicks gave 1,476,600 km² in three parts. The first click took the Isle of Thessa together with the part of the Isle of Merrow that touches it; the next two took Merrow's two islets. The result equals the union of the two islands' shapes to the square kilometre, both ways. Undo removed the new shape file and the link.
  3. A new river, *Test Brook*, made from the Features panel started the line brush. A stroke to the east coast saved "Draw the course of Test Brook (ends on The Western Ocean)". Its last point is a vertex of The Western Ocean and lies on The Western Continent's edge (distance 0).
- **Browser, the other tools:**
  - **Lasso:** "Lasso into The Greywood". The default mask is Land only, and the quick fields show biome and climate.
  - **Brush:** a rough brush stroke, then Alt subtracting.
  - **Eraser:** "Erase from Aldor, The Greywood, Thessan Isles".
  - **Cells:** on the Drowned Lantern floor plan (square grid of 5 ft), five whole cells, 125 ft², with cell labels drawn.
  - **Tab:** cycles The Kestrel Heights → Aldor under the pointer.
  - All of these were undone, the test notes were removed, and the sample world is as committed apart from the new `map.edit` lines. There are no console errors from this build.

**Bugs found while checking, all fixed:**
- polygon-clipping threw on nearly coincident points (the property test) and on hex cells that share edges up to float noise.
- `continueLine` dropped the old first point when prepending.
- Regions with a marker but no border were missing from the Features panel's "no shape" list, and the Selection card offered them no way to get a shape.
- The options bar covered half the map in a narrow window. It now spans the full width under the map buttons.
- The mask label claimed "Inside parent region" for top-level regions; it now says "Anywhere (no parent region)".

**Found in the sample world, not changed:** the 562 versions of Aldor and The Marches overlap by 4,272 km². They did before 8b, and painting leaves it as it is. Live validation in 8c should report it and offer a fix.
