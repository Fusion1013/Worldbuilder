# Phase A0 report: calendar fixes

Date: 2026-12-22. Scope (from [ALMANAC.md §8](ALMANAC.md#a0-calendar-fixes)): stop the app losing calendar settings, and name the moon's phases by exact days.

**Built.**
- **Checked by hand** in the web build, on a temporary copy of Avasar: stepping through the days around a full moon, "full on" with a valid and an incomplete date, saving, and re-importing. The Avasar vault itself was not changed.
- **Not checked by hand:** the native window, and a calendar other than the default one. Tests cover the second.

## What it does

- **Saving a calendar** changes only what was edited. Keys the app doesn't know and comments stay, also inside months, leap days, eras and moons. An item keeps its extra keys when it is moved or renamed.
- **Re-import** takes the name, months, week, leap days, eras and moons from Calendarium. The epoch name, first year, day hours, short names, era abbreviations and everything else stay.
- **New, full and quarter moons last one day** in the time bar. Junon is full on 24 Sahr 1378, waxing gibbous the day before and waning gibbous the day after.
- **"Full on"** in a moon's row shows its next full moon. Typing another date moves the moon's cycle to fit.

## Fixed on the way

**Save after Re-import undid the import.** The dialog kept showing the calendar from before, so the next Save wrote it back. It now shows what the file says after each write. Re-import is off while there are unsaved changes, because it would have dropped them.

## Limits

- If a moon has no offset in Calendarium, its "full on" set here is kept. If it has one, Calendarium's wins at the next re-import.
- A month written with `length:` is changed to `days:` on the first save. Both are read.
- A moon renamed **and** moved in the same save loses its unknown keys.
- "Full on" sets one date. The moon's other full moons all move with it.

## Tests

8 new tests in `packages/core/test/phaseA0.test.ts`. All 412 core tests and 15 desktop tests pass, with both type checks.

One older speed test is close to its limit: "a 1,000-year run takes under 50 ms" (`phase10d.test.ts`, the population simulation) sometimes goes over when the whole suite runs at once. This phase doesn't touch that code.
