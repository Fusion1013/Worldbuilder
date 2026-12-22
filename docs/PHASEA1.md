# Phase A1 report: seasons

Date: 2026-12-22. Scope (from [ALMANAC.md §8](ALMANAC.md#a1-seasons)): seasons in the calendar, and places and ranges that follow them.

**Built**, except Avasar's own seasons, which wait for [question 1](ALMANAC.md#121-open).
- **Checked by hand** in the web build on Erathis: stepping through the seasons and back, Timeless, playing at one year per second, Inspect, the season buttons on a note, and changing and undoing a season in Calendars.
- **Not checked by hand:** the native window, and a map with an equator across it. Tests cover the second.

## What it does

- **Calendars** have a Seasons table: name, colour, starting month and day. A season lasts until the next one starts. The year preview underlines each day in its season's colour.
- **Opposite seasons south of the equator** is a checkbox. It works on maps whose space has an `equator`.
- **Where-queries** know `season` and `month`: `season in (autumn, winter)`, `month = Highsun`. Names with spaces need quotes.
- **`seasons: [spring, summer]`** beside `found-in` limits the whole range to those seasons. In the note it is a row of buttons.
- **With no date set**, a range is everywhere the animal is found at some time of year. Each time of year is tried on its own, so `season = summer and season = winter` holds nowhere.
- **The time bar** names the season in the date's tooltip, and can step by season.
- **Inspect** shows the season beside the date.
- **Unknown season or month names** are pointed out on the note and in Checks, under History.

**The example.** The *Duskmere goose* in Erathis is in the Duskmere Fens in spring and summer (29,403 km²) and on the shores of the Thessan Isles in autumn and winter (176,515 km²). Timeless shows both.

## How ranges stay correct and quick

A range is now kept per answer to its season and month terms, also those reached through `range [[…]]`. It is worked out again when an answer changes, not every day. When playing at one year per second or faster, ranges show the whole year, because seasons would only flicker.

## Changed on the way

Moving a month up in Calendars left leap days pointing at the wrong month. Leap days and seasons now move with their month.

## Limits

- Seasons come from the world's default calendar. Other calendars can have them, but nothing uses them yet.
- Renaming a season doesn't change the notes that use its name. Checks lists them.
- A season with a start the app can't read is reported, and is removed from the file by the next save in Calendars. Leap days already worked this way.
- Existing vaults get the season buttons after adding `seasons: { type: enum, values-from: seasons, multiple: true }` to the type. The key itself works without it.

## Tests

8 new tests in `packages/core/test/phaseA1.test.ts`. The older test that expected `season` to be an error now expects the message for a calendar without seasons. All 420 core tests and 15 desktop tests pass, with both type checks. The speed test named in [PHASEA0.md](PHASEA0.md#tests) still goes over its limit now and then.
