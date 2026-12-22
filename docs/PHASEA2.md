# Phase A2 report: recurring events

Date: 2026-12-22. Scope (from [ALMANAC.md §8](ALMANAC.md#a2-recurring-events)): dates that repeat, on the timeline, on the map and in filters.

**Built**, except the notes for Avasar's festivals, which wait for [question 4](ALMANAC.md#121-open).
- **Checked by hand** in the web build on Erathis: the lane, the date picker with every Repeats choice and undo, the note panel, the time bar's tooltip, the map day by day through Midsun Fest in 1040 and 1041, and the filters.
- **Checked with a script**, in memory: a Festival of Remembrance note with Avasar's own calendar and Velmira. It takes place on 1–8 Verra each year, and is at Velmira on those days only. The vault itself wasn't changed.
- **Not checked by hand:** the native window, and Obsidian with Calendarium.

## What it does

- **Any note with a repeating `fc-date` recurs.** `"*-06-21"`, `"*-06-[1-8]"`, `"*-*-13"` and `"[1186-*]-02-01"` work, with `lasts: 5` for a festival that runs into the next month. A day that a year doesn't have is skipped.
- **The date picker** has Repeats (never, every year, every month), the number of days, and the next three dates.
- **The timeline** has a Recurring lane, closed at first, in place of "*n* repeating not shown". Eight years or less in view: every occurrence. Further out: "Midsun Fair · Every year, 1–5 Midsun Fest". Seasons colour the axis when a year is wider than 200 pixels.
- **The map** shows a repeating note only while it takes place, and always when Timeless. Places always stay, so a city can't vanish because of a repeating date.
- **The note panel** says "Every year, 1–5 Midsun Fest · next in 76 days". Click it to go there. The time bar's tooltip names what is on that day.
- **Filters:** `recurring`, and `occurring` for what takes place at the cursor's date.
- **Checks** lists dates that no year has, such as day 31 of a 30-day month.

**The examples** in Erathis: *Midsun Fair* (five days, every year) and *Starfall Vigil* (the leap day, so only 1036, 1040, 1044…).

## What Calendarium does

Read from its source on GitHub (`main`):

| | Calendarium |
|---|---|
| `[1186-*]` for years | Works: "every year starting 1186". So no `since` and `until` keys |
| `fc-end` on a repeating date | Ignored. Worldbuilder does the same, with a warning |
| `[8-1]` | Put in order. Same here, with a warning |
| Open range of days, `[5-*]` | A bug there uses the month's number as the end. Worldbuilder reads it correctly and warns |
| Month names in a range | Not read correctly. Worldbuilder reads them and warns |
| Month in `{year, month, day}` | Counted from 1 |

## Changed on the way

`{year: 1040, month: 3, day: 12}` was read as the *fourth* month. It is now the third, as in Calendarium. Notes with dates written this way move one month earlier. No note in Erathis or the Avasar vault does this.

## Limits

- An occurrence can't be dragged on the timeline; change the date in the note.
- The picker keeps a range within one month. For longer, add `lasts`.
- Conditions such as "the first full moon of spring" (`occurs:`) are phase A4.
- `any(…)` in a where-query refuses `occurring`, because ranges don't follow single days.
- An existing vault gets the type from **Add starter schemas** in the type editor. Repeating dates work without it.

## Tests

9 new tests in `packages/core/test/phaseA2.test.ts`: a table of patterns with expected days, 400 random patterns (every occurrence fits, and a split span gives the same list), the map rule, filters and warnings.

428 of 429 core tests and all 15 desktop tests pass, with both type checks. The one that fails is the speed test named in [PHASEA0.md](PHASEA0.md#tests), "a 1,000-year run takes under 50 ms". It passes when run alone. The same run takes 26–52 ms at the last commit and 25–53 ms now, so this phase didn't slow it down: the limit is too close to the normal time.
