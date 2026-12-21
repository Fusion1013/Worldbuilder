# Phase 9d report: The minimap

Date: 2026-12-21. Scope (from [TEXT-EDITOR.md §11](TEXT-EDITOR.md#11-phasing)): the minimap at the top of the Text view's sidebar (§7). It has:
- a view-only `MapView` + `MapEditor` with its own map handle;
- a header with the map, the date, follow and ⤢;
- rings for the current note and the places it mentions, and a pulse for the link under the cursor or the mouse;
- click to open, Alt+click or drag to link, and double-click to drill into a place's map;
- follow, resizing and collapsing.

*Done when:*
- With *Battle of Greyford* open, the minimap rings Greyford and the places it links.
- The cursor on `[[The Grey]]` pulses the river.
- Clicking *Varn* opens Varn with no text lost.
- Opening *North Gate* switches the minimap to Varn City, and ⤢ shows the Map view at the same place.
- The full Map view's marker drag, edit mode and export still work.

**All pass** in the web build with the sample world, at 1600×900. The native window was not run.

## What was built

### Core (`packages/core/src/linking.ts`)

| Function | Does |
|---|---|
| `mentionsOf(vault, path, body)` | The notes a body links to, resolved and in order of first mention. Embeds and links to the note itself are left out. Uses the text as typed, so a link rings its place before the note is saved. |
| `linkAt(body, offset)` | The wikilink around an offset, counting the position just after `]]`. |
| `onMap(vault, note, space, cursor)` | Whether a note is on a map: placed in its space, or drawn there as a shape at that time. |

### Desktop

- **`write/Minimap.tsx`**, the panel:
  - **Header:** a fold button ▾/▸, then the map menu, which lists the same maps as the toolbar and changes the one shared map. Then ‹ date ›: one day per step, 30 days with Shift, sharing the time cursor with the Map view. Then 📌 follow and ⤢.
  - **The map:** `MapView` + `MapEditor` (view only), with links off and its own handle, so tools and export keep using `mapHandle`.
  - **Not on this map:** when the open note isn't on the map shown, a line says *"‹note› isn't on this map."*
  - **Resizing:** the bottom edge drags from 120 px to 60% of the sidebar, and Leaflet's `invalidateSize` runs after each resize.
  - **Narrow widths:** below 300 px wide, only the current and mentioned places are labelled.
- **`MapView` gains four optional props**, all unused by the Map view:
  - `mentions` adds the gold rings: 3 px for the selected note, 1.75 px for mentioned places.
  - `pulse` draws a gold ring that keeps expanding, redrawn every frame while it's on.
  - `labelsOnly` limits which places get labels.
  - `onMarkerDown` hands a marker press to the minimap, so markers there never drag. A click opens the note. Alt+click writes `[[Note]]` at the editor's cursor. A drag shows a `[[Note]]` ghost, and dropping it on the source pane writes the link at the drop point.
- **Pulsing shapes:** a river, road or region has no marker to pulse, so the minimap also passes the pulse to `MapEditor`'s existing `highlight`. The linked shape is outlined in gold while the cursor or mouse is on its link.
- **`TextView`:**
  - It reports the text and the note under the cursor or mouse through `onWriting`, and hands over its editor through `onEditor`.
  - Hover counts in the source pane and in the preview.
  - Link completion now ranks places on the minimap's map higher; 9c left this for 9d.
- **`App`:**
  - It mounts the minimap at the top of `WriteSidebar`, both with and without a selected note.
  - `insertLink` writes `[[linkTarget]]` at a position, using CodeMirror's `posAtCoords` for drops.
  - In the Text view, `openNote` switches maps only when follow is on. Turning follow on goes to the open note's map.
  - The minimap's follow, height and open state are saved with the other Text view settings (`TextPrefs`).

## Fix outside the minimap

A journey's route lines were drawn after the markers, so they caught clicks on the places they pass through. In the sample world, clicking *Varn* opened *Isra's Exile*. Route lines now go under the markers, as footprints already did. This changes the full Map view too: a click on a place on a route now opens the place, and a click on the line between places still opens the journey.

## Deviations from the design

- **Mentioned places are ringed on their marker.** The design suggested reusing the link overlay's "selected" mode. Drawing the ring on the marker is lighter, and it keeps the overlay's lines from cluttering a small map.
- **The header has no date picker.** ‹ › with Shift covers stepping. A click on the date does nothing; picking a date is in the time bar of the Map view.
- **"Not on this map" names the note** and sits on its own line under the header rather than in it, because the header is full at sidebar widths.
- **Ctrl+click is not built.** It opens a tab, and tabs are 9e.

## Checks

- `npm test` in packages/core: 147 pass. The new test covers mentions (duplicates, embeds, self links and missing notes dropped), `linkAt` at both edges, and `onMap` for a placed note and a shaped one.
- `tsc --noEmit` is clean for packages/core and apps/desktop.
- Web build, sample world:
  - **Rings:** with *Battle of Greyford* open, its 7 mentioned notes are counted and Greyford is ringed.
  - **Pulse:** with the cursor on `[[The Grey]]`, the pulse names *The Grey* and the river is outlined in gold. It goes away when the cursor moves off.
  - **Click:** after typing "Minimap test." and clicking straight away, the text was on disk. Clicking Varn opened Varn, after the route fix above.
  - **Follow:** opening *North Gate* switched the minimap to Varn City, with North Gate ringed. ⤢ opened the Map view there, with North Gate selected and in view. With follow off, opening Greyford kept Varn City and showed the not-on-this-map line. Turning follow back on went to Erathis.
  - **Linking:** Alt+click on Palace of Varn wrote `[[Palace of Varn]]` at the cursor, and Palace of Varn then got the mention ring. Dragging Temple of the Tides into the source wrote `[[Temple of the Tides]]`.
  - **Size:** dragging the edge made the map 324 px, and that was saved. Collapsing removed the map, and expanding brought it back.
  - **Date:** › stepped to 2 Deepwinter 1010 AE.
  - **Full Map view:** dragging Palace of Varn wrote new coords, and Ctrl+Z put them back. E opened edit mode, and Export map opened with its preview.
  - No console errors.
- **Not checked in the browser:** the label limit below 300 px (the sidebar wasn't that narrow), and double-click drilling from the minimap. Drilling uses the Map view's own handler unchanged.

## Known limitations

- A small marker is a small target. In the minimap at the default size, a press a few pixels off pans the map instead.
- A drop below the last line puts the link at the end of the note.
- The pulse follows the cursor's line in the source pane only. In the preview, it follows the mouse.
