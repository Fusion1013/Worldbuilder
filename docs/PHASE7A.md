# Phase 7a report: Inspector and zones

Date: 2026-12-15. Scope (from [GEOGRAPHY.md §11](GEOGRAPHY.md#11-phasing)):
- `environment.yaml` with starter vocabulary and taxonomies.
- `provides` in schemas and ad-hoc `env-*` keys.
- Zone resolution with precedence and sources.
- Landmass, island and water-body types.
- Create zone from art shape.
- Derived coast, lake/sea, island size and distances.
- Inheritance in nested spaces.
- The Inspect tool and the Locality panel (header, Place, Land, Nearby, History here).
- Player-safe resolution.

*Done when:* clicking the southern Thessan isles in the sample world shows:
- the *Isle of Merrow* island note;
- tropical jungle (from *Emberwood*);
- Doge Merrow's rule.

Scrubbing past 1020 shows the jungle gone. The player preview hides the secret `magic` value and the GM-only zone.

**This works** in the web build with the sample world (see "Checked" below). The native window was not run.

## What was built

| Part | Where | What it does |
|---|---|---|
| Environment vocabulary | `packages/core/src/environment.ts` | Reads `_worldbuilder/environment.yaml`. If the file is missing, a built-in starter vocabulary is used (`STARTER_ENVIRONMENT`). **Attributes** are enums with nested taxonomies, where every node is a valid value and `forest` contains `tropical-jungle`. Attributes can also be numbers with `unit` and `range`. Each attribute can have `order`, `multi`, `secret`, `inherit` and `combine`. There are file-level `combine-default`, `coast-width`, `abundance` and `defaults`. Other helpers: `isAValue` (taxonomy ancestry), `compareValues` (by `order`), `valuePath`, and `suggestValue` (closest known value by edit distance). `rules` are read and stored but not run until 7c. |
| Zones | `packages/core/src/schema.ts`, `locality.ts` | A **zone** is any note with a shape whose schema fields say `provides: true` (`attribute:` maps a field to a differently named attribute), or that has `env-<attribute>` keys. New starter types: `zone`, `biome`, `geology`, `climate-zone`, `landmass`, `island` (extends landmass) and `water-body` (`water-kind`: sea, lake, river, marsh). Schemas can also set `map.area.opacity` and `map.area.hidden`, so hidden types such as landmass, water and climate draw only when selected. Regions take part too, for the ruler and the region chain. |
| Resolution | `resolveLocality` in `locality.ts`, `Vault.locality(space, p, t)` | For a point at a date: the zones that contain it at that date (dated shapes, `fc-date`/`fc-end`); the **smallest** zone wins, and the other zones are kept as "also". Combine rules: `most-specific` (smallest first; `zone-priority` breaks ties of size; the `priority` rule puts it first), `max`/`min`/`mean`, `all` for multi attributes, and `first-source`. Each value carries its **source**: a zone note and key, derived, inherited from a parent space, or a default. A line zone (a river or road with `buffer`) counts within its buffer. Values outside the vocabulary are kept and marked as unknown, with a suggestion. Indexes are cached per vault version, space and date. |
| Derived facts | `locality.ts` | `surface` (land or water). It comes from landmass/island zones and water bodies. With neither, the space's `surface` is used, and the default is land. Also derived: the landmass or island with its area, the water body and its kind, the distance to the coast with a `coast` flag (within `coast-width`), the nearest river and road, and **latitude**. Latitude needs `equator` and `pole-distance` on a space in `config.yaml`. |
| Nested spaces | `locality.ts` | A space anchored at a note (a city map inside the world) inherits attributes from the parent space at its anchor point. Its own zones override them, and the source says "from *X* on the *Y* map". Enum attributes inherit by default; `inherit: false` turns that off. |
| Around the point | `nearbyNotes`, `nearestPlace`, `historyHere`, `ownershipAt` | Places near the point by distance with a compass direction. The nearest named place ("38 km NE of Varn"). The events and battles on record within the radius. The rulers of the point over time, from dated region borders and `ruler@date`. |
| Player-safe | `packages/core/src/secrets.ts` | Players get the redacted vault, so this is a matter of what is absent: secret notes and secret folders take their zones with them, and secret attributes are dropped from **every** note, even revealed ones, whether as a field or as `env-<key>`. The players' copy of `environment.yaml` has no secret attributes or their defaults. |
| Hints | `Vault.hints()` | Hints say when a value isn't in the vocabulary ("`jungel` isn't a known biome; did you mean `jungle`?"), when an `env-` key names an attribute that doesn't exist, and when a number attribute has text. |
| Inspect tool | `MapEditor.tsx`, `App.tsx` | **🔍 Inspect** (or **I**) on any map. A click drops a pin. Dragging still pans. A click within 9 px of a marker snaps to that place. **Esc** clears the pin, and pressing it again leaves the tool. Markers ignore clicks while inspecting. The Locality panel updates live as the time cursor moves or files change. In the player preview, Inspect is the only map tool. |
| Locality panel | `LocalityPanel.tsx` | **Header:** coordinates with copy, grid cell, nearest place, date, the clicked place with **Open note**, and "as players know it" in a player vault. **Place:** region chain and ruler, landmass or island with area, water body, coast. **Land:** each attribute with its value and an ⓘ for the source. Hovering the source outlines the zone in gold, and clicking opens it. Also shown: "also" values from other zones, the unknown-value hint, a GM badge on secret values, the nearest river and road when close, and latitude. A link shows unset attributes, and a world with no zones gets **Set up environment**. **Nearby**, and **History here** (rulers over time, events with go-to-date, battlefields). **New note here** creates a note at the pin. Which sections are open is kept per vault. |
| Make zone from art | `MapEditor.tsx`, `shapeedit.ts`, `art.ts` | With the art **Select** tool, a click inside a painted area selects that area. Lines, symbols and labels still come first. Its panel then offers **Make zone**: choose a type (island, landmass, biome, water body, geology, climate zone, zone) and a name. This creates `Places/<Name>.md` and a `.geojson` sidecar with a copy of the outline under the click. The art is not changed, and the inspector never reads art (GEOGRAPHY.md D-G3). One undo step removes both files. |

## Format notes

- `_worldbuilder/environment.yaml`:
  - `attributes:` holds the attributes; `values:` is a list or a nested map (a taxonomy).
  - Other attribute keys: `type: enum|number`, `order`, `multi`, `secret`, `inherit`, `combine: most-specific|max|min|mean|all|first-source`, `unit`, `range`.
  - Top-level keys: `combine-default`, `coast-width` (in the space's units), `abundance`, `defaults`.
- In a type schema:
  - fields: `biome: { type: enum, attribute: biome, provides: true }`;
  - map styling: `map: { area: { opacity: 0.2, hidden: true } }`.
- On any shaped note: `env-terrain: hills`, `env-magic: 9`, and dated versions such as `env-biome@1020: ash-waste`.
- `zone-priority: 2` breaks ties of size (or comes first, with `combine: priority`); `buffer: 3` makes a line zone count within that distance.
- Spaces in `config.yaml` can set `surface: water`, `equator: 3600` and `pole-distance: 4000`.

## Sample world

`node scripts/make-sample-vault.mjs --force` now also:
- carves the **Merrow Strait**, which splits the Thessan Isles in two;
- adds `environment.yaml` and the seven starter types;
- under `Places/Environment/`, adds:
  - the Western Continent (landmass), and the Isle of Thessa and the Isle of Merrow (islands, `part-of` the Thessan Isles);
  - the Western Ocean and the Sea of Thessa (water bodies);
  - Emberwood (tropical jungle, `fc-end: 1020-07`) and the Greywood (broadleaf, copied from the art's forest);
  - Duskmere Fens, the Kestrel Heights (`env-terrain: hills`) and the Ember Caldera (basalt, `env-magic: 6`);
- adds `GM/The Ember Ley.md`, a GM-only zone with `env-magic: 9`;
- adds `History/The Ember Fires.md` (July–August 1020);
- gives the Thessan Isles `env-climate: tropical` and `env-biome: forest`.

## Checked

- **Core tests:** 73 pass. 7 of them are new in `test/phase7a.test.ts`, and a Phase 4 test gained area picking:
  - the vocabulary: taxonomies, order, starter fallback, and errors;
  - zones: the smallest wins with "also" kept, sources, `fc-end`, timeless queries;
  - land and water: coast, rivers, multi-valued geology, the line-zone buffer, defaults, space surface;
  - nested spaces: inheritance and its sources, nearby notes, the nearest place, history and ownership;
  - players: no `magic` and no GM zone, and a leak scan of resolved values for the fixture's `XS` markers and `env-magic`;
  - the redacted `environment.yaml`, the hints, and unknown values;
  - speed: the first query with 300 zones over 5,000 notes takes about 4 ms, and later queries about 0.06 ms each.
- **Typecheck:** core and desktop are clean.
- **In the browser** (web build with the sample world):
  - Merrow at 1010: Isle of Merrow (island, 396,600 km²), part of the Thessan Isles ruled by Doge Merrow; biome tropical-jungle from Emberwood, also forest from the Thessan Isles; climate tropical.
  - Scrubbing to 1030 turns it to forest from the Thessan Isles, and the Emberwood label leaves the map. Back at 1010 it is jungle again, and the pin stays.
  - Inside the Ember Ley: magic 9 with a GM badge. In the player preview, magic and the Ley's outline are gone, the GM folder is gone, and Inspect is the only map tool.
  - Hovering a source outlines its zone; a click by Coral Reach snaps to it and offers Open note.
  - Varn City: Aldor, ruled by Queen Isra; hills from the Kestrel Heights "on the Erathis map", inherited by the city map; climate temperate (the default); grid cell shown.
  - Make zone from art: selecting the western land in the atlas art and making "Test Isle" an island created `Places/Test Isle.md` and `test-isle.geojson` and left the art unchanged. Undo removed both files.
  - No console errors.

## Fixed along the way

- The art Select tool couldn't select areas at all (Phase 4 left them out on purpose, so a drag over land wouldn't grab the continent). It now falls back to the topmost area under the click, which is what Make zone needs.
- The rulers over time showed a false "from 562" run when another region's border changed. The state before the first change is now the starting run.

## Not done / left for later

- **Panel extras:**
  - hover preview without clicking;
  - keeping several pins, or sketch pins;
  - sending a locality to the player window;
  - compare view and area inspection (7c).
- **Later slices:** where-queries, `found-in` and the Life, Resources and Hazards sections (7b); fields, rules and the vocabulary editor (7c); encounters, seasons and travel (7d). `rules:` in `environment.yaml` are read but not run.
- **Drawing:** no snapping to art outlines while drawing a zone by hand. Make zone copies the whole polygon under the click, so for a small part of a big area, draw the zone instead.
- **Elevation:** there is no `elevation` value unless a zone sets one. Heightmap fields come in 7c.
- **Untested:** `zone-priority` and the `max`, `min`, `mean` and `first-source` combine rules are in the code, but the tests only cover `most-specific` and `all`.
- **Not run natively:** the Tauri build was not run.
