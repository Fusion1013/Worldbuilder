# Phase 7d report: encounters, travel and hexes

Date: 2026-12-24. Scope: 7d in [GEOGRAPHY.md §11](GEOGRAPHY.md#11-phasing): encounter tables, travel over terrain, hexes, descriptions of a place, and checks. The seasons of this phase were built earlier. This completes the roadmap of the geography system.

**Built.** In Erathis, click the coast of the Isle of Merrow on a summer night in 1019 and roll: smugglers, pickers, lights between the trunks or a macaque, never the wyrm that only comes by day.

- **Checked by hand** in the web build, on a copy of Erathis: 40 rolls there, a trip by all four ways of travelling, a suggested route, a hex note, the hex key as Markdown and CSV, describing a place, adding a roll to a session note, *New note here*, keeping a route, the Environment checks tab with an impossible journey and a coral found nowhere, and that players see no encounters.
- **Not checked by hand:** placeholders in templates and the native window. The tests cover the placeholders, and the 4-day route of the phase's goal; in Erathis the trips tried took 8 to 55 days.

## What it does

- **Encounter tables.** A note of the type `encounter-table` holds a table with the columns Weight, Encounter, Where and When. `applies` says where the whole table holds, `die` which die to show, and `wildlife: true` adds what is found there. In *When*, "night, summer" means a summer night.
- **Rolling** is in the inspector, for the GM only: by day or night, with dice in the text rolled too, the last rolls kept, and a button that adds one to a session note.
- **Travel.** The Measure tool asks how you travel and says how long it takes and over what: "14 days: 8.5 in hills, 5.2 on road". It names ground there is no way through. *Suggest a route* finds the quickest way, and *Keep as a route* writes it as a note. Speeds and costs are under `travel` in `environment.yaml`.
- **Hexes.** On a map with a grid, the inspector shows the hex: its land, notes and places. *Make a note for this hex* writes one. *Export map › Hex key* saves a table of all of them, as the GM or the players know them.
- **Describe this place** writes a few sentences about a point. New notes made there start with them, and templates can use `{{describe}}`, `{{biome}}`, `{{nearest}}` and the like. `describe` in `environment.yaml` replaces the wording.
- **Checks › Environment:** cities in the water, notes that say something else than the map, plants and animals found nowhere or almost everywhere, journeys too fast for their route, and encounter tables that can't be read. Each can be dismissed.

## Good to know

- Suggested routes go from cell to cell on a grid, so they are a proposal, not the shortest line. Roads make them faster; rivers don't slow them down.
- By ship, a river counts as water only where the line follows it.
- A grid on a map is `hex-flat`, `hex-pointy` or `square`.
- Encounter tables never reach the player vault, wherever they are kept.
- **Not built:** recorded sightings (`seen-at`), and rolling for a whole journey.

## Erathis

New: *Encounters on Merrow*, travel speeds and costs, 50 km hexes on *The Marches - Region map*, and the type `encounter-table`.

## Tests

`packages/core/test/phase7d.test.ts`: 8 tests.
