# Phase 3 report: Time foundation

Date: 2026-12-14. Scope (from [DESIGN.md §15](DESIGN.md#15-roadmap)):
- Calendars, with an editor and Calendarium import.
- `fc-*` dates, including partial and approximate dates.
- Temporal properties with the history popover.
- The time engine and an interval index.
- A time bar on every map, with notes appearing and disappearing.
- A timeline view with editing and sync groups.
- History types with pin, band, change-marker and simple path renderers.
- Time-aware filters and Dataview rendering.
- Session notes, with the "played through" band and the Last session bookmark.

*Done when:* a user can scrub the world map through 500 years and watch cities appear, rulers change and events pulse, with the timeline in sync. **This works** in the web build with the sample world (see "Checked" below).

## What was built

| Part | Where | What it does |
|---|---|---|
| Calendars | `packages/core/src/calendar.ts` | Months (intercalary, every N years), leap days with Calendarium's rules, weekdays that skip intercalary days, eras, moons. Reads and writes `_worldbuilder/calendars/*.yaml`, keeping comments. Converts Calendarium calendars. Gregorian matches JavaScript dates. |
| Dates and time engine | `packages/core/src/time.ts` | `CalendarSet` (the default calendar, others lined up with `aligns`), date parsing with year/month/day precision and `c.` approximations, durations (`1y`, `6m`). `TimeEngine`: a note's span, existence and fade at a date, dated values (`key@date`, step or linear), places and links at a date, sessions, journeys. `SpanIndex` for fast "what's active" queries. |
| Time queries | `packages/core/src/query.ts` | `active`, `between A and B`, `during [[X]]`, `before D`, `after D`. When the cursor is on a date, property terms (`ruler = [[Isra]]`, `population > 10000`) use the value in force then. |
| Dataview | `packages/core/src/dataview.ts` | A subset of DQL: LIST, TABLE and TASK, with FROM, WHERE, SORT, GROUP BY and LIMIT, and the common functions. Results show under each ```dataview block in the note editor. DataviewJS is never run. |
| Vault | `packages/core/src/vault.ts` | Loads calendars, `default-calendar`, `present` and `bookmarks` from the config, and Calendarium's settings. Gives `placedAt(space, t)`, bookmarks (Present, Last session, your own), and warns when an imported calendar changed in Calendarium. |
| Time bar | `apps/desktop/src/TimeBar.tsx` | Under the map. Step by day, month, year, 10 or 100 years, or to the next event. Play at 1 day/s to 50 years/s. Type any date. Timeless, Present, bookmarks. A Window menu sets how long events stay on the map. Sync group. A mini timeline with event density that you can drag to scrub. |
| Map at a date | `MapView.tsx` | Draws what exists at the cursor. Notes fade in and out. Events pulse when the cursor reaches them. Markers are sized by the population at that date. Links come from the values in force. Journeys follow their stops with the travelers moving along them. The party's route follows the sessions. Treaties flash the places they change. Dragging a place writes the dated coordinates in force, if any. |
| Timeline | `Timeline.tsx` | Lanes by type, region, faction, parent event, a property, or character lifelines (with the events each character took part in). Fuzzy ends for partial dates, hatching for approximate ones, arrows for open ends. Eras and reigns as bands; dated changes as ticks; "played through" shading. Drag a bar to move it, drag an end to resize, drag on an empty lane to create a note. Uses the same filter as the map. |
| Note panel | `PropertiesForm.tsx`, `NotePanel.tsx` | `key@date` rows fold into a ⏱ history popover where you can add, re-date, change or delete values; each edit is one undo step. Under a dated field: the value at the cursor. Under a date: the date in words, an error if it's invalid, and a fix for bare numbers. A Timeline section lists the note's span, its changes and the history it takes part in; click a date to jump there. |
| Calendar editor | `CalendarEditor.tsx` | Edit months, weekdays, leap days, eras and moons, with a live preview of any year. Add a Gregorian or blank calendar. Choose the default. Import from Calendarium, and re-import when the Calendarium version changed. |
| Sessions | `App.tsx` | **New session** on the timeline makes the next numbered session note from `Templates/Session.md`, played today, starting where the last one ended in-world. |
| Time filter | `FilterBar.tsx` | A Time chip: "only what exists at the time cursor", or a from/to span. |
| Sample world | `scripts/make-sample-vault.mjs` | 119 notes over about 500 years. Two calendars: Imperial Reckoning, a 335-day year with a festival week, and the Elven Count, lined up with it. Cities founded over the centuries. Rulers and populations that change over time. 60 local events. The Salt War with three battles. A treaty. Two reigns. Isra's Exile, a journey with six stops. Six sessions, one of them a flashback. Two notes with Dataview tables. |

## Format notes

```yaml
fc-date: "1037-03-12"      # year-month-day; month numbers count intercalary months
fc-end: "1039-08"          # partial: the whole month
date-precision: approximate
population@0900: 46000     # dated values: the latest one on or before the cursor applies
ruler@1012-01-20: "[[Queen Isra]]"
stops: [ "[[Varn]] @ 1009-02-10", "[[Kestrel Hold]]", "[[Thessa]] @ 1011-03" ]
```

- **Dates are written quoted**, so Obsidian keeps them as text and Calendarium reads them. A bare number (`fc-date: 1040`) means a repeating date to Calendarium, so the form offers to quote it.
- **Before the first dated value**, a property is unknown. With no dated values at all, the plain value applies at every date. Timeless views always show the plain value.
- Calendars live in `_worldbuilder/calendars/`. Worldbuilder doesn't write to Calendarium's settings; it imports a copy and tells you when the original changes.

## Checked

- **Core:** 48 tests pass (11 for Phase 3), and `tsc` is clean for core and desktop. `cargo test` passes (7 tests) and `vite build` succeeds. Calendar arithmetic is checked against JavaScript dates for Gregorian.
- **Sample data:** loads with no time errors. Varn in 600 / 700 / 900 / 1037 AE: ruled by Aldric / House Aldor / Odran / Isra, population 3,884 / 12,000 / 46,000 / 84,000 (linear).
- **Browser** (web build, sample world):
  - **Scrubbing:** at 600 AE, 7 of 16 places are shown; at 1010, 15. Playing at 50 years/s from the start, cities appear one by one.
  - **Note panel:** follows the cursor ("On 14 Frostmere 586 AE: Aldric the Founder").
  - **Timeline:** its cursor stays in sync with the map.
  - **Map at 1010-09:** Isra's Exile is drawn from Varn through Kestrel Hold and Duskmere toward Port Salen. The party's route and the "+N off-map" link counts appear.
  - **History popover:** adding `ruler@1010-02` wrote the file, highlighted it as the value in force, and undid cleanly.
  - **Timeline drag:** moving a battle wrote `fc-date: "0996-10-25"` at day precision, and undid cleanly.
  - **Calendar editor:** shows the Imperial year with its 6-day Midsun Fest and the Starfall leap day in 1040.
  - **Dataview:** the Welcome note's table shows 6 results.
  - **New session:** writes Session 6 dated where Session 5 ended, and undid cleanly.
- **Fixed during checks:**
  - The view switch broke the layout, because a CSS class clashed with the map's.
  - Playback lost time when frames were slow.
  - Dataview tables showed "File" twice.
  - New notes wrote dates unquoted.
  - The session template used the cursor's date instead of the session's own.

## Not done / left for later

- **Not checked by hand:** the native window, and a real Obsidian + Calendarium session. The Calendarium import is tested with a sample `data.json`.
- **Real-time fades:** markers fade in and out, but time isn't interpolated between two dated coordinates; a place jumps to its new position.
- **Timeline:**
  - Lanes don't collapse.
  - There is no keyboard editing.
  - "Drag to create" works only when lanes are grouped by type.
- **Dataview:** columns after GROUP BY are worked out per row. FLATTEN, `file.day` and DataviewJS aren't supported. Results refresh when the vault changes, not while you type in another note.
- **Sync groups:** only Main or None (one cursor shared, or a private one per view). Named groups for several maps come with multi-map layouts.
- **Shapes and `within`:** dated shapes (border changes) and `within` filters are Phase 4.
- **Bundle size:** the bundle is over 500 kB (Vite warns). Code-splitting the timeline and calendar editor is a later clean-up.
