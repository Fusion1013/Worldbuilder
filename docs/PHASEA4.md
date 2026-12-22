# Phase A4 report: eclipses, conditions and search

Date: 2026-12-22. Scope (from [ALMANAC.md §8](ALMANAC.md#a4-eclipses-conditions-and-search)): eclipses from how often they happen, eclipses placed by notes, conditions on a day, and "When is the next…?".

**Built.**
- **Checked by hand** in the web build on Erathis: the search (next, previous, in a season, a typing mistake, a condition that never holds), placing an eclipse from a day, choosing its day when only the year is known, an eclipse on the wrong day, the eclipse settings in Calendars, fitting one to a date, a note on a moon, a note with `occurs`, and the `dated(…)` filter. Every test edit was undone.
- **Checked with a script:** Avasar's vault, from a copy in memory with the settings proposed below. The Taundor Cataclysm shows as a Shattered Eclipse on whichever day is chosen, with no computed eclipse beside it.
- **Not checked by hand:** Avasar in the app itself, the player preview, and the native window.

## Does it match Avasar's lore?

| Eclipse | Wanted | Over 2,000 years |
|---|---|---|
| Solar, total | every 2 years | 2.00 |
| Solar, only partial | every 0.4 years | 0.40 |
| Lunar, total | every 5 years | 4.98 |
| Lunar, only partial | every year | 1.00 |
| Double (Sovereign) | every 30 years | 29.9 |

With a total lunar eclipse fitted to 35 Zermid 1167, the next one after the start of 1378 is on 24 Scarnoc 1378, and the next total solar one on 26 Hurise 1379. Those are the dates the plan predicted. "Total lunar eclipse in winter" took 1.3 ms.

## What it does

- **Calendars → a moon → Eclipses and note.** Set how many years there are between eclipses, or write "3 a year". The rate the settings really give is shown beside it. **Fit** moves the pattern so that one falls on a chosen date. Double eclipses are listed below the moons. Rates that can't be met are shown as errors.
- **Placed eclipses.** An event with `sky: total lunar` (or any name, such as `sky: Shattered Eclipse`) replaces the computed eclipse of that moon within a day. `sky-moon` says which moon. If the note gives only a year or month, it lists the possible days to choose from. Right-click a day in the Almanac for **Place an eclipse here**.
- **When is the next…?** in the Almanac. Choose from the world's own eclipses, moons, seasons and repeating events, or type a condition. It shows the first answer and five more, forwards or backwards. **Make this a repeating event** turns the condition into a note.
- **`occurs`** on a note: it takes place whenever the condition holds. `lasts: 3` gives it three days from each start.
- **`dated(season = winter)`** in the filter bar finds notes whose own date fits.
- **Eclipses** also show on the Almanac's days and year strip (with a switch under Show), and in the tooltip of the time bar's date.
- **Checks** lists placed eclipses without a matching moon, and conditions that never hold. A condition that can't be read shows its error on the note.

### Conditions

| Condition | Holds |
|---|---|
| `season = winter`, `month in (Verra, Zermid)`, `day <= 8`, `weekday = Gadar` | on those days |
| `phase Junon = full` | on the one day it is full |
| `eclipse`, `eclipse = total-lunar`, `eclipse = "Shattered Eclipse"` | on the day of one |
| `on [[Festival of Remembrance]]` | while that note takes place |
| `within 3 days of (phase Junon = full)` | also `after` and `before`, which leave out the day itself |

They combine with `and`, `or`, `not` and brackets.

## Choices made while building

- `sky: lunar` or `sky: solar` alone means a total one.
- A double eclipse also counts as a total solar eclipse, in searches and in the measured rate.
- `occurs` is ignored, with a warning, on a note that also has a date.
- `dated(…)` needs the whole of a note's date to fit. A date with only a month can match a season. A year alone never matches.
- For players, a condition that names a hidden note is removed whole, and so is a moon's link to one.
- Seasons in conditions are those north of the equator.

## Limits

- Rare double eclipses are approximate. Erathis asks for one every 100 years and gets one every 114.
- Fitting works for one date per moon. Other known eclipses are placed by notes.
- A search stops after 5,000 years.
- Renaming a note outside the app doesn't change a link in a moon's `note`.

## Added to Avasar

In `_worldbuilder/calendars/avasar.yaml`:

```yaml
moons:
  - { name: Junon, cycle: 81.642, color: "#ffffff", note: "[[Cosmology Overview#Junon]]", eclipses: { solar: { partial: 0.4, total: 2 }, lunar: { partial: 1, total: 5 }, nodes: 18.6 } }
  - { name: Brudash, cycle: 40.821, color: "#858585", note: "[[Cosmology Overview#Brudash]]", eclipses: { nodes: 7.3 } }
double-eclipses:
  - { name: Sovereign Eclipse, moons: [ Junon, Brudash ], every: 30 }
```

And on *Taundor Cataclysm*: `sky: Shattered Eclipse` and `sky-moon: Junon`. Both were added on 2026-12-22, with the author's agreement. The note's date is still only a year, so it lists the full and new moons of 1167 to choose from.

## Speed

On Erathis (295 notes) a month takes 0.3 ms, and a search that tries every day of 5,000 years takes 19 ms. On Avasar, with a longer year, the slowest search tried took 0.23 seconds for 5,000 years each way. `scripts/bench-index.ts` now measures both.

## Tests

13 new tests in `packages/core/test/phaseA4.test.ts`: the rates for Avasar, an Earth-like moon and unrelated cycles; the same result for any span; fitting to every new and full moon of a year; impossible settings; saving and re-importing; placed eclipses; every condition compared day by day with the calendar, in both directions; errors and loops; `occurs`; `dated(…)`; and a search for hidden names in what players get.

448 of 449 core tests and all 15 desktop tests pass, with both type checks. The one that fails is still the speed test explained in [PHASEA2.md](PHASEA2.md#tests).
