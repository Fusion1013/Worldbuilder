# Phase P2 report: dates and events

Date: 2026-12-22. Scope (from [PROSE-TO-STRUCTURE.md §8](PROSE-TO-STRUCTURE.md#p2-dates-and-events)): read years from sentences and events, write memberships with a beginning and an end, and list years that contradict each other.

**Built.** No fact has been accepted in the Avasar vault.
- **Checked by hand** in the web build, on a copy of Avasar: accepting 75 facts at once and undoing it, adding a missing year, choosing participants, and leaving and restoring a difference.
- **Not checked by hand:** the native window, and dating a value that has no year. The second has core tests. Boards weren't opened; the relation graph they draw from was checked by year.

## What it does

- **Memberships come with their years.** "Perenelle replaces Illius on the Triumvirate" in an event of 1230, and "retires from" in one of 1275, become one row: *1230 APC to 1275 APC*. Accept writes `faction@1230` and an empty `faction@1275`.
- **Every source counts.** An event's leaving goes before a sentence, and a sentence before a successor, since a place can stand empty for a while.
- **Missing years are asked for.** Celeste's row says she left in 1217 and asks when she began.
- **Worked-out years say so** and aren't ticked. Valerian joined in 1322 and served 48 years, so 1370 is offered.
- **Founding, birth and death** fill `fc-date` and `fc-end`: "founded by … in 1332 APC", "leaves … after passing away".
- **Who took part in an event** is one row per event, with the people and factions it links to. Edit unticks some.
- **Years that differ** are listed at the end. Nothing is written there; you open the note and correct it, or choose **Leave it**.
- **A value without a year** can get one: either the known years, or "since when" for the older value, so that it still counts.

## What it finds in Avasar

| | Found | Right |
| --- | --- | --- |
| Joining (11) and leaving (9) in events | 20 | 20 |
| Members with both years read, of the 9 who left | 7 | 7 |
| Founding, birth and death | 11 | 11 |
| Events with participants | 25 | 25 |

- The list now has 85 facts, 75 of them ticked. I judged them all, once, on text the rules were fitted to.
- With the 75 accepted on the copy, the Triumvirate had Perenelle and Ezriel in 1245 and neither in 1280, and Krauszer and Renate today. There were no new hints.
- **Two years differ:**
  - Valerian Blackwood's text says he went below in 1270. The event it links to is dated 1370.
  - The file "1370 APC - Renate von Abendroth joins Triumvirate" has `fc-date` 1371.
- **Erathis** gives 2 participants and nothing dated, so again there is no proof on a world the rules weren't fitted to.

**Speed:** Avasar takes 0.14 s the first time. With 10,000 typed notes it is 0.6 s the first time and 0.04 s after an edit.

## Changes from the plan

- A file name with another year than its `fc-date` is listed too.
- **Celeste's "over 50 years" isn't listed.** The plan said it would contradict the events, but no event says when she joined. Give the Triumvirate an `fc-date` of 1185 and it is listed. Yosif's "over 80 years" isn't, even then.
- A new dated property now goes beside its siblings everywhere in the app, not only here. It used to go at the end.

## Limits

- **Only the default calendar's own era names are read.** Avasar's calendar has no name for the years before APC, so "253 BPC" isn't read.
- "35 years ago" isn't read, as planned.
- An event's date counts for its description and the text up to the second heading. A year further down has to be in the sentence.
- Someone who joined and isn't said to have left counts as a member still.
- Turning a dated membership of one faction into two at once needs a relationship note, made by hand.

## Tests

14 new tests in `packages/core/test/phaseP2.test.ts`. All 385 core and 15 desktop tests pass.
