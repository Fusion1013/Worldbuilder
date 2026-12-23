# Phase 7c report: fields, rules and thematic layers

Date: 2026-12-24. Scope: 7c in [GEOGRAPHY.md §11](GEOGRAPHY.md#11-phasing): number fields, rules that work values out, the map coloured by the environment, area statistics, comparing points, table columns, range maps in notes, and an editor for the vocabulary.

**Built.** In Erathis, a height picture and a painted rainfall field give most of the western continent its biome through a rain and climate table. The inspector names the rule behind each value.

- **Checked by hand** in the web build, on a copy of Erathis: the layer by biome, height and number of kinds; its legend and options; comparing two points; an area; making a picture paintable, four brush strokes and undo; renaming a value; the Environment window; table columns; a range map and a dataview query in a note; exporting a map with its colours; the player preview.
- **Not checked by hand:** the layer over split panes, the smooth, roughen and erase brushes, painting inside one shape only, contour lines being switched off, the player window and the native window. The tests cover the brushes.

## What it does

- **Fields.** A note of the type `field` gives a number everywhere: elevation, rainfall, or any number attribute. Its `data` is a grayscale PNG (8 or 16 bits, with `range` for what black and white mean) or a field painted in the app. Where two overlap, the smaller one holds. `data` can change over time.
- **Field brush** (H in edit mode): raise, lower, set to, smooth, roughen and erase. *Make paintable* turns a picture into a painted copy, and *New field* starts an empty one. Each stroke is one undo step.
- **Rules** in `environment.yaml` give values where zones and fields say nothing: `when` a query holds, `set` values, or look them up in a table of one or two attributes. They run from the top, and the first one that gives a value holds. `override: true` puts a rule over zones and fields.
- **Environment layer** on the map bar: colour the map by any attribute, by how much is known, or by how many kinds are found there. Click a value in the legend to show only that. The names in the legend come with their share of the map, and pointing at the map says the value there.
- **Areas.** With Inspect, Shift+drag round an area: its size, land and water, coast, shares of terrain, biome and climate, average height, what is found there, and the places and people inside. Notes with an area show the same.
- **Compare.** Shift+click a second point to see both side by side.
- **Environment window** (*World ▾ › Environment…*): the values as a tree with their colours, who uses each, and *Rename everywhere*, which follows into notes, queries and rules as one undo step. Rules show how much of the map they decide, and what is wrong with them. Two ready-made sets: climate from latitude, and biome from rain and climate.
- **Notes and tables.** Places have an Environment section. Tables can show attributes where each note is (*Columns*, off at first; sorted and exported like the others). `wb-range` in a note draws where something is found. Dataview queries can ask `wb.here(row, "biome")`.
- **Export.** A map can be saved with the layer's colours and key.

## Good to know

- **What a rule or field decides has to be sampled.** Ranges that go by such an attribute follow a grid of cells instead of exact borders. The first one drawn takes about a second on Erathis; others at the same date reuse its points.
- Rules can't go by ranges, since a range can depend on rules.
- What players get is worked out without secrets: a rule that goes by a secret attribute gives them nothing.
- Editing the vocabulary keeps the comments and changes only the lines it has to.
- **Not built:** hover preview, several pins at once and *Send to player* (left from 7a), and a wizard for importing a heightmap. Put the picture in the vault and make a `field` note.

## Erathis

New: *Elevation of Erathis* (picture) and *Rainfall of Erathis* (painted) in `Places/Fields`, five rules, and the type `field`.

## Tests

`packages/core/test/phase7c.test.ts`: 18 tests. Checking on Erathis found four things, now fixed: the environment checks took 4 seconds after every edit (now 0.1, once editing pauses); a rename changed the spacing of every list in the file; Enter switched the Measure tool off instead of ending the line; and the legend lay under the edit tools.
