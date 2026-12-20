# Phase 8e report: Tracing, sketches and extras

Date: 2026-12-20. Scope (from [MAP-EDITOR.md §11](MAP-EDITOR.md#11-phasing)):
- The magic wand on reference images, and Fill from art.
- Sketches and Assign.
- Derive from children (`shape: children`).
- Live environment feedback toasts.
- The edit history panel.
- Numeric entry, rapid placement and Duplicate.

*Done when:*
- One click per region traces Aldor and The Marches, from a calibrated colour-coded reference image, to within 5 km of the hand-made borders.
- A sketch drawn without a note can be assigned to a new biome.
- Shrinking Emberwood shows the Emberleaf range change in the toast.

**All three pass** in the web build with the sample world (see "Checked" below). The native window was not run.

## What was built

### Core (`packages/core`)

| Module | Contents |
|---|---|
| `edit/trace.ts` | **The magic wand.** `wandMask` selects pixels by colour distance from the clicked pixel, under a tolerance. In *contiguous* mode it uses a 4-connected scanline flood fill; otherwise it takes every pixel of that colour. Transparent pixels are never selected. `growIntoLines` grows the mask into dark ink lines (max channel < 110) for a step, so a border line drawn between two regions is shared out rather than left as a gap. `traceMask` walks the boundary edges of the mask into rings. It turns right at saddles, so diagonal pixels stay separate parts, and keeps a vertex only where the direction changes. Holes are attached to the smallest outer ring that contains them. The rings are mapped from pixels to space through the image's bounds, simplified (Douglas–Peucker, ¾ pixel by default) and unioned. `magicWand` does all of this in one call and also returns the pixel count and whether the selection ran off the picture's edge. **Fill from art:** `artAreaAt` finds the topmost visible land or terrain area in the map's art under a point. There are also `outlineDistance` (a Hausdorff distance on vertices, used by the tests) and `clipToBounds`. |
| `edit/sketch.ts` | **Sketches.** A map's sketches live in a sidecar, `<map>.sketch.geojson`, linked from the map note's `sketches:` key. It is a FeatureCollection, with each feature carrying `id`, `label` and an optional `type`. Includes parsing, writing, and the next id and label ("Sketch 3"). The sidecar is GM-only: `secretKeys` always includes `sketches`, and `playerFiles` leaves `.sketch.geojson` files out. |
| `edit/knockon.ts` | **Environment knock-on.** `envSnapshot` measures, at a date, the area of every distribution range and the environment attributes (biome, climate, …) at every place, but only around the edited ground. `knockOn(before, after)` compares two snapshots and gives the feature area changes, the range changes (sorted by relative change, ignoring changes under 0.1 %) and the places whose attributes changed. `affectsEnvironment` decides whether an edit can matter at all: it touches a zone, or a note with keys that the environment provides. |
| `vault.ts` | **Derived shapes:** `shape: children` (or a dated `shape@…: children`) makes a note's shape the union of the area shapes of its parts, the notes that are `part-of` it at that date. It is cached by a signature of the parts' files, is safe from cycles, and is returned with `derived: {from}` and no file path. `partsOf(path)` is indexed by version. Also new: `sketchesFor(mapPath)`, and `history()`, which returns the undo and redo stacks with each step's label and files. |

### Editor (`apps/desktop`)

| Part | Where | What it does |
|---|---|---|
| Magic wand (W) | `editor/wand.ts`, `PaintOptions.tsx` | Works on the topmost image under the pointer: the art's reference images, or the map's own background image (open question 2: yes). The image's pixels are read once through a canvas and cached. After 120 ms of hovering, a preview outlines what a click would select. A click paints the region into the active feature in the paint mode you chose (Alt subtracts), as one step, "Trace". Options: tolerance (also `[` and `]`), *Contiguous* (off by default, so a nation's islands come along), *Into border lines*, and the name of the image being traced. A warning appears if the colour runs off the edge of the picture. Reference images are shown while the wand is on, even with art hidden. |
| Fill from art | `fillFromArt` in `editor/wand.ts` | With the Fill tool, Alt+click takes the art area under the pointer, such as a forest drawn in paint mode, and paints it into the active feature: "Fill from art (forest)". |
| Sketches | `editor/sketches.ts`, `FeaturesPanel.tsx`, `MapEditor.tsx` | A *Sketches* layer at the end of the Features panel, marked GM. Its ✎ makes sketching the active "feature". The brush, lasso, wand and line brush then each make a new sketch ("Sketch 1", …) instead of painting a note. On first use this creates the sidecar and links it from the map note, in the same step. Sketches are drawn dashed grey with their labels, but never in the player view or the inspect pane. A selected sketch, drawn in gold, can be renamed, deleted, or **assigned**. Assigning to *a new note* (type and name) creates the note and its shape file. Assigning to an existing note adds the sketch to its shape at the edit date: union for areas, extra lines for lines. Either way it is one undo step, and the sketch is removed. |
| Derived shapes | `FeaturesPanel.tsx`, `write.ts`, `pick.ts`, `layers.ts` | A region whose parts have shapes offers *Derive from parts*, which sets `shape: children`, or `shape@<edit date>: children` if the region's shape is dated. A derived shape is labelled "from N parts" in the list. The selection card names the parts, and the paint, point and shape buttons are hidden. It can't be picked for point editing, is never taken from by exclusive painting, and every write to it is refused with a message telling you to edit a part instead. |
| Environment toast | `write.ts`, `StructOptions.tsx` | Every saved shape edit that touches the environment is measured before and after (only if the world has distributions). The toast sums it up, for example "🌿 Emberwood −175,446 km²: Emberleaf range −58 %, Jungle fever range −53 %, 3 places moved from tropical-jungle to forest". Clicking it lists each range's area before and after and each place's changed attributes, plus the time the measurement took. |
| History panel | `HistoryMenu.tsx`, `App.tsx` | *History ▾* next to Redo. It lists the session's steps, newest first, each with its file count. The current step is marked, and redoable steps are shown above in grey. Clicking a step undoes or redoes until that is the current step. *⟲ The start of the session* undoes everything. |
| Numeric entry | `editor/tools.ts` | With the pen or measure, typing a number sets the length of the next segment, toward the pointer. A blue preview shows where it will go, and the hint repeats the length and units. Enter adds the point, Backspace edits the number, Esc clears it. |
| Rapid placement (T) | `editor/extras.ts`, `MapEditor.tsx` | *Place markers* on the rail. Choose a marker type (any type that extends `place` but isn't a shape type), and optionally a base name. Each click makes a note, "Village 1", "Village 2", …, in the folder where that type usually lives, snapped to markers, lines and coasts. Each note is one step. |
| Rename (F2) | `editor/extras.ts`, `MapEditor.tsx` | F2 opens an inline box for the selected note. A note with no links to it is moved to the new name, and its `# heading` follows. A note that has links is refused, with advice to rename it in Obsidian, which updates links. |
| Duplicate (Ctrl+D) | `duplicateFeature` | A new note of the same type and folder ("Ashen Steppe 2"), keeping `part-of`, `biome` and `climate`, with a copy of the shape offset by about 3 % of its size. Point editing then opens on the copy. It doesn't take ground from its neighbours until you paint it. |

### Sample world

- `Assets/erathis-political.png` (2000 × 1500 pixels, 25 KB): a colour-coded political map of the present, made by `scripts/make-political-map.ts`. Each region has a flat colour, with beige land, blue sea and dark border lines. It is a reference image in `erathis-atlas.art.json`, calibrated to the whole world (0, 0 to 4000, 3000 km) at opacity 0.6.

## Checked

- **Core:** 119 tests pass (7 new in `phase8e.test.ts`, with a small rasteriser in `test/raster.ts`), and both packages typecheck.
  - **`traceMask`:** squares, holes, diagonal pixels, several parts.
  - **`wandMask`:** contiguous and global selection, tolerance, transparency.
  - **The wand on the political map**, rasterised in the test:
    - Aldor and The Marches each come out within 5 km with one click, and within 1 % in area.
    - Contiguous mode gives Aldor's mainland alone.
    - The sea is flagged as running off the edge.
  - **Fill from art:** finds the Atlas forest.
  - **Sketches:** a round trip through the sidecar.
  - **Derived shapes:**
    - A realm made of North and South (200 square units) shrinks to 100 after South's `part-of@1030` change, then grows to 150 when North grows.
    - Sketches are left out of the player files.
    - `history()` is correct after two steps and one undo.
  - **Knock-on:** cutting Emberwood to its western half at 1010 shrinks the Emberleaf range. The isle macaque's range does not change, because its forest clause covers the ground that Emberwood lost.
- **Browser, done-when** (viewport 1440 × 900, the Atlas map):
  1. With sketching on and the wand, one click inside each of Aldor and The Marches made Sketch 1 and Sketch 2. Measured from the written sidecar against the real borders:

     | Region | Outline distance | Traced area | Real area | Parts |
     |---|---|---|---|---|
     | Aldor | **4.47 km** | 3,721,714 km² | 3,708,000 km² | 2, the island included |
     | The Marches | **4.47 km** | 1,363,920 km² | 1,356,128 km² | 1 |

     The image has 2 km per pixel. The remaining error is at sharp corners, where the ¾-pixel simplification cuts across.
  2. A brush stroke with sketching on made Sketch 3, 165,618 km². Selecting it and choosing *Assign to a new note…*, type *Biome* and name *Ashen Steppe*, made one step, "Assign Sketch 3 to a new biome, Ashen Steppe". It created `Places/Environment/Ashen Steppe.md` and its shape file, selected the new biome (inside Aldor, 165,618 km²) and removed the sketch.
  3. At an edit date of 1010, with Emberwood active, an Alt-lasso over its eastern half cut it from 302,727 km² to 127,281 km². The toast read "🌿 Emberwood −175,446 km²: **Emberleaf range −58 %**, Jungle fever range −53 %, 3 places moved from tropical-jungle to forest". Its details showed Emberleaf going from 301,372 km² to 125,926 km², and The Ember Fires, Coral Reach and Emberhollow each changing biome. Measured in 286 ms.
- **Browser, the rest:**
  - **Numeric entry:** with measure, typing 250 then Enter added a leg of exactly 250 km toward the pointer.
  - **Rapid placement:** two clicks made Village 1 and Village 2, each in one step.
  - **Rename:** F2 renamed Village 2 to Ashford.
  - **Duplicate:** Ctrl+D on Ashen Steppe made Ashen Steppe 2, with the same area, and opened point editing.
  - **History panel:** listed all nine steps, newest first, with file counts ("Assign Sketch 3 to a new biome, Ashen Steppe · 3 files").
  - **Fill from art:** Alt+click on the Atlas forest added exactly its 66,525 km² to Duskmere Fens, taken from The Greywood, which is exclusive. Undone.
  - The console has no errors from the final page load. The errors listed come from hot reloads during the session and from test scripts sending mouse events.
  - The sample world was restored with git afterwards, because a hot reload had cleared the undo stack.
  - **Not run in the browser:** Derive from parts (no sample region has its parts drawn as separate shapes, so it is covered by the core test), the wand on the map's own background image, and the line brush in sketching mode.

**Bugs found while checking, all fixed:**
- The history panel showed the redo steps in the wrong order.
- A sketch with no type was written with `"type": undefined`.
- The undo label for a new sketch read "Sketch Sketch 1". It now reads "Add Sketch 1".

## Left out or changed

- The wand runs on the main thread rather than in a worker. A trace of the 2000 × 1500 reference takes about 30–50 ms, and the hover preview waits for a 120 ms pause.
- The wand can't read an image the browser treats as cross-origin. It says so rather than failing silently. Vault images are same-origin in the app.
- The environment toast is measured only around the edited ground, and only when the world has distribution notes. A large edit on a big world could take longer than the 286 ms measured here.
- F2 renames only notes with no links to them. Notes with links are left to Obsidian.
- Duplicate copies `part-of`, `biome` and `climate`, but no other fields.
- The pen can't make sketches: it draws a feature's shape and ends in point editing. Use the lasso for a straight-edged sketch.
