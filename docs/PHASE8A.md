# Phase 8a report: Edit mode and tool framework

Date: 2026-12-20. Scope (from [MAP-EDITOR.md §11](MAP-EDITOR.md#11-phasing)):
- EditSession and a tool dispatcher.
- The existing tools ported with no change in behaviour: pen (the old *Draw area / line*), direct select (the old *Edit shape*), measure, inspect and every map art tool.
- The Edit toggle, the tool rail and the options bar.
- The Features panel with + New, features that have no shape yet, and the Selection card.
- A Select tool that moves, rotates and scales whole features.
- The edit date and the version strip (read-only).

*Done when:*
- Every existing map test still passes.
- A user can create *The Old Tower* grounds as a new zone from the Features panel and draw it with the pen, without opening the note panel.
- Clicking Aldor on the map lets them drag its vertices directly.

**This works** in the web build with the sample world (see "Checked" below). The native window was not run.

## What was built

| Part | Where | What it does |
|---|---|---|
| Tool framework | `apps/desktop/src/editor/tool.ts` | `Tool` (now with `select`, and `edit-shape` whose `path` is optional), `ToolImpl` (down, move, up, dbl, click, key, hint, overlay), `ToolCtx` (what every tool can see and do, rebuilt each render) and `EditSession` (every tool's options and transient state in one mutable object, redrawn with `refresh`). |
| Dispatcher | `MapEditor.tsx` | One set of pointer and key listeners, attached once, that forwards to the active tool. It handles Space to pan, clicks on map UI, and the click that ends a drag (a drag is never also a click). Tool shortcuts: `E` edit mode, `V` select, `A` direct select, `P` pen, `M` measure, `I` inspect, `Esc` back to Select (in edit mode) or browsing. MapEditor shrank from 892 to about 500 lines; the tools live in their own files. |
| Feature tools | `editor/tools.ts`, `editor/pick.ts`, `editor/geom.ts` | **Select**: pick a feature on the map, drag to move it, drag a corner to scale it about its centre, drag the round handle to rotate it (Shift: 15° steps), double-click to edit its points. Markers keep MapView's own click and drag. **Direct select**: the old vertex editing, and clicking another feature switches to it. **Pen**: the old click-by-click drawing, and clicking the first point closes an area. **Picking** order: the selected feature, then a line within 6 px, then the smallest area containing the point (a province before its nation), then an area outline within 6 px. Hidden and locked layers, and features the filter hides, can't be picked. |
| Art tools | `editor/art.tsx` | All ten art tools moved behind the same interface, unchanged in behaviour. Their options are in the options bar, labelled **Art: decoration only**. The art panel keeps the selected item, images and calibration, layers and colours. |
| Edit mode UI | `MapEditor.tsx`, `styles.css` | **Edit** button on the map (`E`). The **tool rail** sits on the left with Select, Direct select, Pen, Measure and Inspect, and the art group (✎A) below a divider. The **options bar** across the top shows the tool's options, the selected feature, and the **edit date** with a pin. A pinned date that differs from the map's date is highlighted. |
| Edit date | `App.tsx` | Edits go to the shape version in force at the edit date. It is the time cursor, unless pinned (📌 in the options bar, or a click on the version strip). Leaving edit mode unpins it. |
| Features panel | `editor/FeaturesPanel.tsx` | Replaces the note panel in edit mode. **New feature**: a type and a name make the note (from the type's template, in the folder of other notes of that type on this map, never a secret folder by accident, else `Places/`) and start the pen on it. **Layers**: one per type, with a count, + (new of this type), solo, lock and show/hide. **Features**: area or length, a version badge (`since 1039 AE`), GM badge; a click selects and shows it on the map, a double-click opens the note. **No shape yet**: notes of shape types on this map with no shape at the date, each with **Draw**. **Search**: by title, or a query (`within [[Aldor]]`, `type = biome`). |
| Selection card | `editor/FeaturesPanel.tsx` | Type, area or length, parts, holes and points at the edit date, regions it lies inside, and the **version strip**: one segment per `shape@` version, sized by its span, with the one in force highlighted. Hovering a segment draws that version as a ghost outline; clicking it pins the edit date inside it. Buttons: Open note, Edit points, Draw / Redraw, New version from the edit date. **← Features** on the note panel goes back. |
| Show on map | `MapView.tsx` | Asking to show a feature with a shape (not a marker) fits it in view, unless it is already in view. |

## Not as designed (yet)

- **Active layer** radio and **quick property fields** (`map.edit.quick`) are not built. They only matter once brushes paint into a layer and `map.edit` exists (8b).
- **Pen**: no curve segments (click-drag) and no Shift angle constraint.
- **Scale** is uniform about the box's centre; there are no edge handles for stretching one way.
- Edit mode, the pin and layer locks are not remembered between sessions.

## Checked

- **Core:** 83 tests pass. Both packages typecheck.
- **Browser, done-when:**
  - In edit mode, New feature → Zone → "The Old Tower grounds" → Create made the note and started the pen. Four clicks plus a click on the first point saved the area ("Draw the area of The Old Tower grounds") and switched to direct select. The note panel was never opened.
  - Selecting Aldor and pressing `A` shows its points. Dragging one saved "Move a point of Aldor" into `aldor.geojson`, the version in force in 1040 (`shape@1039-08-20`), and the area went from 3,708,000 to 3,725,471 km².
- **Browser, Select:** move, rotate and scale each save one step with a clear label ("Scale The Old Tower grounds"). Undo restores the area exactly (81,243 km²). The selection stays after a drag.
- **Browser, version strip:** Aldor shows *562 AE* and *1039 AE* with 1039 in force. Clicking 562 pins the edit date to 1 Deepwinter 562, highlights it, and the card shows the 562 version (3 parts, with the Port Salen enclave).
- **Browser, regressions:** Measure (Varn → Brannock, 553 km) and Inspect work outside edit mode. A terrain stroke from the art group saves "Paint forest" into a new `erathis.art.json`, and undo removes the file. The note panel's *Draw area* still works outside edit mode, and undo removes the shape. The battle view opens with its map art and no errors.
- The sample vault was restored after testing.

**Bugs found while checking, all fixed:**
- Picking checked outlines before areas, so a click inside a small zone picked a large zone whose outline ran nearby, and dragged it.
- The click that ends a rotate or scale drag cleared the selection.
- New features went into `GM/` (the folder of the first zone in the world), which made them secret.
- The rotate handle could sit under the options bar; it moves below the box when the top is too close.
- Undo labels read "Move of Aldor"; they are now built per tool.
