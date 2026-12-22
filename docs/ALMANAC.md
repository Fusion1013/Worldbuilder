---
title: Worldbuilder — Sky, seasons and almanac design
status: draft
version: 0.1
date: 2026-12-22
tags: [design, calendar, seasons, sky, almanac, planning]
---

# Worldbuilder — Sky, seasons and almanac: design and implementation plan

> What time of year it is, what the sky is doing, and what happens every year. It is feature 3 in [FEATURE-SUGGESTIONS.md](FEATURE-SUGGESTIONS.md#3-sky-seasons-and-almanac).
>
> The timeline shows what happened **once**. The almanac shows what comes **round again**.

**In short**

- Calendars gain **seasons**. Repeating dates, which the app reads today and then ignores, become **recurring events**.
- **Eclipses are set by how often they happen**, not by orbital physics. The author writes "a total lunar eclipse every 5 years" and the app works out the dates. A prototype matches every rate in Avasar's lore ([§2.2](#22-can-eclipses-match-the-lore)).
- **The lore can overrule the sky.** An event note can say "this was a total lunar eclipse", and the computed one gives way.
- One new panel, **Almanac**: a month at a time, with phases, eclipses, festivals, farming and sessions, and a "When is the next…?" search.
- **Influences** say what the sky does to the world ("full Junon strengthens the negative aspects"), and are hidden from players by default.
- Seven phases, A0 to A6. The first slice is A0 to A2: seasons and recurring events.
- **A0 fixes two ways the app loses calendar settings today**, and is worth doing whatever happens to the rest ([§3](#3-what-has-to-be-fixed-first)).

---

## 1. Goals and non-goals

### 1.1 Goals

- **K1. Ask for what an author knows.** "About every 30 years" is in the lore. The tilt of a moon's orbit isn't.
- **K2. Same question, same answer.** The sky on a date is a pure function of the settings. Nothing is random, and nothing computed is stored.
- **K3. The lore wins.** Anything computed can be replaced by hand, for one date.
- **K4. The vault stays the database** ([DESIGN.md §1](DESIGN.md#1-vision)). Festivals and famous eclipses are notes. Settings are YAML files that can be read and edited by hand.
- **K5. Stay compatible with Calendarium** where it has a way to say something, such as `*-06-21`.
- **K6. Work in any world.** One moon or five, no weeks, no seasons, or no sky at all. A world that sets nothing sees nothing new.
- **K7. One language for "when".** Festivals, influences, searches and later portals use the same conditions.

### 1.2 Non-goals

- **Real orbital mechanics.** No tilt, eccentricity or gravity.
- **Where on the planet an eclipse is seen.** An eclipse has a date, not a path. A note can give it a place.
- **Tides, weather and day length.** Day length needs an equator, which Avasar doesn't have yet ([question 5](FEATURE-SUGGESTIONS.md#8-questions-to-settle)).
- **Portals.** That is feature 4. This provides the conditions it will use.
- **Changing rules of growth or age** for long years.

---

## 2. What the Avasar vault shows

Measured on `worlds/AvasarVault-Worldbuilder` on 2026-12-22 with the app's own parser and throwaway scripts.

### 2.1 What is there

| Finding | Numbers | What it decided |
|---|---|---|
| Recurring events | 0 notes have a repeating date | They are described in prose: Skape Dag, Sørgekveld, Innhøsting, Eve of Salvus and the Festival of Remembrance. Only the last has a date ("the first week of Verra") |
| Date precision | All 52 dated notes give a year only | "Which events happened in winter?" finds nothing in Avasar until dates get finer |
| Seasons | Long winters shape the farming notes, but no note says which months they are | Can't be filled in from the vault. [Question 1](#121-open) |
| Junon's cycle and the year | 653 / 81.642 = 7.998 | There are 8 full moons a year, and they fall on almost the same dates each year, about a day earlier every 7 years |
| The two moons | Brudash's cycle is exactly half of Junon's, and both are new on day 0 | Whenever Junon is new or full, Brudash is new. Phases alone would give a double eclipse at every new moon or never |
| What the sky affects | 15 of 16 deities have a `plane`, 20 of 22 planes a `celestial_body` | Influences can pick their targets with an ordinary filter |
| Moon and planet notes | None. They are headings in `Cosmology Overview` | A body's note link may point to a heading |
| Year length in the lore | 653.140 days, against 653 in the calendar | Over 1,378 years that adds up to 193 days, almost a third of a year. [Question 2](#121-open) |

The lore contradicts itself once: Brudash is "the closest satellite" in two places and "much further away than Junon" in another. The model doesn't use distance, so nothing here depends on it.

### 2.2 Can eclipses match the lore?

Yes. An eclipse happens when a new or full moon falls close to one of the two points where the moon's path crosses the sun's (the **nodes**). Those points drift slowly round the sky. Over a long time a full moon lands at every distance from a node equally often, so **a wanted rate converts directly into how close is close enough**.

The prototype used 653-day years, nodes that take 18.6 years to go round for Junon and 7.3 for Brudash, and ran for 2,000 years:

| Eclipse | Avasar's lore | Prototype |
|---|---|---|
| Solar, partial or total | "a few times a year" | 3 a year (set to 3) |
| Solar, total | about every 2 years | every 2.0 |
| Lunar, partial or total | partial about once a year, total every 5 | every 0.83 |
| Lunar, total | about every 5 years | every 5.0 |
| Double (Sovereign) | around every 30 years | every 30.3 |
| Shattered | every few hundred years, cause unknown | Placed by hand |

These are long-run averages. Eclipses come in clusters with gaps between them: total lunar ones fall in 1142, 1145, 1147, then 1158. That is how real ones behave too.

- **It can be made to fit one known date.** Asked for a total lunar eclipse at the fifth full moon of 1167, the year of the Taundor Cataclysm, the model puts one on 35 Zermid 1167. The next total lunar eclipse after Avasar's present would then be on 24 Scarnoc 1378, and the next total solar one on 26 Hurise 1379. These dates are examples: they depend on which full moon is chosen.
- **It works for other shapes of world.** Earth-like settings came out right, and so did Erathis with two unrelated moons, except that its double eclipse came every 222 years instead of the 300 asked for. Rare events in worlds with awkward cycles are approximate, so the editor shows the rate it actually gets.
- **A bad choice of node cycle shows.** With nodes that go round in exactly 1 year, total solar eclipses came every 2.2 years instead of 2.
- **It is fast.** 5,000 years of new and full moons took 3 ms. Testing a simple condition on every day of 5,000 years took 18 ms.

### 2.3 Planets

The planets' distances give usable periods. Avasar's own comes out at 653.2 days, so the lore is consistent. Gaia returns to the same place in the sky every 1,485 days, Epistos every 717 and Yomi every 661. But Avasar's lore says only Junon, and Brudash during a double eclipse, affects the planes. Planets therefore come last ([A6](#a6-planets-and-seasonal-zones-optional)).

---

## 3. What has to be fixed first

| Problem | Evidence | Fix |
|---|---|---|
| **Re-importing from Calendarium loses settings.** `reimport` in [`CalendarEditor.tsx`](../apps/desktop/src/CalendarEditor.tsx) keeps only the alignment, eras and moons | Repeated in memory with Avasar's calendar: `epoch-name`, `first-year` and `day-hours` are removed, so dates lose "APC". Seasons would go the same way | Start from the current calendar, and replace only what Calendarium defines. For a moon of the same name, keep its eclipse settings and note |
| **Saving a calendar removes keys it doesn't know inside lists.** [`writeCalendarText`](../packages/core/src/calendar.ts) rebuilds each month and moon | A `nodes` key added to a moon by hand is gone after a save. Unknown keys at the top level survive | Edit list items in place, matched by name |
| **Ranges are cached between dated changes.** `bucket` in [`where.ts`](../packages/core/src/where.ts) assumes a range changes only when some note's dates do | With season terms, a map moved from summer to winter would keep showing the summer range | Add the answers to the query's time terms to the cache key, including those reached through `range [[…]]`. Done in A1, together with the terms |
| **The time bar calls the moon "full" for an eighth of its cycle** | About 10 days for Junon. Its lore says the effect peaks at the full moon | New, full and quarter are the one day they happen. Other days are crescent or gibbous |
| **A moon's starting point can't be set in the app** | `shift` can be read and written, but the editor has no field for it | "Full on [date]" in the moon's row |

One item outside the feature: the `worldbuilder-web-avasar` entry in `.claude/launch.json` points at `worlds/AvasarVault`, which doesn't exist. It works when a copy of the vault is put there, which is how A0 was checked.

---

## 4. Data model

### 4.1 Seasons, in the calendar file

```yaml
# _worldbuilder/calendars/imperial.yaml
seasons:
  - { name: Winter, from: Longnight, color: "#a8c5da" }
  - { name: Spring, from: Seedtide 15, color: "#8cb369" }
  - { name: Summer, from: Highsun, color: "#f4a259" }
  - { name: Autumn, from: Harvest, color: "#bc6c25" }
southern-seasons: opposite      # optional
```

- A season starts on a month, or a month and day, and lasts until the next one starts. The last one runs over the new year. Any number of seasons is allowed, with any names.
- If a start day doesn't exist in some year, the season starts on the next day that does.
- `southern-seasons: opposite` gives places south of the equator the season half a year away. It needs `equator` in the space. Without one, everyone has the listed season.
- Seasons follow calendar dates, so they never drift against the months.

GEOGRAPHY.md §9.7 also lets a month carry a season directly. That is left out: it says the same thing in a second way.

### 4.2 Eclipses, on the moons

```yaml
moons:
  - name: Junon
    cycle: 81.642
    note: "[[Cosmology Overview#Junon]]"
    eclipses:
      solar: { partial: 0.4, total: 2 }    # years between them
      lunar: { partial: 1, total: 5 }
      nodes: 18.6                          # years for the pattern to go round
      start: 117.9                         # set by "Make one happen on…"
  - name: Brudash
    cycle: 40.821
    eclipses: { nodes: 7.3 }               # none of its own
double-eclipses:
  - { name: Sovereign Eclipse, moons: [Junon, Brudash], every: 30 }
```

- Numbers are average years between eclipses. `partial` counts those that are only partial. The editor also accepts "3 a year".
- A moon without `eclipses` has none. `nodes` defaults to 18.6 years, the value of Earth's moon.
- A double eclipse is a total solar eclipse of the first moon, with the second one new within a day of it and close enough to its own node.
- The world's sky is that of the **default calendar**. Other calendars keep their own moons for display, as now.

### 4.3 Recurring events, as notes

```yaml
type: recurring-event
kind: festival                 # festival, holy day, market, planting, harvest, custom
fc-date: "*-06-[1-8]"          # the first week of Verra, every year
at: "[[Velmira, City of Watchful Waters]]"
```

| Form | Meaning |
|---|---|
| `"*-06-21"` | 21 Verra, every year |
| `"*-06-[1-8]"` | Eight days in a row, shown as one occurrence |
| `"*-*-13"` | The 13th of every month |
| `"[1186-*]-02-01"` | Every year from 1186 |
| `lasts: 5` | Five days from each start. For festivals that cross into the next month |
| `occurs: "phase Junon = full and season = winter"` | When a date can't say it ([§4.5](#45-conditions)) |

- **Any** note with a repeating `fc-date` recurs. The new starter type `recurring-event` extends `event` and adds `kind`.
- Dates that don't exist in a year are skipped. A note with both `fc-date` and `occurs` uses `fc-date`, with a warning. `fc-end` on a repeating date is ignored, also with a warning.
- Repeating dates are always written in quotes. An unquoted `*` is an error in YAML.
- Calendarium's source confirms `*`, `[a-b]` and open years (`[1186-*]`), and that it ignores `fc-end` on a repeating date. `lasts` and `occurs` are Worldbuilder's own, and Calendarium will ignore them.

### 4.4 Placed eclipses, as notes

```yaml
# on the note 1167APC - Taundor Cataclysm
fc-date: 1167-09-35
sky: total lunar               # partial/total solar, partial/total lunar, double, or a name of your own
sky-moon: Junon                # only needed with several moons
```

- `sky` works on any note whose type extends `event`.
- A placed eclipse replaces a computed one of the same moon within a day of it.
- With only a year, it is listed under that year, and the note offers that year's new or full moons to choose from. It doesn't pick one.
- A lunar eclipse without a full moon, or a solar one without a new moon, is allowed. Checks mentions it.

### 4.5 Conditions

One small language, sharing the lexer and the `and`, `or`, `not` of filters and where-queries.

| Term | Example |
|---|---|
| `season`, `month`, `day`, `weekday` | `season in (autumn, winter)`, `month = Verra` |
| `phase <moon>` | `phase Junon = full`, `phase Junon in (waxing-gibbous, full)` |
| `eclipse` | `eclipse`, `eclipse = total-lunar`, `eclipse = "Shattered Eclipse"` |
| `every N days` | `every 10 days`, `every 10 days from 1378-01-01`. Without a date it counts from the calendar's first day. Added in [PLANES.md](PLANES.md) C0 |
| `open [[Moon Gate]]` | A day on which that portal is open. Added in [PLANES.md](PLANES.md) C1 |
| `on [[note]]` | `on [[Festival of Remembrance]]`: a day it takes place |
| `within N days of (…)` | `within 3 days of (phase Junon = full)`. Also `after` and `before` in place of `of` |

Unknown names are errors with a suggestion, as in where-queries. A chain of `on [[…]]` that leads back to itself is an error too.

**Where they can be used**

| Place | Use |
|---|---|
| `occurs` on a note, `when` in an influence, the Almanac's search | The whole language |
| Where-queries (`found-in`) | `season` and `month`, as designed in [GEOGRAPHY.md §6.1](GEOGRAPHY.md) |
| Filters: `dated(season = winter)` | Notes whose own date fits. Needs a date fine enough to tell, so a year alone never matches |
| Filters: `recurring`, `occurring`, `influenced`, `open` | Repeats at all; takes place at the cursor's date; is under an influence then; is a portal that is open then |

**With no date set (Timeless)**, a where-query with season terms holds where it would hold at *some* time of year. A species found in the north in summer and the south in winter shows both. `occurring` and `influenced` match nothing.

### 4.6 `_worldbuilder/sky.yaml`

```yaml
influences:
  - name: Full Junon
    when: "phase Junon = full"
    on: "type = plane and kind = inner"        # an ordinary filter
    effect: Negative aspects of the gods come through
    strength: 2                                # for sorting only
  - name: Sovereign Eclipse
    when: 'eclipse = "Sovereign Eclipse"'
    on: "type = plane or type = deity"
    effect: Positive aspects can reach the Material Plane
    strength: 5
    known: true                                # players may see it
```

Influences are listed, strongest first. They aren't added up: Avasar's lore ranks them, and gives no numbers.

---

## 5. Core

New folder `packages/core/src/almanac/`, with no user interface code:

```ts
// seasons.ts
seasonAt(cal: Calendar, day: number, latitude?: number): SeasonDef | undefined
seasonSpans(cal: Calendar, from: number, to: number): { season: SeasonDef; from: number; to: number }[]

// recur.ts
parseRecurring(raw: unknown, cal: Calendar): RecurPattern | { error: string }
occurrences(vault: Vault, n: NoteRecord, from: number, to: number): { from: number; to: number }[]

// sky.ts
moonDay(cal: Calendar, moon: MoonDef, day: number): { phase: number; name: PhaseName; exact: boolean }
eclipses(vault: Vault, from: number, to: number): Eclipse[]      // computed, then placed ones applied
measuredRates(cal: Calendar): Rate[]                             // what the settings really give
anchorNodes(moon: MoonDef, day: number): number                  // the `start` that centres one there

// when.ts
compileWhen(src: string, vault: Vault): WhenQuery                // { ok, test(day) } or { error, at }
nextWhen(q: WhenQuery, from: number, dir: 1 | -1, maxYears: number): number | null

// influences.ts and month.ts
activeInfluences(vault: Vault, day: number): ActiveInfluence[]
monthPage(vault: Vault, year: number, month: number): MonthPage  // everything a month view draws
```

**How eclipses are found.** For each new and full moon in the span:

1. `x` = the angle between the moon and the nearest node, 0° to 90°. It comes from the sun's place in the year (one turn per average calendar year) and the drift of the nodes.
2. An eclipse that should come every `E` years needs `x` below `90° × cycle / (E × year)`. For Junon's total lunar eclipse that is 2.25°.
3. The total limit is tested first. The partial limit is the two rates together.
4. For a double eclipse, the second moon's limit is worked out the same way, from how often the first moon's total eclipses find the second one new.

If the rates ask for more eclipses than there are new or full moons, the calendar gets an error that says so.

**Changes to existing code**

| File | Change |
|---|---|
| `calendar.ts` | Read and write `seasons`, `southern-seasons`, `note`, `eclipses` and `double-eclipses`. Edit list items in place |
| `time.ts` | `NoteTime` keeps the pattern instead of only `recurring: true`. `exists` doesn't change: a festival's note exists all year |
| `where.ts` | `season` and `month` terms. They hold everywhere or nowhere, so ranges stay exact. The cache key from [§3](#3-what-has-to-be-fixed-first) |
| `locality.ts` | `season` on a locality, using its latitude |
| `query.ts` | `dated(…)`, `recurring`, `occurring`, `influenced` |
| `secrets.ts` | [§7](#7-secrets) |
| `schema.ts` | The `recurring-event` starter type. `values-from: seasons` offers the calendar's seasons |

Occurrences are worked out for the span asked for, never for all time. Eclipses are kept in blocks of 100 years until the vault changes. Playback passes fractions of a day, so everything here rounds down first.

---

## 6. User interface

### 6.1 The Almanac panel

A panel like Workbench, opened as a tab beside the map.

```
┌ Almanac ─────────────────────────────────────────────────────────┐
│ ‹  Scarnoc 1378 APC  ›   (season)        [ When is the next… ▾ ] │
├────────────────────────────────────────────┬─────────────────────┤
│ Tai  Aur  Sai  Gad  Ava  Epi  Yon  Del     │ 24 Scarnoc          │
│                           1    2    3      │ ◐ Total lunar       │
│  4    5    6    7    8    9   10   11      │   eclipse (Junon)   │
│ 12   13   14   15   16   17   18   19      │ ● Junon full        │
│ 20   21   22   23  [24]◐ 25   26   27      │ ○ Brudash new       │
│ 28   29   30   31   32   33   34   35      │ ⚑ (festivals)       │
│ 36   37   38   39   40   41                │                     │
│                                            │ Influences          │
│                                            │ Full Junon: …       │
├────────────────────────────────────────────┴─────────────────────┤
│ The year: seasons as a coloured strip, eclipses and festivals    │
└──────────────────────────────────────────────────────────────────┘
```

- **The month** uses the world's own week. Each day shows new, full and quarter moons, eclipses, recurring events, dated notes and session days. Intercalary months get a row without weekdays.
- **Clicking a day** moves the shared time cursor, so the map follows. The side list opens notes.
- **The year strip** shows seasons and marks. Clicking it opens that month.
- **Adding:** right-click a day for *New event here* or *New yearly event here*, with the date filled in.
- **Show:** moons, eclipses, festivals, farming, sessions and influences can each be switched off. The choice is saved with the layout.
- Year-only notes are listed under the year strip and never put on a day they don't state.

### 6.2 "When is the next…?"

- Ready-made choices from the world's own data: next full Junon, next total lunar eclipse, next Sovereign Eclipse, each recurring event, each season.
- "in" narrows it to a season or month: *total lunar eclipse* in *winter*.
- A text field takes any condition from [§4.5](#45-conditions). The choices fill it in, which also teaches the language.
- Answers show the date, how long until then, and the five after it. **Previous** searches backwards. Clicking one moves the cursor.
- The search stops after 5,000 years and says so.

### 6.3 Elsewhere

| Where | Change |
|---|---|
| Time bar | The date's tooltip adds the season, eclipses and today's festivals. The step menu gains **season** |
| Timeline | A **Recurring** lane, as in [HISTORY-UX.md §4.3](HISTORY-UX.md#43-repeating-events-are-invisible-p3-m), replaces "*n* repeating not shown". Seasons tint the axis when a year is wider than about 200 pixels |
| Map | With a date set, a recurring note with a place shows only while it takes place, unless it is itself a place. Timeless shows it always |
| Note panel | "Every year, 1–8 Verra · next in 152 days" on recurring notes. Planes and deities list the influences on them |
| Date field | **Repeats** switches a date to every year or every month, with a preview of the next three |
| Locality | The season at the cursor, in the header |
| Calendars | Seasons get a table and colours in the year preview. Moons get "full on", a note and eclipse rates, with the measured rate beside the wanted one. **Make one happen on…** asks for a date and sets `start` |
| Checks | Unknown season names, conditions that don't compile, dates that never occur, placed eclipses without a matching moon |

"Make one happen on…" fits **one** date per moon, because one setting can't satisfy several. Other famous eclipses are placed by hand.

---

## 7. Secrets

- **`sky.yaml` would be copied to players as it is.** `playerFiles` passes on every settings file it doesn't know. So the file's redaction ships in the same change that starts reading it.
- Players get only influences marked `known: true`. Links to hidden notes are replaced in `effect`, and an influence is dropped if its `when` or `on` names a hidden note.
- Links in a moon's `note` get the same treatment. Calendars are copied unchanged today, and until now they held no links.
- A secret festival is a secret note, which the redactor already removes. That includes conditions: another note's `occurs` that names it is dropped.
- The Almanac panel is GM-only at first. Computed eclipses reach into the future, and whether players may look them up is a choice for the GM ([question 5](#121-open)).

---

## 8. Implementation plan

| Phase | Delivers | Size | Needs |
|---|---|---|---|
| **A0** | Calendar fixes | S | — |
| **A1** | Seasons and season terms | M | A0 |
| **A2** | Recurring events | M | A0 |
| **A3** | The Almanac panel | M | A1, A2 |
| **A4** | Eclipses, conditions and "When is the next…?" | L | A3 |
| **A5** | Influences | S–M | A4 |
| **A6** | Planets and seasonal zones (optional) | M | A1, A4 |

A1 and A2 don't depend on each other. Portals (feature 4) can start after A4.

### A0. Calendar fixes

*Status: built* (2026-12-22, see [PHASEA0.md](PHASEA0.md)).

1. `writeCalendarText` edits list items in place.
2. Re-import keeps what Calendarium doesn't define.
3. Exact days for new, full and quarter moons, in core, used by the time bar.
4. "Full on [date]" for moons.

*Done when:* re-importing Avasar's calendar keeps "APC", a hand-added key on a moon survives a save, and the time bar says "full" for Junon on 24 Sahr 1378 and not on the day before or after.

### A1. Seasons

*Status: built* (2026-12-22, see [PHASEA1.md](PHASEA1.md)), except step 5, which waits for question 1.

1. `seasons.ts`, reading and writing, and the table in the calendar editor.
2. `season` and `month` in where-queries, with the new cache key in the same change. The Timeless rule.
3. `seasons:` on distributions, the season in Locality and the time bar, and the check for unknown names.
4. Give Erathis seasons and one migrating animal, as the example in GEOGRAPHY.md §9.7.
5. Propose Avasar's seasons once [question 1](#121-open) is answered. They are shown and agreed before the vault is edited.

*Done when:* the animal's range on the map moves when the cursor goes from summer to winter **and back**, Timeless shows both ranges, and the existing test that expects `season` to be an error is replaced.

### A2. Recurring events

*Status: built* (2026-12-22, see [PHASEA2.md](PHASEA2.md)), except step 5, which waits for question 4.

1. First check in Calendarium itself how it treats `[1186-*]` and `fc-end` on a repeating date. If it doesn't read open ranges, use separate `since` and `until` keys.
2. `recur.ts`, and the pattern on `NoteTime`.
3. The `recurring-event` type, **Repeats** in the date field, and the lane, tooltip and map rule.
4. The `recurring` and `occurring` filters.
5. Propose notes for Avasar's five festivals. Only the Festival of Remembrance has a date in the text, so the user gives the others.

*Done when:* the Festival of Remembrance shows on 1–8 Verra each year, on the timeline and at Velmira on the map, and a festival on a leap day appears only in leap years.

### A3. The Almanac panel

*Status: built* (2026-12-22, see [PHASEA3.md](PHASEA3.md)).

1. `month.ts`, taking over the year preview's month layout from the calendar editor.
2. The panel: month, side list, year strip, switches, adding from a day.
3. Entries in the panel registry and menus.

*Done when:* any month of Avasar, Erathis and the Elven Count (no weekdays) draws correctly, including an intercalary month, and clicking a day moves the map.

### A4. Eclipses, conditions and search

*Status: built* (2026-12-22, see [PHASEA4.md](PHASEA4.md)). The settings of step 6 are in the vault; the day of the Shattered Eclipse is still to be chosen.

1. `sky.ts`: rates, double eclipses, `start`, measured rates.
2. Placed eclipses, and choosing among a year's new or full moons.
3. `when.ts`, `occurs` on notes, and `dated(…)`.
4. The search, and eclipses in the panel and time bar.
5. The editor for rates.
6. Propose Avasar's settings from [§4.2](#42-eclipses-on-the-moons).

*Done when:* over 2,000 years Avasar's measured rates are within 5 % of the lore's in [§2.2](#22-can-eclipses-match-the-lore), the Taundor Cataclysm shows as a Shattered Eclipse on the day the user picks with no computed eclipse beside it, and "total lunar eclipse in winter" is answered in under 100 ms.

### A5. Influences

*Status: built* (2026-12-22, see [PHASEA5.md](PHASEA5.md)). The influences of step 4 are in the vault.

1. `sky.yaml`, its redaction and the leak test, in one change.
2. Influences in the panel and on notes, and the `influenced` filter.
3. A small editor in the Calendars dialog.
4. Propose Avasar's influences from `Planes, Gods & Lunar Phases`.

*Done when:* at a full Junon, `influenced` lights up the planes the rule names, and a player vault contains no influence that isn't marked `known`.

### A6. Planets and seasonal zones (optional)

*Status: built* (2026-12-23, see [PHASEA6.md](PHASEA6.md)).

Two separate pieces. Neither does much for Avasar today.

- **Planets:** `planets: [ { name: Gaia, returns: 1485, note: … } ]`, with "at its brightest" and "hidden behind the sun" as condition terms. A helper works out `returns` from two distances.
- **Seasonal zones:** the `seasonal:` block on zones, with its table editor, and typical weather, as designed in [GEOGRAPHY.md §9.7](GEOGRAPHY.md#97-seasons-and-time-of-year). Avasar has two biome zones and one note with `found-in`, so this can wait for phase 7d.

---

## 9. Testing

| Area | Approach |
|---|---|
| Calendar files | A save changes only what was edited. Re-import on a copy of Avasar's calendar. Unknown keys at every level |
| Seasons | Over the new year, on leap days, months that don't occur every year, one season, none, south of the equator |
| Recurrence | A table of patterns with expected days. Property tests: every occurrence matches its pattern, and splitting a span in two gives the same list |
| Eclipses | Rates for Avasar, Earth-like and unrelated cycles. The same result for any span asked for. `start` puts one on the chosen day. Impossible rates give an error |
| Conditions | Each term, errors with their position, loops, `within N days` across a year's end |
| Ranges | Summer, winter, then summer again gives the first result. Also through `range [[…]]` |
| Secrets | The leak scan gains `sky.yaml`, moon notes and `occurs` |
| Speed | `scripts/bench-index.ts` gains a month page and a 5,000-year search on the stress vault |
| By hand | The web build on Erathis and a copy of Avasar |

`worlds/` isn't in this repository, so automated tests use small made-up vaults with Avasar's cycles. Each phase ends with a report, `PHASEA0.md` onwards, as the earlier features did.

---

## 10. Decisions

| # | Decision | Chosen | Alternatives | Reason |
|---|---|---|---|---|
| D-A1 | Eclipses | Set by how often | Orbits with tilt and size; only by hand | Authors know rates. The rates can be met directly, and searching ahead still works |
| D-A2 | Eclipse settings | On the calendar's moons | In `sky.yaml` | One place per moon |
| D-A3 | Famous eclipses | A property on event notes | A list in a settings file | They are history, with a page and participants |
| D-A4 | Recurring dates | Calendarium's patterns, plus `lasts` and `occurs` | A repeat rule of our own | The same note works in both apps |
| D-A5 | Festivals | Notes | Entries in the calendar | They have a place, a culture and secrets |
| D-A6 | Seasons | Fixed to calendar dates | Following the star | Simple, and what authors mean by "winter starts in Nocsyl" |
| D-A7 | "Full moon" | One day; `within N days of` for more | A share of the cycle | A 10-day full moon makes every condition vague |
| D-A8 | Conditions | One language, sharing the filter's grammar | Fields to pick from | Portals need it too. The search box offers choices on top |
| D-A9 | Influences | Listed in words | Numbers added up | The lore ranks them, and invented numbers would look like facts |
| D-A10 | `exists` for recurring notes | Unchanged; only the map hides them | True only during an occurrence | Links, boards and filters would flicker through the year |

---

## 11. Risks

| Risk | Answer |
|---|---|
| Computed eclipses contradict the written history | Placed ones win, and `start` fits the most important one. Changing a rate later moves every computed date, so the editor warns and suggests placing those that matter |
| Averages disappoint: "every 5 years" gives gaps from 2 to 14 | The editor shows the shortest and longest gap beside the average |
| Season terms slow the map during playback | The range changes only when a term's answer does, so it is worked out a few times per year of playback, not per frame. At fast speeds seasons flicker past, so from 1 year per second on, ranges use the Timeless rule |
| A new language to learn | The search box and date field write it. Errors suggest the right word |
| Leap days added later move weekdays and moon phases | Decide [question 2](#121-open) before any day-precise dates are written |
| Overlap with the timeline | The almanac shows a month and what repeats, the timeline shows all of history. They share the cursor |

---

## 12. Questions

### 12.1 Open

| # | Question | Leaning | Needed by |
|---|---|---|---|
| 1 | Which months are Avasar's seasons, and are there four? | Can't be read from the vault. A long winter doesn't have to be a quarter of the year | A1, for Avasar only |
| 2 | Is the year 653 or 653.140 days? | 653, treating the difference as rounding. The alternative is a leap day every 7 years, which leaves a drift of 4 days by 1378. It is cheap now, while every date is only a year | A4 |
| 3 | Which full moon of 1167 was the Shattered Eclipse? | The author's choice of 8. The Eve of Salvus is the day before it, so this dates that holiday too | A4 |
| 4 | When are Skape Dag, Sørgekveld and Innhøsting? | Sørgekveld marks the same cataclysm, so it could share the date from question 3 | A2, for Avasar only |
| 5 | May players see the almanac? | Later, as a choice per world: past and present always, future eclipses only if allowed | After A5 |

### 12.2 Resolved by the numbers

| Question | Answer |
|---|---|
| Should eclipses be calculated or placed by hand? ([FEATURE-SUGGESTIONS.md §8](FEATURE-SUGGESTIONS.md#8-questions-to-settle), question 4) | Both: calculated from rates, with placed ones on top ([§2.2](#22-can-eclipses-match-the-lore)) |
| Can the moons' exact 2:1 cycles give a double eclipse every 30 years? | Yes, because the nodes decide it and not the phases |
| Do planets belong in the first version? | No. Avasar's lore gives them no effect |
