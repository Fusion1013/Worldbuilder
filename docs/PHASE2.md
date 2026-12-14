# Phase 2 report: Maps at every scale

Date: 2026-12-14. Scope (from [DESIGN.md §15](DESIGN.md#15-roadmap)):
- Multiple maps and map notes.
- Nested spaces with anchors and drill-down.
- Type schemas and the schema editor.
- Layers and styles.
- Per-world asset overrides and the asset manager.
- Filter bar and query language.
- Link overlay.
- Quick switcher and search.
- Basic `secret` handling.

## What was built

| Part | Where | What it does |
|---|---|---|
| World settings | `packages/core/src/world.ts` | Reads `_worldbuilder/config.yaml`: spaces with units, parent, anchor note, extent and bounds; saved filters; secret folders. Parent loops are cut and reported. Map notes are parsed into a map description (space, image, bounds, starting view, grid, default filter, layers). Converts coordinates between a child space and its parent. |
| Type schemas | `packages/core/src/schema.ts` | `_worldbuilder/types/*.yaml`, with `extends` chains, typed fields (text, number, bool, date, enum, link, links, coords, shape, image), relation labels, symmetric and GM-only flags, templates and map styles. Checks notes and gives hints, never errors. Saving keeps comments and keys the editor doesn't know. Ships 18 starter types. |
| Query language | `packages/core/src/query.ts` | See below. Compiles once and tests a note in microseconds. |
| Search | `packages/core/src/search.ts` | Quick-switcher fuzzy match on titles and aliases. Full-text search with snippets, line numbers and highlight ranges. |
| Vault | `packages/core/src/vault.ts` | `_worldbuilder/` is now read and watched. Gained: spaces and their chain, child spaces, anchors, maps per space, the alias index for links, secrets, asset URLs (cache-busted on change). World files are edited with a new undoable `setText` step. Icon files are written with `writeBinary` (atomic in Rust and Node). |
| Map | `apps/desktop/src/MapView.tsx`, `mapstyle.ts`, `icons.ts` | See "Maps" below. |
| Filter bar | `FilterBar.tsx` | Type, tag and region pickers with counts. Text box. Advanced query box with inline errors. Saved filters from the config. The map note's default filter, on or off. "Hide GM-only". Hide or dim what doesn't match. |
| Layers and links | `LayersPanel.tsx` | One layer per type, each with show/hide, opacity, order and labels. The link overlay can show all links, the selected note's links, or its neighbourhood up to N hops. Sources: body links, property links, embeds. |
| Explorer | `Explorer.tsx` | Tabs: Files, Types (grouped by type, then by region), Search (text or query, "Filter map" button). A virtual list, so 10k notes stay fast. Rows can be dragged onto the map. |
| Quick switcher | `QuickSwitcher.tsx` | Ctrl+O. Matches titles and aliases. |
| Properties form | `PropertiesForm.tsx` | Widgets that follow the schema: enum dropdown, checkbox, link box that suggests notes of the right type, chips for link lists. Shows rows for missing schema fields, hints under fields, and a GM tag on secret fields. |
| Schema editor | `SchemaEditor.tsx` | Edit name, extends, colour, icon, template, marker size, zoom range, label zoom and fields. Undoable. Can add the starter types. |
| Asset manager | `AssetManager.tsx` | Icon grid. Replace a built-in icon for this world, add new ones, reset. Files go to `_worldbuilder/assets/icons/`. |
| Sample world | `scripts/make-sample-vault.mjs` | 38 notes. Five maps: world, a trade view of the world with a default filter, a regional view, Varn City on a 50 m grid, and a tavern floor plan in feet. Typed relations. Secret notes (one flagged, one in the `GM` folder). An alias. |

### Query language

```text
type in (city, town) and population >= 10000 and not secret
tag:port or #major
region = [[The Marches]]        -- links match by name or alias
linksTo [[Queen Isra]]   part-of [[Varn]]   has ruler   placed
"drowned lantern"               -- quoted text, free-text match
harbor                          -- bare word: property is truthy, or text contains it
```

- Terms can be joined with `and`, `or` and `not`, and grouped with parentheses.
- Two terms next to each other mean `and`. `--` starts a comment.
- `type` follows `extends`, so `type = city` also matches capitals.
- Time terms (`active`, `between`, `during`) and `within` give a clear "comes in Phase 3/4" error.

### Maps

- **Several maps per space.** The map picker is grouped by space. A map note can set:
  - its own image, bounds and starting `view`;
  - a grid (square, hex-flat or hex-pointy);
  - a default filter;
  - which layers start visible.
- **Nested spaces.**
  - A child space (for example `varn`, 1 km across) sits on its parent at its anchor note.
  - **Double-click** a ringed place, or its dashed footprint, to open it. The breadcrumb goes back up, and "↓ Inside…" goes down.
  - Zoomed in on the parent, the child's places are drawn inside the footprint.
  - A link to a note inside a child map ends at that map's anchor.
- **Styles from the schemas.**
  - Each type sets a colour, an icon and a marker size. The size can be fixed or scaled by a property such as population.
  - Zoom ranges in schemas count from each map's starting view, so the same rule works on a world map and a floor plan.
- **Labels.** Labels are drawn on a canvas. Overlapping labels are skipped (it tries right, then left), up to 900 per frame.
- **Link overlay.**
  - Links are drawn as curved lines in the relation's style, with an arrow unless the relation is symmetric.
  - A "+N off-map" badge counts links to notes that aren't on this map.
  - Hovering a line shows the relation; clicking it opens the source note.
- **Placing notes.** Drag a note from the explorer onto the map. This sets `space` and `coords` in one undoable step.
- **⌂ button.** Returns to the map's starting view.
- **Secrets.** A secret place gets a dashed pink ring, and a secret note gets a "GM only" badge. "Hide GM-only" removes them from the map and lists. `playerSafe()` is the check that exports will use.

## Checks run

Automated:
- `npm test`: 37 core tests pass. 13 of them are new:
  - config parsing and loop cutting;
  - the coordinate projector;
  - loading world files into the vault;
  - schemas and hints;
  - undoable schema edits;
  - `writeSchemaText` keeping comments and untouched lines;
  - outside config edits;
  - the query language (aliases, `isA`, errors);
  - switcher and search;
  - `playerSafe`;
  - binary assets through the Node file service;
  - the starter schemas.
- `cargo test`: 7 Rust tests pass. New: binary writes and trash naming that keeps the file extension.
- `tsc` on core and desktop: clean. `tauri build --no-bundle`: builds `worldbuilder.exe`.

End to end in the browser pane (dev bridge, Erathis):

| Check | Result |
|---|---|
| World map | Icons, labels and no console errors |
| Double-click Varn, then the Drowned Lantern | Varn City (square grid), then the floor plan; breadcrumb three levels deep; Back Room has the GM ring |
| Zoom in on the world map | Varn's footprint and its city places appear |
| `population >= 10000 and not tag:major` | 2 of 16 (Greyford, Port Salen) |
| `type in (city` | Error "a list is missing its closing )"; the last valid filter is kept |
| Region picker → The Marches | 2 shown; Dim mode greys the rest |
| Select Thessa with links on | Lines to its allies and ruler, "+2 off-map" badge |
| Ctrl+O "tide" | Queen Isra first, through her alias "The Tide Queen" |
| Search "smugglers" | 5 notes, with highlighted snippets and GM badges |
| Schema editor: add `harbor: bool` to City, save | Only that line added to `city.yaml`; everything else kept byte for byte |
| Icon manager: drop an SVG on "crown" | Capitals redraw with the new icon; Reset moves the file to `.trash` |
| Drag House Aldor from the list onto the map | `space` and `coords` written; Ctrl+Z restored the file exactly |
| Right-click → new City | Made from `Templates/City.md`, with typed rows for its fields |
| Population "12,500", region "The Marches" | Written as `12500` and `"[[The Marches]]"`; hint says The Marches is a map, not a region |
| Outside edit to `capital.yaml` | Picked up within a second; capitals change colour |

Performance (10,000 generated notes, 6,667 placed):

| Measure | Result |
|---|---|
| Compile and run a query over all notes | ~1 ms |
| Quick switcher | 4–6 ms |
| Full-text search (first 200 hits) | 33 ms; 4 ms when nothing matches |
| Zoom step with all markers and labels redrawn | 20–50 ms |

## Changes made along the way

- **Grid tiles at negative zoom.** Leaflet grid layers default to `minZoom: 0`, so grids vanished on zoomed-out maps. Fixed.
- **Zoom rules are relative.** Absolute zoom levels meant one rule hid a landmark on the world map but not on a floor plan. Rules now count from each map's starting view.
- **Map choice is saved with its map note.** After regenerating the sample, the app could reopen a space without its map. A missing map now falls back to the space's first map.
- **Footprints under markers.** The dashed outline of a small child map took clicks meant for its anchor, so Varn couldn't be selected. It is now drawn beneath.
- **Sample regeneration keeps the folder.** Deleting the vault folder silently broke the dev bridge's file watcher. The script now empties the folder instead.
- **Escape closes dialogs** wherever the focus is.
- A map note and a region had the same name, "The Marches", so a link to it matched the map. The map is now "The Marches - Region map".

## Still to check by hand

1. **The desktop window.** Run the same checks there, especially icon uploads (they go through `write_binary` with base64) and the asset protocol with `?v=` cache-busting.
2. **Obsidian.** Check that it ignores `_worldbuilder/` as expected, that schemas edited by hand there reload here, and that typed properties look right in its Properties panel.
3. Earlier items still open: [PHASE1.md](PHASE1.md) items 1–2 and the four Obsidian checks in [PHASE0.md](PHASE0.md).

## Known limits, left for later phases

- **Exports** don't exist yet. `playerSafe()` and the GM-only flags are ready for them (Phase 5).
- **Time.** No `at`, timeline, or time terms in queries (Phase 3). `within` needs shapes (Phase 4).
- **Asset packs** (installing a set of icons at once) are not built. Single icons only.
- **Icon changes can't be undone**; reset moves the file to `.trash`.
- **Labels are straight.** No curved labels for rivers or regions yet.
- **Footprints are rectangles.** No shapes or calibration UI for child maps yet.
- `Vault.mapsFor` is the old Phase 1 lookup, kept for compatibility; `maps(space)` replaces it.
