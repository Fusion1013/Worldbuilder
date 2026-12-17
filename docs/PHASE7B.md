# Phase 7b report: Where-queries and distributions

Date: 2026-12-15. Scope (from [GEOGRAPHY.md §11](GEOGRAPHY.md#11-phasing)):
- `compileWhere`, sharing the filter parser.
- The `where` field type and its editor, with completion.
- `found-in` / `not-found-in`, abundance prefixes, and dated distributions.
- The Life, Resources and Hazards sections.
- Copy as query and Pick from map.
- Range computation (exact plan, sampling and cache).
- Range layers.
- `here(…)` and `in-range` in filters.
- Checks for queries.

*Done when:*
- *Emberleaf* with `found-in: "island and biome is jungle and within [[Thessan Isles]]"` shows in the inspector on the isles and nowhere else.
- Its range layer matches the jungle on the isles.
- Redrawing *Emberwood* updates the range within a second.
- `type = village and here(biome is jungle)` filters the map.

**This works** in the web build with the sample world (see "Checked" below). The native window was not run.

## What was built

| Part | Where | What it does |
|---|---|---|
| Shared parser | `packages/core/src/query.ts` | The filter language's lexer and boolean layer (`or`, `and`, juxtaposition, `not`, parentheses) are now exported as `lex`, `TokStream` and `parseBoolean`. The filter language and where-queries both use them; only the terms differ. Filters gain `here(…)` and `in-range [[Y]]` through a new `env` hook on the query context. |
| Where-queries | `packages/core/src/where.ts`, `compileWhere(src, vault)` | **Terms** (GEOGRAPHY.md §6.1):<br>• Attributes: `attr = v`, `!=`, `in (…)`, `attr is v` (taxonomy), `<`/`>` on numbers and ordered enums, `has attr`.<br>• Surface: `land`, `water`, `sea`, `lake`, `island`, `mainland`, `coast`.<br>• Lines: `river`, `road`.<br>• Places: `within [[X]]`, `within N of [[X]]`, `within N of coast`, `river`, `road`, `water` or `any (note filter)`, `on [[X]]`.<br>• Other: `range [[Y]]`, `ruled-by [[F]]`, `landmass = [[X]]`, `island-size < n`, `space = id`.<br>Distances can carry a unit (`40km`, `mi`, `ft`, `leagues`), converted to the space's units.<br>**Errors:** unknown attributes ("did you mean biome?"), a bare value ("did you mean biome is jungle?"), free text, a bare link, time words, and `season`, `month` and `cell` (not built yet). Unknown values are warnings. Compiled queries are cached per vault version. |
| Point test | `testWhere(q, locality)` | Tests a query against a resolved locality from 7a. Distances and nested spaces go through the locality and its parent chain. A cycle of `range [[…]]` terms matches nothing. |
| Regions | `whereRegion`, the `region()` of each node | Builds the area where a query holds, in a space at a time. Terms the data decides exactly are polygons. Attributes, surface, islands, rulers and landmasses are "painted" from the largest zone to the smallest, matching the resolver's most-specific rule. Buffers (`within N of`, coast, rivers) are circle unions. Everything else, or a buffer of over 1,500 circles, is **sampled** on a grid (1/256 of the space's extent), but only inside the area the exact parts allow: `and` computes its exact children first and samples the rest inside them. Sampled cells are merged and clipped to that area. Defaults count outside the zones. Nested spaces are always sampled. In a player vault a secret attribute holds nowhere. |
| Distributions | `distributionOf`, `matchHere`, `matchNote`, `rangeOf`, `rangeRegions` | `found-in` holds one query or a list of them. Each can start with an abundance (`[rare] …`, from the vocabulary's `abundance` list), and the note's `abundance` is the default. `not-found-in` subtracts. A note's own area shape is added, and dated `found-in@date` and `fc-date`/`fc-end` apply. `matchHere` gives the inspector everything found at a point, most abundant first, with the clause that matched. A **range** is split into abundance levels (each level excludes the ones above it) and reports its area, whether it was sampled, and the regions it touches. Ranges are cached per note, space and *interval between change dates* (scrubbing reuses them) until the vault changes. |
| Schemas | `schema.ts` | New field type **`where`** (`multiple: true` for a list). Enums can use `values-from: abundance` (or an attribute's taxonomy). A `locality: { section, group-by }` block names the inspector section that lists a type and how it's grouped. Starter types: **species** (kind, found-in, not-found-in, abundance; Life, grouped by kind), **resource** (Resources) and **hazard** (Hazards). |
| Hints | `Vault.whereHints` | `found-in`, `not-found-in` and other `where` fields: queries that don't compile, unknown attributes and values, and abundance prefixes outside the vocabulary. |
| Locality panel | `LocalityPanel.tsx` | **Life**, **Resources** and **Hazards** list what is found at the pin, grouped by `kind` ("animals", "plants"), each with its abundance and the clause that matched. **Show ranges** draws all of them. **Copy as query** offers checkboxes built from the locality (island, biome at the broader taxonomy level, the outermost region, and so on) and copies the query. |
| Where editor | `PropertiesForm.tsx` | A `where` field (or `found-in`/`not-found-in` on any note) gets one line per clause, with live errors (and where they are), warnings, completion (note titles after `[[`, an attribute's values after `is`/`=`, else terms; **Tab** accepts), and an "or…" line for another clause. Under `found-in` it shows the **range on this map** (area, the regions it touches with shares, the abundance levels, "partly sampled"), **Show range**, and **Pick from map**. Pick from map switches to the inspector; the next click opens "Add to *note* › found-in" with the query checkboxes, and one click adds the clause (one undo step). |
| Range layers | `LayersPanel.tsx` (`RangesPanel`), `MapEditor.tsx` | **Ranges ▾** next to Layers lists every note with a `found-in`. Checked ranges are drawn at the time cursor in their own colour; rarer levels are paler and dashed. The choice is kept per world. |

## Format notes

- `found-in: "island and biome is jungle and within [[Thessan Isles]]"`, or a list:
  ```yaml
  found-in:
    - "range [[Emberleaf]]"
    - "[uncommon] island and biome is forest"
  not-found-in: "geology = basalt"
  abundance: common
  ```
- **Quote clauses that start with `[`**: YAML reads `[rare] …` unquoted as a list. The sample generator had this bug and now quotes them.
- **Dated distributions** follow the usual rule (DESIGN.md §9.4). Once `found-in@1100` exists, the plain `found-in` is only the value at the present, so give the earlier range a date too: `found-in@0001: …`, `found-in@1100: …`.
- `river`, `road` and `on [[X]]` use the line's `buffer` if it has one, else the vocabulary's `coast-width`.
- `ruled-by [[F]]` asks the smallest containing region that has a ruler.
- `island-size` is in the space's square units.
- `here(…)` tests a note at its place, or at the label point of its shape, so `in-range [[Y]]` also matches area notes. Add `type = …` to keep only places.

## Sample world

`node scripts/make-sample-vault.mjs --force` now also adds:
- **Emberhollow**, a village in Emberwood on Merrow.
- `Life/`:
  - Emberleaf (the done-when query);
  - Isle macaque (`range [[Emberleaf]]`, or uncommon in plain island forest);
  - Greywood deer;
  - Fen lantern;
  - Reef wyrm (rare; its coast term is sampled);
  - Ash beetle (`not-found-in: geology = basalt`);
  - the resource Ember basalt, and the hazards Ashfall and Jungle fever.
- `GM/Ley moth.md`, which uses the secret `magic` attribute.
- The starter `species`, `resource` and `hazard` types.

## Checked

- **Core tests:** 80 pass. 7 are new, in `test/phase7b.test.ts`:
  - **Parsing:** errors and warnings with their messages; the filter language still parses the same.
  - **Point tests:** every term at known points, including the jungle gone after 1020 and `!=` where the attribute is unknown.
  - **Exact ranges:**
    - Emberleaf is the jungle minus a broadleaf grove (23,100), with no sampling; empty after the fire; cached between change dates.
    - `range [[…]]`, `ruled-by` and dated `found-in@` work; a cycle gives an empty range without hanging.
    - For five queries and 300 random points each, the point test and the exact region agree.
  - **Buffers and sampling:**
    - The ash beetle's ring between 20 and 50 is within 5% of π(50²−20²).
    - Abundance levels (common/rare) are correct.
    - A sampled query agrees with the point test at over 95% of grid points.
  - **Inspector and filters:** the Life list at a point and after the fire; `here(…)` and `in-range` in filters, with their errors; Copy as query rebuilds Emberleaf's own query.
  - **Players:** the GM-only species and a `magic > 3` species are gone, and resolved matches have no secret markers.
  - **Hints and speed:** hints for a typo and an unknown attribute. With 500 distributions, click to Life list takes **0.6 ms**; a range builds in under a second.
- **Typecheck:** core and desktop are clean.
- **The real sample world** (script):
  - Emberhollow at 1010: Emberleaf, Isle macaque and Jungle fever. At 1030 only the macaque is left (uncommon); Varn has none.
  - Every range is exact except the Ley moth (sampled, since `magic` combines by max). The slowest is the Reef wyrm at 191 ms.
  - `type = village and here(biome is jungle)` gives Emberhollow.
  - The player vault drops the Ley moth.
  - No hints.
- **In the browser** (web build with the sample world):
  - **Emberleaf:** the where editor shows "Range on this map: 301,372 km² · Thessan Isles 100%"; **Show range** tints Merrow's jungle. At 1030 the tint and Emberleaf are gone, and the macaque drops to uncommon.
  - **Inspect in the jungle:** Isle of Merrow, Doge Merrow, tropical-jungle from Emberwood. Life lists Emberleaf (common) and Isle macaque; Hazards lists Jungle fever. Copy as query gives `island and biome is jungle and within [[Thessan Isles]]`.
  - **Redrawing Emberwood** (dragging a point inward) cut the range at once, in the next frame; undone.
  - **Filter** `type = village and here(biome is jungle)`: 1 of 19 places shown, Emberhollow.
  - **Pick from map** on Fen lantern: one click on Merrow added the clause (written as a YAML list), and the range grew to 330,775 km²; undone.
  - **Clause editor:** completion offered `jungle` for `biome is jung`, and `biomes is jungle` showed "did you mean biome?".
  - **Player preview:** the Ranges list has 9 of the 10 notes, without the Ley moth.
  - No console errors after the final reload; a list-key warning seen during the check was fixed.

## Not done / left for later

- **Worker:** ranges are computed on the main thread, not in a web worker. With exact plans and the cache this is fast here (at most 191 ms in the sample world, under 1 ms from the cache), but a world full of sampled queries could stall the map for a moment.
- **Sampling quality:**
  - Sampled edges follow the grid: cells are merged, not traced with marching squares and smoothed.
  - The grid is a fixed 1/256 of the space's extent, rather than following the zoom.
  - Nested spaces are always sampled.
- **Editor:**
  - No mini-map preview beside the field; the stats line and Show range stand in for it.
  - No syntax highlighting.
- **Terms:** `season`, `month` and `cell` are errors for now (seasons are 7d).
- **Not yet supported:**
  - sightings (`seen-at`);
  - the `wb-range` block;
  - table columns of attributes (7c);
  - configurable `found-in` key names;
  - distances to notes in other spaces (only the locality's parent chain is tried).
- **Checks:** the Consistency panel doesn't yet list empty or near-total ranges or dependency cycles (cycles evaluate as empty). Bad queries show as hints on the note.
- **Distribution index:** queries aren't grouped by the attributes they test. Not needed at the target size (0.6 ms for 500).
- **Not run natively:** the Tauri build was not run.
