# Phase 8d report: Multi-map mode

Date: 2026-12-20. Scope (from [MAP-EDITOR.md §11](MAP-EDITOR.md#11-phasing)):
- Pane state and layouts: side, stacked, grid, overlay with swipe, and inset.
- `spaceTransform`, linked pan and zoom, and pointer and selection ghosts.
- Editing in any pane, pane locks and cross-pane snapping.
- Set extent by two points, footprint dragging and cross-pane image calibration.
- The mismatch report.
- Compare dates with the difference overlay.

*Done when:*
- *Varn City* and *Erathis* side by side pan together, with the pointer ghost landing on the same spot.
- Setting Varn's extent by two points updates `config.yaml` in one undo step.
- Compare dates shows the 1039 cession hatched with its area.
- Four panes pan at 50+ fps.

**All four pass** in the web build with the sample world (see "Checked" below). The native window was not run.

## What was built

### Core (`packages/core`)

| Module | Contents |
|---|---|
| `edit/spacelink.ts` | **Transforms between spaces.** A space's `extent` and `bounds` make an axis-aligned affine map into its parent (`toParentAffine`). `spaceTransform(vault, from, to)` chains them up to the common ancestor and back down, so the mill map, the battlefield and the world map relate through Greyford Field. `spaceRelation` gives *same*, *transform*, *anchor* (the child has only an anchor, so there is no scale to link by) or *unrelated*. There are helpers to apply, invert and compose transforms and to map polygons and lines. **Extents:** `fitTwoPoints` fits scale and shift on each axis from two point pairs. A pair that is level on one axis borrows the other axis's scale. `extentOf` turns the fit into an `extent`. `writeSpaceExtent` changes only that key in `config.yaml`: comments, order and the `[[a, b], [c, d]]` style of the rest of the file are kept. **Mismatches** between a parent and a child: the child's anchor outside its extent (fix: move the anchor to the extent's centre), and a child line that leaves the map edge where no parent line crosses the extent's edge, or the reverse (fix: move that end to the parent's crossing). **Changed hands** (`changedHands`): on an exclusive layer, the ground that belonged to A at t1 and to B at t2, without what was shared all along, plus its area. `hatch` makes the diagonal strips of the difference overlay. |

### Editor (`apps/desktop`)

| Part | Where | What it does |
|---|---|---|
| Panes and layouts | `MapPanes.tsx`, `App.tsx` | **Panes** in the filter bar: *Single*, *Side by side*, *Stacked*, *Grid* (four panes), *Overlay*, *Inset* and *Compare dates*. Each extra pane is its own Leaflet map and map editor, with a header that picks the map, follows the main date or keeps its own (shown with a *differs* badge), and has link, lock and close buttons. The first extra pane opens on the parent space's map, if there is one. The pane state is saved per vault. |
| Linked views | `usePaneLinks` | Moving any linked pane moves the others through `spaceTransform`, keeping the same centre and the same ground scale. A world pane linked to a city pane may zoom past its usual limit to show the same metres. A guard set stops panes echoing each other. Inset panes keep a zoom 3 steps out. Anchor-only relations aren't linked; the Align menu says why. |
| Ghosts | `usePaneLinks` | The pointer in one pane is shown as a crosshair with coordinates in every other related pane, at the same spot. The selection is drawn as a dashed gold outline in the other panes. |
| Editing in any pane | `MapEditor.tsx` | Tool and selection are shared. The focused pane gets the tool rail, the options bar and the keys; the others show only the readout. Overlay and inset panes never take focus. A locked pane can't be edited. The Features panel follows the focused pane. |
| Cross-pane snapping | `editor/layers.ts`, `PaintOptions.tsx` | A snap source, *Other maps*, shown when there are other panes. The shapes and places of the other panes are mapped into this pane's space and snapped to like local ones. |
| Pane bus | `paneBus` in `MapPanes.tsx` | One pane asks for a point, and a click in another pane answers. It is used by Set extent and by image calibration: the second calibration point can be clicked on the parent map in another pane, "where it really is". |
| Set extent by two points | `startTwoPoints` | *Align → Set extent by two points*. Click a spot on the child map, then the same spot on the parent map, twice. The points are marked 1, 1′, 2, 2′. The result is one undo step, "Set the extent of varn in world (two points)", which changes the one `extent` line in `config.yaml` (and adds `bounds` if it was missing). |
| Footprint | `useFootprint` | *Align → Footprint*. The child map's extent is drawn as a rectangle on the parent pane. Dragging it moves the extent, and dragging its corner scales it with its shape kept. Each drag is one step, "Move the footprint of varn". |
| Mismatch report | `AlignMenu` | *Align → Mismatches*. It lists the anchor and line-edge mismatches for the pane's parent and child, each with a *Show* and a *Fix*, or says there are none. |
| Compare dates | `compareDates` | Opens the same map side by side, the second pane on its own date (the present), with *Show changes* on. Every piece of ground that changed hands between the two dates is hatched in both panes, with a label "Aldor → The Marches, 89,600 km²". Pieces smaller than about a thousandth of the map's size are left out as noise. |
| Overlay | `OverlayBlend` | The second map is drawn over the first. *Swipe* clips it to the right of a bar, and *Opacity* fades it. |

