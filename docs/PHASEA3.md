# Phase A3 report: the Almanac panel

Date: 2026-12-22. Scope (from [ALMANAC.md §8](ALMANAC.md#a3-the-almanac-panel)): a month in the world's own calendar, with its moons, seasons and what happens.

**Built.**
- **Checked by hand** in the web build on Erathis: clicking a day (the map follows), arrow keys into the next month, paging, typing a year, Midsun Fest, the Elven Count, adding a yearly event and undoing it, Show, the filter bar, a narrow and a wide panel, a reload, and the player preview.
- **Checked with a script:** Avasar's Scarnoc 1378, from a copy in memory. The week and the moons match the sketch in [ALMANAC.md §6.1](ALMANAC.md#61-the-almanac-panel).
- **Not checked by hand:** Avasar in the app itself, and the native window.

## What it does

Open it with **Window ▾ → Almanac**. It opens as a tab beside the map.

- **The month** has the calendar's own weekdays. Days outside the week (an intercalary month or leap day) get a dashed row of their own. A calendar without a week shows seven days to a row, with no names above.
- **Each day** shows its new, full and quarter moons, up to three notes, and its season as the line below. In a narrow panel the notes become coloured bars.
- **Clicking a day** sets the time cursor, so the map follows. Arrow keys do the same. Paging through months doesn't move the cursor; a button leads back to its date.
- **The chosen day** is beside the month: weekday, season, the date in the other calendars, every moon, and its notes.
- **The year** is a strip below, with seasons and marks. Click a month to open it.
- **Adding:** right-click a day, or use the buttons beside the month, for an event or a yearly event on that date.
- **Show** switches moons, festivals, planting and harvest, dated notes and sessions off or on. That and the chosen calendar are saved with the layout.
- **Notes with only a month or a year** are listed as "Some time in…", never on a day.

## Choices made while building

- An event or session longer than a month marks only its first and last day. Otherwise a war would fill every day for years.
- The filter bar applies, as on the map and timeline.
- Players don't see the panel, until [question 5](ALMANAC.md#121-open) is decided.
- Seasons and moons are the world's, whichever calendar is chosen.
- The year preview in Calendars now uses the same layout code.

## Limits

- Eclipses and "When is the next…?" are phase A4, influences phase A5.
- Dated property changes, such as a population from a certain day, aren't shown.
- New events go in the *History* folder unless changed in the dialog, as on the timeline.

## Speed

A month and its year together take about 0.2 ms with Avasar's 508 notes.

## Tests

7 new tests in `packages/core/test/phaseA3.test.ts`: weekdays above the right days over 37 years of an awkward calendar, calendars without a week, paging over months that don't exist, which notes land on which days, the year, two calendars side by side, and Erathis.

435 of 436 core tests and all 15 desktop tests pass, with both type checks. The one that fails is still the speed test explained in [PHASEA2.md](PHASEA2.md#tests).
