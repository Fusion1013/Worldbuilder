# Phase 8c report: Topology, structure and time

Date: 2026-12-20. Scope (from [MAP-EDITOR.md §11](MAP-EDITOR.md#11-phasing)):
- Shared vertices and edges, Reshape, Weld.
- Merge, split (knife), cut hole, parts, convert, offset, smooth, clip.
- Inline version choice, onion skin, apply to other versions, border-change events.
- Subdivide and clip to parent.
- Live validation with fixes.
- Region property sync prompts.

*Done when:*
- Moving a vertex on the Aldor / The Marches border moves it in both notes.
- The 1039 Port Salen cession can be made by choosing *New version from 1039-08-20* inline and painting Port Salen into The Marches.
- *Apply to other versions* fixes a coastal stretch in both Aldor versions at once.
- Checks reports no overlaps on the sample world.

**All four pass** in the web build with the sample world (see "Checked" below). The native window was not run.

## What was built

### Core (`packages/core`)

| Module | Contents |
|---|---|
| `edit/topology.ts` | **Shared vertices and edges.** `verticesAt` finds every feature with a vertex at a point; `edgesBetween` finds the features whose edge runs between two points. `moveVertices`, `removeVertices` and `insertVertex` change all of them at once. Rings are flattened across polygons, the same way as the app's `ringsOf`. **Weld** snaps each feature's vertices to the features before it: to a vertex if one is close, otherwise to an edge, which gets the matching vertex, so the two then share it. **Reshape** (`reshapeArea`): a drawn line whose ends are on the outline (or that crosses it) replaces the shorter arc between them, for bumps, dents and recut borders. **Redistribute**: what a feature gains is taken from its neighbours, and each piece it loses goes to the neighbour with the longest shared outline with that piece. Every structural tool on an exclusive layer runs through it. |
| `edit/ops.ts` | **Split by line**: the line is extended past the shape and closed around a far circle into a half-plane, and the shape is cut with it. Only the parts the line crosses are cut; the others stay with the largest piece. **Voronoi split** for Subdivide: the parts tile the area exactly. **Offset** (grow or shrink by a distance, built on `brushArea`), **smooth** (Chaikin), **simplify**, **convert** (line → area with a width, line → closed area, area → outline), and **tiny bits** (parts and holes below an area). |
| `edit/validate.ts` | **Validation**: overlaps within a group (an exclusive layer, or siblings under one parent), skipping marked disputes; **slivers** (thin gaps between neighbours, found with a band intersection and kept only when mostly enclosed and on land); self-intersections; tiny parts and holes; over-dense outlines; shapes outside the map; rivers and roads that stop just short of a coast; settlements in the water; ports far from the coast or a river. Each issue has its text, where it is, and a ready fix when there is one. `only` limits a run to the features an edit changed. |

### Editor (`apps/desktop`)

| Part | Where | What it does |
|---|---|---|
| Shared vertices | `editor/tools.ts`, `editor/topo.ts` | Direct select (`A`) finds which vertices of the shape are shared with other unlocked features of the same edit layer and draws them as **squares**. Dragging one moves it in every feature that has it, and their changed edges are drawn dashed while dragging. Dragging an edge midpoint inserts the point into the shared edge of both features. Alt+click deletes a point from every feature that has it. Clicking a part of a multi-part feature selects that part, and Delete removes it. One undo step: "Move a point of Aldor and The Marches". |
| Inline version choice | `editor/write.ts`, `editor/StructOptions.tsx` | Every shape edit is written by `writeShapes`. If a changed feature has dated versions and the version in force didn't start on the edit date, the edit waits and the options bar asks: *Change them* (the versions in force) or *New version from DATE*. The answer is remembered for that feature until the edit date changes. A new version writes `shape@DATE` and a new file next to the old one, and the step's label says so: "Fill The Marches (takes 89,600 km² from Aldor) · new versions from 20 Goldmoon 1039 AE". |
| Border-change events | `editor/StructOptions.tsx` | After a new version, the options bar offers to link the change to an event on that date: pick one (every note of a type with an `affects` field is listed), or name a new one, which creates a treaty in `History/`. Linking adds the features to the event's `affects` list. That answers [MAP-EDITOR.md open question 3](MAP-EDITOR.md#14-open-questions): the treaty type already has `affects` with relation *changes*, so no new relation is needed. |
| Region property sync | `editor/write.ts` | When region borders change, places that moved from one region to another are found (from `regionChecks`) and the options bar offers to set their `region` (or `region@DATE` when a new version was made): "Port Salen is now inside The Marches: set its region@1039-08-20?" |
| Apply to other versions | `editor/topo.ts`, `editor/StructOptions.tsx` | *Also in other versions*, shown for features with more than one version file. A moved or deleted point is changed in every version of the feature that has that point; Reshape is applied to every version that has the replaced vertices. One step: "Move a point of Aldor (also in aldor.geojson)". |
| Onion skin | `editor/onion.ts` | With *Onion skin* on, the previous and next versions are drawn as ghosts under the one being edited, with what it gained since the previous version in green and what it lost in red. |
| Reshape | `editor/structtools.ts` | `R`, or *Reshape* in the Selection card. A stroke from the outline back to the outline replaces that stretch. On an exclusive layer, neighbours lose what the feature gains and get what it loses. On a line, it redraws the section. |
| Knife | `editor/structtools.ts` | `K`, or *Split*. Draw a line across the feature; the parts are coloured and numbered, and the options bar asks what each one becomes: kept, a **new note** (same type, folder and `part-of`, with the attributes the shape provides, such as `biome`), or added to another feature of the layer. Enter applies, Esc cancels. One step. |
| Subdivide | `editor/structtools.ts` | Click seeds inside a region; the Voronoi parts are previewed clipped to it, and *Create parts* makes "Aldor 1…N", each a note `part-of` the region, in one step. |
| Shape operations | `editor/structtools.ts`, `editor/FeaturesPanel.tsx` | *Weld* in the Selection card, and under *More…*: merge (with a feature picker; the other feature either loses its shape or becomes `part-of` this one), cut hole (Alt + lasso), offset, smooth, simplify, roughen, clip to land, clip to parent, and convert. Each shows a preview and its effect on neighbours ("takes 4,599 km² from Sea of Thessa, gives 7,114 km² to Sea of Thessa…") before Enter applies it. |
| Live validation | `editor/checks.ts`, `editor/write.ts` | After each edit, the features it changed are checked, and only the issues the edit **introduced** are shown in the options bar with a link to Checks. Results are cached per feature and per pair by a hash of the file's text. A full run on the sample world takes about 410 ms. |
| Checks | `RegionChecks.tsx`, `App.tsx` | A **Shapes** tab lists every issue at the cursor date with *Show* (closes Checks and flashes the spot on the map) and its fixes: give an overlap to one side or mark it as disputed, give a sliver to either side, clean up, remove tiny bits, clip to the map, simplify, and snap a line's end to the coast. Each fix is one undo step. The Checks count includes shape issues. |

## Not as designed (yet)

- **Merge** uses a picker for the second feature; there is no multi-select on the map.
- **Cut hole** is Alt + lasso into the active feature. It doesn't offer to give the hole to another feature.
- **Overlaps** can't be split along the midline; the fixes are give-to-one-side and dispute.
- **Derived shapes** (`shape: children`, the parent's border as the union of its parts) are not built.
- **The knife** extends the line into a half-plane; a line that doubles back on a very concave shape can cut more than intended. The preview shows that before it is applied.
- **Weld** keeps the first (selected) feature fixed and moves the others onto it.
- **Shared vertices** are only found within one edit layer: a region's border isn't tied to the coast of a landmass.
- **The version choice** is only asked for features that already have dated versions. An undated feature is changed in place; making its first version is still *New version from…* in the Selection card.
- **Quick fields** still edit the plain key, not dated keys.
- **Port checks** still report Coral Reach, Port Salen and Thessa as 160–520 km from the coast or a river. Either the markers or the rivers should move; that's a world-building choice and was left alone.
- **No geometry worker** yet; nothing in the sample world needs it.

## Checked

- **Core:** 107 tests pass (10 new in `phase8c.test.ts`), and both packages typecheck.
  - **Topology:** shared vertices and edges, moving and inserting into them, weld onto vertices and edges.
  - **Reshape:** a bump, a dent and a line that crosses the outline. **Redistribute:** gains are taken, losses go to the right neighbour. A **property test** (fast-check, 60 runs) reshapes one of two tiles at random and redistributes; the two still tile with no overlap and no gap.
  - **Operations:** a knife split tiles the shape, misses a line that doesn't cross it, cuts an L-shape, and leaves an uncut island with the largest part. Voronoi parts tile the area. Offset, smooth, simplify, convert and tiny bits.
  - **Validation:** every issue kind and its fix, disputes, groups and `only`.
- **Browser, done-when** (viewport 1440 × 900, edit date 1037 unless noted):
  1. Direct select on Aldor, then the shared square at (920, 1680) dragged east. The options bar asked which version to change; with *Change them*, one step, "Move a point of Aldor and The Marches", changed `aldor.0562.geojson` and `the-marches.0562.geojson`, with the same new point in both. Undo restored both.
  2. Aldor and The Marches were set back to before the cession (only the 562 versions, and Port Salen's `region@1039-08-20` removed). At 20 Goldmoon 1039 (1039-08-20), with The Marches active, one Fill click on the enclave asked *Change them* or *New version from 20 Goldmoon 1039 AE*. Choosing the new version saved "Fill The Marches (takes 89,600 km² from Aldor) · new versions from 20 Goldmoon 1039 AE". That added `shape@1039-08-20` to both notes and created `aldor.1039-08-20.geojson` and `the-marches.1039-08-20.geojson`, which are **identical in area** to the committed 1039 versions (difference 0.0 km² both ways). The region offer then set Port Salen's `region@1039-08-20` to The Marches, and the event offer linked both regions to the Treaty of Thessa through `affects`. The notes and files were then restored.
  3. With *Also in other versions* on, the coastal point (1360, 340) on Aldor's north coast dragged north: one step, "Move a point of Aldor (also in aldor.geojson)", moved it to (1360, 319.9) in both `aldor.0562.geojson` and `aldor.geojson`. Undo restored both.
  4. Checks found three overlaps: Aldor × The Marches in 562 (4,272 km²) and in 1039 (3,472 km²), and Duskmere Fens × The Greywood (24,964 km²). Each was fixed with one *Give to* click (to Aldor, and to Duskmere Fens). After that, Checks shows **no overlaps** at 1037 or 1040. Each changed file lost exactly its overlap and nothing else. These three data fixes are part of this commit.
- **Browser, the other tools:**
  - **Knife** across The Greywood (16 parts): two parts, the second made into a new note *The Greywood 2* with `biome: broadleaf`. Undone.
  - **Smooth** on the Isle of Merrow: the preview named what it takes from and gives to the Sea of Thessa, the Western Continent (they touch along x = 2600) and the Isle of Thessa. Applied and undone.
  - **Subdivide** on Aldor: two seeds, two Voronoi parts previewed inside Aldor. Cancelled.
  - **Onion skin** on Aldor at 1040: the Port Salen enclave, lost since 562, drawn in red.
  - The sample world is as committed apart from the overlap fixes. The console has no errors from this build (the ones listed come from hot reloads earlier in the session).

**Bugs found while checking, all fixed:**
- Clicking inside a multi-part feature in direct select took the press, so the map couldn't be dragged. Part selection now happens on click.
- The knife offered every disjoint part of a multi-part feature as its own piece (21 rows for The Greywood). It now cuts only the parts the line crosses.
- A split-off part lost its biome. It now keeps the attributes its shape provides.
- Live validation repeated issues that were there before the edit. It now shows only what the edit introduced.
- The validation test still had its "dry port" on the river, from before ports counted rivers as water.
