# Phase 10e report: trade, regions and extras

Date: 2026-12-21. Scope (from [POPULATION.md §15](POPULATION.md#15-phasing)): import caps from locality, traced import sources over routes; modifier notes with `affects`; regional capacity, rank-size and spacing checks; gravity migration within a region; variance, food security and Monte Carlo; cohort model and species; Sankey, tornado, benchmark, pyramid and `wb-population` blocks.

*Done when:* Aldor's region view shows its capacity, a blockade of Port Salen visibly starves the inland towns that depend on it, and the Monte Carlo band narrows when a weather-magic modifier is added.

**All pass.**
- **Core test:** all three are checked in one core test on the sample world.
- **Web build:** all three were checked at 1600×1000.
- **Not run:** the native window.

**Sample world.** Nothing inland traded through Port Salen: the Grey ends at Varn, 560 km away. So the sample world gains:
- **The Salen Way:** a road up from Port Salen.
- **Hollin and Tarrow:** two salt towns on it that import half their grain. Their `import-cap` lets salt pay for the carting, and their `capacity-km` hems them in.
- **The Blockade of Port Salen** (1037-04-10 to 1038-06-01, part of the Salt War), just before the existing siege.
- **A `wb-population` block** at the end of Hollin's note.

## What was built

### Settings (`population.yaml`)

| Block | What it sets |
|---|---|
| `defaults` | `exports`, `variance` (0.25, the harvest's year-to-year swing) and `storage` (2 months). They are also coefficients with explanations. |
| `modifiers` | `weather-magic` (variance ×0.4) and `royal-granaries` (storage +6). |
| `growth.famine` | 0.5: the share of a food shortfall the granaries can't cover that dies or leaves a year. |
| `event-effects.blockade` | Imports [0, duration], words blockade and embargo. |
| `trade` | Import caps by access: land 2 %, road 5 %, river 30 %, coast 50 %, port 60 %, major port 90 %. Costs a km: sea 1, river 5, road 20, land 40. Also `max-cost` 4000 (200 km by road), `snap-km` and `overland-km`. |
| `species` | Human, elf, dwarf, halfling and orc, each with kcal ×, growth ×, life expectancy and maturity. |
| `regions` | `market-spacing-km` 30, `market-above` 1000, `migration-rate` 1 %/yr and `rank-tolerance` 2. |

New note keys:
- `exports`, `import-cap`, `capacity-km`, `species: { human: 0.7, elf: 0.3 }` and `attract`.
- `provides-modifier` with `affects`, on any note.
- `port: true`, or the tag `port`; with the tag `major`, a major port.

### Core

**`population/trade.ts`**
- **Access:** each settlement's access comes from its tags and locality (coast, river, road), and sets its import cap. Importing more than the cap is a hint.
- **The network:** route notes and rivers link the settlements within `snap-km` of them, in order along the line. Overland links join settlements within `overland-km` of each other. Ports land the sea's grain.
- **The trace:** each importer takes its grain from the cheapest sources first (the sea at a port, or a settlement that exports), within `max-cost`.
- **Closed settlements:** a siege or blockade (an event whose imports effect is 0, at a settlement) closes it. It lands no sea grain and no trade passes through it.
- **Outputs:** `tradeFor` gives a settlement's sources, who depends on it, and what its land feeds alone, with imports as they arrive, and as asked. The network is cached per vault version, decade and set of closed settlements.

**`simulate.ts`**
- **K follows the imports that arrive.** K is the land's part plus the imports that actually come over the network on that day.
- **Hunger.** When K falls below the people, the **granaries** (a stock of `storage` months) run down first. Then `famine` × the shortfall die or leave each year. A hint names the cause ("Blockade of Port Salen cuts its imports").
- **Ceilings scale with cuts.** A ceiling set by the dated values (Varn above its land) now falls when events cut K.
- **Species.** Each people has its own natural increase (elves ×0.15) on shared land. The fit still meets every dated value, and the curve splits by species.
- **What-ifs.** `over` passes the calculator's what-ifs through, so the Timeline follows a modifier added on the Land tab.
- **Monte Carlo.** `runs` replays every fitted span with a harvest drawn each year from N(1, variance). The draws are seeded, so the same seed gives the same band. The band (10th to 90th percentile) pinches at each dated value. It also counts famine years per century.

**`model.ts`**
- `exports` adds to the grain the land must grow.
- **Modifier notes.** A note with `provides-modifier` and `affects` adds its modifier to every settlement its where-query matches, while its dates last. The source is "from Circle of Ash", and it is GM-only if the note is secret.
- **Appetite.** The species mix multiplies food energy (halflings ×1.25).

**`population/region.ts`**
- **Capacity:** the usable land is the share of the border that is land, times how good its terrain and biome are for fields (36×36 samples). Capacity is what that land feeds.
- **Settlements:** they come from their `region` link, or from lying inside the border. Each has its farmers, and the sum is checked against capacity.
- **Rank-size:** flagged settlements and a primate city.
- **Market spacing:** gaps wider than two days' round trip, with how many towns could fit, and overlaps closer than half a day.
- **Gravity migration:** each settlement's pull is room to grow, work (businesses per head), safety (−0.5 after a sack, siege or war in the last five years) and its own `attract`. People move toward a stronger pull in proportion to its size over distance squared.

**`population/extras.ts`**
- **`foodSecurity`:** the chance a year of a shortfall worse than 10 % and 30 %, given the variance, storage and imports (closed form).
- **`tornado`:** every coefficient moved ±20 %.
- **`foodFlow`:** the grain from fields and imports, through seed, losses and milling, to the town, the farmers and exports.
- **`benchmarkLadder`:** eight real settlements, plus the vault's four largest.
- **`pyramid`:** a stable age structure, c(a) ∝ l(a)·e^(−r·a). Survival is a Siler curve scaled to the species' life expectancy. It gives the share of adults and the fighting strength.

### The app

- **Region tab** (region notes): capacity, usable land, the settlements and their farmers, and the share of capacity used. Also a log-log rank-size chart with the rule's line, a settlements table with pull, the market-town gaps and overlaps, and migration flows.
- **Trade tab** (settlements): access, cap and the imports that arrive, what its land and imports feed, where its grain comes from (route and modes), who depends on it, and what is closed at the cursor.
- **Charts tab:** the Sankey, the tornado (land needed, or people fed) and the benchmark ladder.
- **Timeline:**
  - a *Monte Carlo band* switch (100 runs), with famine years per century;
  - *By species* stacked areas;
  - K now includes imports and their cuts;
  - **At the cursor:** people against food, food security, hunger now, and a population pyramid per species.
- **`wb-population` blocks** in reading views: a settlement card with people, hinterland, farmers, businesses, imports and the top trades. Its `note:` and `at:` lines are optional, and it stays plain code in Obsidian.

## Checked in the web build

- **Aldor, Region tab:**
  - It can feed about 57.9 million; its 5 settlements and their 272,000 farmers come to 0.7 % of that.
  - Varn is a primate city; Brannock and Millbrook are small for their ranks.
  - Three market-town gaps are named.
- **Hollin, Trade tab, in 1010:**
  - Its grain arrives by sea through Port Salen, then by road, at cost 1,698.
  - Its land feeds 3,035; with imports, 6,116.
  - Tarrow gets 45 % of its food through it.
- **Hollin, Timeline:**
  - The curve falls from about 5,200 to about 4,050 across the blockade and the siege.
  - K drops to its own land's 3,035, and the hint names the blockade.
  - At 1038: "Hungry now: about 656 people a year die or leave". A 10 % shortfall comes about one year in 3.
- **The Monte Carlo band:** adding *Weather magic* as a what-if on the Land tab narrowed the band's average width from 9.4 to 3.8 chart units.
- **Charts:** the Sankey, the tornado (yield and gross harvest matter most) and the ladder (Hollin between a market town and medieval York) all draw.
- **The `wb-population` card** renders in the Text view's preview.
- **Console:** no errors.

## Tests

`test/phase10e.test.ts` has 11 tests:
- the settings, with their errors;
- exports;
- access and caps;
- the trace up a road, with a blockade of the port, a siege of a town in the middle, and an exporter used before the sea;
- hunger, with granaries that soften it;
- modifier notes, by place and by date;
- species: appetite, a shrinking elf share, and dated values still met;
- Monte Carlo: the same band for the same seed, narrower with weather magic, and pinched at dated values;
- the region: membership, rank-size, primate city, overlap and gap, and migration toward a stronger pull;
- the extras;
- the done-when on the sample world.

There are 212 core tests, and `tsc` is clean for both packages.

## Left for later

- **The cohort model:** a full cohort projection (a Leslie matrix through time) is not built. The pyramid is the stable age structure of the curve's growth rate.
- **Gravity migration** is shown as flows at the cursor, not run into each settlement's curve. A region-wide simulation would have to give up meeting each settlement's own dated values.
- **Migration on the map:** the arrows on the map are not drawn yet.
- **`stack: max`** for modifiers is not built.
- **Neighbours' claims:** land that neighbours outside a region claim is not taken off its capacity.
- **Trade:** routes are traced over route and river notes, not over the terrain cost grid.
- **Unused settlements:** sea grain is unlimited at every open port, and exporters are the only other source. A settlement's spare land isn't offered.
- **Hollin and Tarrow:** their own land is limited with `capacity-km`. Ring contention between neighbours (10b) doesn't feed into K.
