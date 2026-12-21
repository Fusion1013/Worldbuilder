# Phase 10b report: the hinterland on the map

Date: 2026-12-21. Scope (from [POPULATION.md §15](POPULATION.md#15-phasing)):

- **Rings:** circle rings with labels and walking limits, and a density mode.
- **Terrain:** terrain-aware rings over a cost grid, and shortfall display.
- **Neighbours and villages:** neighbour contention, and satellite village suggestions.
- **Map tool:** the Hinterland map tool and the "town here?" probe.

*Done when:* Greyford's rings draw in circle mode instantly and in terrain mode in under 150 ms, terrain rings stop at the sea and the Grey's banks stretch them, and keeping a suggested village opens the New note dialog filled in.

**All pass.**
- **Core tests:** the 150 ms limit on the sample world, the sea in a fixture world (no sample settlement is near a coast), and a river stretch in both the fixture and the sample world.
- **Web build:** each item was checked at 1600×1000.
- **Not run:** the native window.

## What was built

### Core (`packages/core/src/population/rings.ts`, map settings in `profile.ts`)

| Function | Does |
|---|---|
| `unitsPerKm` | Converts the space's units: km, m, mi, ft, yd, league. |
| `circleRings`, `circlePoly` | The model's rings with radii in space units, and a circle as a polygon. |
| `rasterPolys` | Scanline rasteriser for areas, even-odd so holes stay out. It replaced point-in-polygon per cell, which took Greyford from about 170 ms to about 30 ms. |
| `terrainRings` | Classifies a grid of at most 160 × 160 cells around the settlement. It finds travel cost by Dijkstra over 8 neighbours. Each use, in ring order, takes the usable share of the nearest cells. The grid grows up to twice when land runs out. |
| `ringModeFor` | `auto` → terrain when ≥ `terrain-coverage` (0.8) of the land within the circle hinterland gets its terrain or biome from a zone (open question 1). |
| `densityByUse` | People per km² on each use's land. |
| `suggestVillages`, `circleFarmCells` | Farthest-point picking on farmland beyond `walk-km`, kept `village-spacing-km` apart. Existing settlements count as already there. Rural people are shared by the farmland nearest each place and rounded to 10. |
| `contentions`, `lensArea`, `settlementsNear` | Placed settlements whose circle hinterlands overlap, with the lens area and its polygon. |

**Terrain cells:**
- **Water:** a cell is water when a water zone covers it, or when the world has landmasses and the cell is on none of them.
- **Terrain and biome:** they come from the most specific zone, since smaller zones are drawn over larger ones.
- **Land rules:** each value walks up the taxonomy to the nearest `land:` entry. A cell takes the smaller usable share and the larger cost of its terrain and its biome.
- **Rivers and roads:** they make a cheaper corridor (`width-km`, `cost`). Water can't be crossed or used.

**New `map:` block in `population.yaml`:**
- **Settings:** `rings` (auto, circles or terrain), `terrain-coverage`, `walk-km`, `market-km`, `village-spacing-km`, `rivers`, `roads`.
- **Land table:** `land:` gives per terrain or biome the shares `settle`, `arable`, `pasture` and `woodland`, plus `cost`.
- **Sample world:** its file was regenerated from the starter.

### Desktop

- **Hinterland button:** a **🌾 Hinterland** button sits on the map tools bar. It is hidden in the player preview and draws `calc/HinterlandOverlay.tsx`.
  - **Circle mode:** 72-gon rings with labels (use · area · radius).
  - **Terrain mode:** one canvas image of the filled grid, where each cell's opacity follows how much of it is used.
  - **Extras:** dashed walking (4.5 km) and market (12 km) limits, red contention lenses, and ◌ ghost villages.
- **The card:**
  - **Display:** mode buttons with the reason for the mode (`auto: terrain, 100 % of the land described by zones · 33 ms`), Land use or Density, and a legend with area and reach.
  - **Problems:** a shortfall line, or "on water" when the point is at sea.
  - **Controls:** toggles, the neighbour list, and villages, each with **Keep**.
  - **Buttons:** Open in calculator and Zoom to it.
  - **Saved settings:** mode, view and toggles are kept per world in local storage.
- **Clicks:**
  - **On a settlement:** shows its rings.
  - **Anywhere else:** starts a "town here?" probe with an editable population and **Keep as a new village/town/city**.
  - **How:** clicks use Leaflet's `preclick`, so a click inside a region's area probes too.
- **Show on map:** opens the rings from the calculator (**🌾 Show on map**) and from the note's Population section (**🌾 Rings on map**).
- **Keep:** opens the New note dialog with type `village`, folder `Places`, the coordinates and `population`.

## Checks in the web build (sample world, cursor 2 Deepwinter 1010 AE)

- **Greyford, terrain (auto, 100 % covered):**
  - **Speed:** drawn in 33 ms.
  - **Land:** arable 558 km² out to 30.7 km, stretched along the Grey and the Salt Road and stopped by the Greywood.
  - **Villages:** 15 suggested, with 4,770 farmers within walking distance.
- **Greyford, circles:** drawn at once; arable to 13.4 km. Density view: built-up 15,000/km², farm rings 56/km².
- **Keep on a village:** the dialog opened at 1472.49, 1151.95 as a village in Places. Creating it wrote `population: 810` and the coordinates. The card then showed the new village (farming mode), and Undo removed it.
- **Probe:** at sea it says the point is on water. In the Marches, 2,500 people need arable land out to 6.2 km.
- **Console:** no errors.

## Tests

`test/phase10b.test.ts` has 12 tests, for 184 core tests in all, all passing:
- **Parsing:** settings parse with errors, and the sample file equals the starter.
- **Basics:** units, lens area, the rasteriser against point-in-polygon, and circle radii.
- **Terrain:** rings stop at the sea while circles would cross it; at sea is flagged; a river stretches the rings; mountains farm less; running out of land is a shortfall.
- **Modes:** auto picks circles where zones don't describe the land.
- **Villages and neighbours:** villages lie beyond the walking limit, are spaced apart and share the farmers; contention is found.
- **Density:** checked by use.
- **Sample world:** Greyford under 150 ms and stretched.

`phase10a`'s modifier test now inserts its modifiers into the `modifiers:` block, because the starter file ends with `map:`.

## Left for later

- **Worker:** the cost grid runs on the main thread, about 30–45 ms. A worker can wait until a map needs one.
- **Contention:** it uses circles, not terrain grids.
- **Regions:** a region's whole shape still counts as usable land. The terrain grid could take its place in the calculator.