## Checked

- **Core:** 112 tests pass (5 new in `phase8d.test.ts`), and both packages typecheck.
  - **Transforms:** round trips on the sample world, the mill → world chain, siblings and an anchor-only relation.
  - **Two points:** fitting, a pair that is level on one axis, and composition.
  - **Config writes:** only the extent line changes; comments and `[GM]` style are kept.
  - **Mismatches:** an anchor 20 outside, and a brook that leaves the city map 3 km from the river on the world map.
  - **Changed hands:** from 1030 to 1040 exactly one change is found, Aldor → The Marches, ≈ 89,600 km². The hatch stays inside it.
- **Browser, done-when** (viewport 1440 × 900):
  1. *Varn City* side by side with *Erathis*. Dragging the city pane moved the world pane over the same ground, and zooming or dragging the world pane moved the city. With the pointer on The Drowned Lantern in the city pane, the ghost in the world pane read 1179.76, 1420.13 km, which is where the world pane's own readout puts that spot.
  2. *Set extent by two points*, with The Drowned Lantern and North Gate matched to the same spots on Erathis, made one step, "Set the extent of varn in world (two points)". It changed exactly one line in `config.yaml`, `extent: [[1179.5671, 1419.5004], [1180.5433, 1420.5004]]`. Undo brought the file back byte for byte.
  3. *Compare dates* on Erathis with the main date at 1030 and the second pane at the present. *Show changes (1)* hatched the Port Salen enclave in both panes, labelled "Aldor → The Marches, 89,600 km²".
  4. *Grid*, four Erathis panes, with the browser pane in view. A 240-frame drag of the main pane moved all four panes by the same 137 px. It ran at **61 fps**, with the slowest frame at 17 ms.
- **Browser, the rest:**
  - **Footprint:** dragging Varn's rectangle on Erathis moved the extent 95 m on each axis, keeping its size, in one step. Undone.
  - **Overlay:** the swipe at 0.3 showed Varn City's grid on the left and Erathis to its right.
  - **Inset:** a 245 × 208 pane in the bottom-right corner.
  - **Mismatch report:** Varn City ↔ Erathis has none.
  - **Own date:** the Compare pane kept the present while the main date was at 1030.
  - The console has no errors from this build. The ones listed come from hot reloads earlier in the session, and from a test script that sent mouse events to `document`.
  - **Not run in the browser:** cross-pane snapping and calibration through the pane bus. They are covered only by the typecheck and by the same request code that Set extent uses.

**Bugs found while checking, all fixed:**
- A linked world pane stopped at its maximum zoom, so it couldn't show the metres the city pane showed. Linked panes now raise their zoom limits as needed.
- Writing an extent re-spaced every flow list in `config.yaml` (`[GM]` became `[ GM ]`). It now keeps the file's own style.
- Compare dates listed overlaps that were there at both dates, and slivers of 0.01 km² along a shared border. Only ground that really changed hands is shown now.

## Left out or changed

- Checks and the Layers panel follow the main pane, not the focused one. Per-pane layer choices are only read from storage.
- Unfocused panes keep their animations. The design asked for them to pause.
- Anchor-only children, such as *The Drowned Lantern*, can't be linked; set an extent first.
- Focus never moves to an overlay pane, so the overlaid map can't be edited while overlaid. Switch to side by side to edit it.
- Extents are axis-aligned: no rotation, as in the rest of the app.
