# Phase A6 report: planets and seasonal zones

Date: 2026-12-23. Scope (from [ALMANAC.md §8](ALMANAC.md#a6-planets-and-seasonal-zones-optional)): planets in the calendar, and zones whose values change with the season.

**Built.** This is the last phase of the almanac plan.
- **Checked by hand** in the web build on Erathis: adding a planet from two distances, moving it to a date, saving it, the almanac and the time bar's tooltip; filling in the season table, the Locality panel in autumn and in winter, and a zone in the player preview.
- **Checked with tests:** conditions on planets, ranges by season, both sides of the equator, dated blocks, mistakes, the usual weather and what players get.
- **Not checked by hand:** Avasar in the app, the separate player window, and the native window.

## Planets

```yaml
planets:
  - { name: Gaia, returns: 1485.2, shift: 100, note: "[[Cosmology Overview#Gaia (1.2 AU)]]" }
```

- `returns` is the days between two times the planet is at its brightest. `shift` is the days from day 0 to the middle of one. Halfway between, the planet is behind the sun.
- **Calendars → Planets** edits them. **brightest on** takes a date. **From its distance, and note** works out `returns` from this world's and the planet's distance from the sun. The distances aren't saved.
- **Conditions:** `planet Gaia = brightest`, `= hidden` and `= visible` (any day it isn't hidden). They work in `occurs`, in influences and in **When is the next…?**
- **The Almanac** marks the middle day of each, and lists every planet for the chosen day, with a switch under **Show**.

## Zones by season

```yaml
seasonal:
  winter:
    terrain: ice
weather:
  winter: Hard frost, the pools freeze
```

- A season's values replace the zone's plain ones while it lasts. What isn't listed stays as it is.
- **By season** in a zone's properties is a table: a row per season, a column for each attribute the zone gives, and one for the weather.
- The Locality panel, where-queries, ranges and filters follow the season. South of the equator they use the season there.
- **The usual weather** shows in the Locality panel. It can also be one text for the whole year, or a table in the note under a heading with "weather" in it, with the season in the first column.
- A season the calendar doesn't have, an unknown value, or an attribute the zone doesn't give is reported on the note and in Checks.
- Players don't get GM-only properties inside the block, and links to hidden notes are replaced.

## Choices made while building

- **Brightest and hidden each last a twelfth of the planet's time,** and at least a day: 124 days for Gaia. The plan gave no length.
- **The same rule for inner and outer planets.** A planet nearer the sun than the world really goes out of sight twice each time. Here it does so once.
- **People don't come and go with the seasons.** The land that feeds a region, and the services of a town, use the zone's plain values.
- **With no date set,** a place shows its plain values, but a range covers everywhere the note is found at some time of year.
- **Before the first dated block** (`seasonal@1100`), the plain one holds. Other properties are unknown before their first date.

## Example data

Erathis has a planet, Vael, and Duskmere Fens freeze in winter.

## Added to Avasar

The five planets are in `_worldbuilder/calendars/avasar.yaml`, each linked to its heading. Added on 2026-12-23, with the author's agreement. The numbers come from the distances in *Cosmology Overview* and a year of 653 days:

| Planet | Distance (AU) | Returns every (days) |
|---|---|---|
| Aurius & Sahti | 0.76 | 351.8 |
| Gaia | 1.2 | 1,485.2 |
| Epistos | 7.69 | 716.6 |
| Yomi | 28.33 | 661.3 |
| Delir | 39.33 | 658.0 |

The lore doesn't say when any of them is at its brightest, so all five are brightest on day 0 until a date is given. Seasonal zones wait for [question 1](ALMANAC.md#121-open): which months Avasar's seasons are.
