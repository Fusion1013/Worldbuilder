# Phase 4 report: Shapes and in-app map editing

Date: 2026-12-15. Scope (from [DESIGN.md §15](DESIGN.md#15-roadmap)):
- Drawing and editing shapes.
- Dated shape versions, for border changes.
- `within` filters and region checks.
- Measuring, a scale bar, grids and labels.
- Reference and background images, with calibration.
- Vector art tools (land and water, terrain, rivers, symbols, roads) and rasterizing the art.

*Done when* (set for this phase, since the roadmap gave none):
- You can draw Aldor's border and change it in 1039, when Port Salen is ceded.
- `within [[Aldor]]` gives the right places at each date.
- You can trace a coastline over a calibrated reference image.

**This works** in the web build with the sample world (see "Checked" below).

## What was built

| Part | Where | What it does |
|---|---|---|
| Geometry | `packages/core/src/geometry.ts` | Reads and writes GeoJSON shape files (Feature, FeatureCollection or a bare geometry), writing one ring per line. Length, area, bounding box, point in area, distance to a line, and a label point (the point furthest inside an area). Simplifying lines, brush strokes as areas, roughening coastlines. Union, difference and intersection of areas (`polygon-clipping`, MIT). Nice scale-bar lengths, length and area formatting, and grid cells with labels like "0412" that match the drawn grid. |
| Shapes on notes | `vault.ts`, `schema.ts` | `shape: "[[aldor.geojson]]"` links a note to its sidecar file. `shape@1039-08-20` gives a version from that date, following the same rules as other dated values: the plain value is the present, versions switch with no morphing, and a property is unknown before its first dated value. Sidecar files are text files the vault tracks, so edits to them are undoable and outside edits show up. Exposes `shapeAt`, `shapesIn`, `within`, `regionsContaining`, and `regionChecks`, which finds places whose `region` value disagrees with the drawn borders, or places with no region that lie inside one. New starter types: `river` and `route`. |
| `within` | `query.ts` | `within [[Aldor]]` matches notes inside the region's shape at the cursor's date. Events count by their `at` place, and places on child maps count by their position on the parent map. |
| Map art | `packages/core/src/art.ts` | One `*.art.json` file per map, linked by `art:` on the map note (`art@date` works too). It holds images (background or reference) and layers: land, terrain, rivers, roads, symbols and labels. Land is a single merged area; terrain painted over other terrain replaces it. Painting, erasing, scattering symbols, hit testing, and image calibration by a known distance or by two matched points. The file is written stably, one item per line. |
| Map editor | `apps/desktop/src/MapEditor.tsx`, `artdraw.ts` | **Shapes:** drawn on every map of their space, coloured by type and time-aware, with area labels when the area is big enough on screen. **Shape editing:** drag a point; drag a midpoint to add one; Alt+click deletes one. **Tools:** draw an area or line (click; double-click or Enter finishes), Measure (M), a scale bar, and pointer coordinates with the grid cell. **Art panel:** brushes with size and roughness, rivers that widen toward the mouth, road styles, symbols (click to place one, drag to scatter), labels, select/move/delete, an image tool (add, move, scale, opacity, role, calibrate), layers (show, lock, opacity, order) and colours. Hold Space to pan. Art is drawn on its own canvas; when zoomed out it uses a cached bitmap. |
| Note panel | `NotePanel.tsx` | A Shape section shows the shape's area or length, its file, and the regions it lies inside. Buttons: Draw area / Draw line, Edit shape, **New version from <date>**, Remove. Links to sidecar files show as files, not as missing notes. |
| Region checks | `RegionChecks.tsx` | A **Checks** button on the map shows how many issues there are at the cursor. The dialog offers "Set to <region>", "Remove" and "Fix all". |
| Shared helpers | `shapeedit.ts` | Builds the edits as single undo steps: saving a shape, adding a new version, saving art, and turning a drawn river or road into a note. |

## Format notes

- **Shape files:**
  - Shape files are GeoJSON in the space's own coordinates (x right, y down), not longitude and latitude.
  - `properties.format` is 1, and `properties.space` says which space the shape is in. If it's missing, the note's space is used.
- **First version of a border:** "New version" on a note with no dated versions yet first copies the current shape to `shape@<start>`, where <start> is the note's start or the start of history. That way earlier dates keep the old border.
- **Image roles:** reference images show only while map art is being edited. Background images always show.
- **Sizes:** brush, symbol and label sizes are set in screen pixels at the current zoom and stored in map units, so they scale with the map.

## Sample world

`node scripts/make-sample-vault.mjs --force` now also writes:
- **Region borders** traced from the generated terrain. Aldor and The Marches each have a 562 version and a 1039-08-20 version: until the Treaty of Thessa, Port Salen is an Aldor enclave. Port Salen's `region` switches on the same date.
- **The Grey** (a `river`) and **The Salt Road** (a `route`) as notes with line shapes.
- **Erathis - Atlas**, a map drawn entirely with map art: smoothed coastline, forest, hills, swamp, 235 symbols, a river, a trail, a sea lane and sea labels.

Three places (Mount Ember, The Old Tower, Smugglers' Cove) are left without a region, so the Checks dialog has something to show.

## Checked

- **Core:** 55 tests pass (7 new). Both packages typecheck. `vite build` succeeds; it warns about a chunk over 500 kB, as before. `cargo test`: 7 pass.
- **Browser, done-when:**
  - With the cursor in 1030, the map shows the Port Salen enclave, and `within [[Aldor]]` includes Port Salen (8 places shown). At the present it doesn't (7).
  - A script over the sample vault gives the same lists, including events placed at those places.
- **Browser, shape editing:**
  - Dragging a border point saves one step ("Move a point of Aldor"). Undo restores the file byte for byte.
  - "New version from 15 Rainmoon 1040" creates `aldor.1040-04-15.geojson`, adds `shape@1040-04-15` and moves the plain `shape` to it. Undo removes the file and restores the note.
  - Drawing an area for The Old Tower creates `the-old-tower.geojson` and the `shape` link in one step.
- **Browser, calibration and tracing:**
  - `erathis.png` added as a reference image and calibrated by matching Varn and Thessa. The result is within about 3 km of the true bounds (4000 × 3000 km).
  - Painting land, drawing a river, placing a symbol, selecting it, deleting it and undoing the delete all work.
  - Turning the drawn river into a note creates the note and its shape file and removes the river from the art; undo reverses all of it.
- **Browser, other tools:**
  - Measure: Varn → Brannock → Greyford reads 1,044 km, which matches the coordinates.
  - Checks: lists the 3 places with no region. Fix all clears them, and undo brings them back.

**Bugs found while checking, all fixed:**
- The map's pointer handlers kept the vault from the first render, so a second map-art save from the map failed with "changed elsewhere".
- Region checks flagged history events.
- The measure line was the same gold as the link lines.
- Map art disappeared during zooms; it now uses Leaflet's zoom animation.
- The map hint covered the scale bar.
- The sample coastlines were stair-stepped; they are now smoothed.

## Not done / left for later

- **Native app:** not run. Sidecar files go through the same file service as notes, which lists every file type.
- **Grid labels:** the grid cell shows in the pointer readout, but cell labels aren't drawn on the map.
- **Images:** there's no rotation or skew; calibration is scale and shift only.
- **Rivers:** they don't snap to coasts or to each other, and there's no curve smoothing beyond simplification.
- **Exports:** exporting the art raster to PNG comes with the exports in Phase 5. The cached bitmap is only used for drawing.
- **Shape tools:** multi-ring editing tools (holes, adding a second island to a region) aren't built; points of every ring can still be moved.
