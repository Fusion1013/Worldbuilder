# Phase 10a report: Population core model and panel

Date: 2026-12-21. Scope (from [POPULATION.md §15](POPULATION.md#15-phasing)):

- **The world profile:** `_worldbuilder/calc/population.yaml` with a starter profile, presets, diets, crops, rotations and tech tiers, read with errors reported rather than thrown.
- **The model:** coefficient resolution with a source on every value; demand, supply, land and the farmers fixed point; land → population; explanation trees.
- **The UI:** the Calculators view with basic and advanced inputs; a Population section on settlement notes.
- **Modifiers:** from the note and the profile.

*Done when:*
- **Appendix A:** opening Greyford (17,000) with the *High medieval* preset shows the land figures of [Appendix A](POPULATION.md#appendix-a-greyford-worked-through) within 1 %.
- **Explanations:** every number opens its formula.
- **Modifiers:** adding `modifiers: [druidic-blessing]` to the note updates the figures at once.

**All pass.** The first is a core test (Appendix A within 1 %) and is also checked in the web build with the sample world. The other two were checked in the web build at 1600×1000. The native window was not run.

## What was built

### Core (`packages/core/src/population/`)

| File | Does |
|---|---|
| `profile.ts` | `parsePopulationProfile(text)` reads the profile, or the in-memory starter when there is no file. `STARTER_POPULATION` is the starter text. `parseModOp` reads modifier changes: `×1.5`, `+0.1`, `-0.1`, `"=3"`, `"max 0.2"`, `"min 1"`. |
| `model.ts` | `COEFFS` lists the 20 numeric coefficients with label, unit, group and help. `noteInputs(vault, note, t)` reads a note's flat keys at the time cursor. `resolveCoefficients(profile, inputs, overrides)` resolves every coefficient with its source. `landNeeded(c, population, mode?)` computes population → land, and `capacityOf(c, ha)` computes land → population. `populationFor`, `populationKind` and `populationNotes` connect the model to the vault. `haPerSquareUnit` and `formatHa` convert and format areas. |

- **Resolution order:** built-in → profile `defaults` → tech tier → note → what-if. A name chosen at some level (`diet`, `rotation`, `crop`/`crops`) supplies its values at that same level. At the same level, a value written out beats one looked up from a name. For example, a note's `kcal: 2500` beats the `diet` it also names, while that diet still supplies the grain share.
- **Modifiers:** they apply per coefficient in a fixed order: additions, then multipliers, then caps, then sets. Each step is kept with its source. Secret modifiers are flagged all the way into the explanation.
- **The farmers fixed point (§4.5):**
  - **Modes:** `with-farmers`, `town` and `farming` (everyone farms). `auto` chooses `farming` for a size of hamlet or village, or for fewer than `village-below` people (1,000).
  - **Unfeedable farms:** when a family's surplus is zero or less, the result says so (`feasible: false`) instead of dividing by it.
- **Land → population:** every land use grows in step with the population, so the capacity is the area divided by the land one person needs. `auto` mode is resolved again at the population it finds.
- **Schema `calc` block:** `calc: { population: { kind: settlement } }` is parsed and inherited through `extends` (`SchemaSet.calcOf`). A note without one still counts as a settlement if it has a numeric `population`.
- **The vault:** `vault.population` holds the parsed profile and is reloaded with the other world files.

### Desktop

- **The view:**
  - **Opening it:** a **Calc** view button sits next to Text. The left column lists the calculators: Population, plus three greyed placeholders marked *later*.
  - **Layout:** a TimeBar sits under the view, since every input can be dated. In the player preview the view shows only a "for the GM" message, as decided in question 6.
  - **Subject picker:** it lists settlements and regions, and follows the app's selected note both ways, so the note panel on the right shows the subject.
  - **Direction:** *Population → land* or *Land → population*. A region opens in the second direction, using its shape's area at the cursor, converted from the space's units.
- **Inputs:**
  - **Basic:** population, tech tier, crop, rotation, diet, hinterland mode, a yield slider, and modifier chips. Each shows a source badge: profile, tech, note, what-if or modifier.
  - **Advanced:** *Show every coefficient* lists all 20 in groups. Each row has an input; a *Save* button that writes the flat key to the note, shown for a what-if; and a *Reset* button that removes the note's own key.
- **What-ifs:** edits stay what-ifs until *Save to ⟨note⟩* writes them all as one undo step. *Discard* drops them.
- **Results:**
  - **Cards:** hinterland, arable, farming population, urban share against its plausible band, and field labor for villages.
  - **Below the cards:** the hints; a land-use table with area, share and outer radius; and a ring diagram drawn to scale (circles; the map overlay comes in 10b).
  - **Explanations:** clicking any number opens its explanation tree below, with the formula, inputs and source of each value.
- **Note panel:** a folded **Population** section on settlement notes shows the key figures and the first hints, with an *Open calculator* button.

### Sample world

- `_worldbuilder/calc/population.yaml`: the starter profile. A test checks that it matches `STARTER_POPULATION`.
- `types/city.yaml`: `calc: { population: { kind: settlement } }`, inherited by town, village and capital.
- `types/region.yaml`: `calc: { population: { kind: region } }`.

## Numbers

| Greyford, 17,000, High medieval | Appendix A | Model |
|---|---|---|
| Grain per person | 240 kg | 239.4 kg |
| Net grain per ha of arable | 294 kg | 294.0 kg |
| Farming population | about 36,200 | 35,900 |
| Arable | 434 km² | 430.8 km² |
| Outer radius | 16.6 km | 16.57 km |
| With druidic blessing: arable / radius | 141 km² / 10.3 km | 140.6 km² / 10.25 km |

The appendix rounds grain per person to 240 kg, so the model comes out slightly lower. All differences are under 1 %.

## Tests

172 core tests pass, 16 of them new in `test/phase10a.test.ts`:

- **Parsing:** the starter profile and the shipped file; every form of modifier change; profile errors.
- **Appendix A:** with and without the blessing.
- **Modes:** the three hinterland modes, and farms that can't feed anyone.
- **Resolution:** the order of levels and name lookups, hints for unknown names, and the order modifiers combine in, including a secret one.
- **Land → population:** it round-trips.
- **Properties (fast-check):** more yield never needs more land; more people never need less land; land → population → land returns the same area.
- **Explanations:** every node has a formula or a source.
- **Sample world:** Greyford's inputs at the time cursor (24,000 in 1036), and dated overrides and modifiers on a note.

## Decisions made while building

- **A bare number in a modifier adds.** YAML reads `+0.1` and `-0.1` as plain numbers, so a number can't mean "set". Setting needs `"=3"`. The starter file's comment says so.
- **Explanations use calories underneath, kilograms on screen.** Crops with different energy can then be mixed. With several crops, net grain is shown as the sum of each crop's kilograms weighted by its share.
- **Interpolated populations are rounded to whole people.** For example, Greyford is 22,017 in 1010.
- **For a region, the headline is everyone the land feeds,** with the town share below it. The "walk to the fields" hint is left out for regions, since it applies to one settlement.

## Left for later

- **Usable land.** A region's whole shape counts as usable land, and the panel says so. Leaving out water and mountains needs the terrain-aware cost grid (10b).
- **Modifier notes.** Notes with `provides-modifier` and `affects` aren't read yet (10e), and neither are modifiers from locality rules.
- **`stack: max`.** It isn't implemented: two modifiers on the same coefficient always combine.
- **Diet groups beyond grain.** These are fish, dairy and the like. They count only through the pasture ratio, and fish and magic food sources come with trade (10e).
- **The ring overlay on the map,** density mode, walking limits and satellite villages (10b).
