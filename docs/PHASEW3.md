# Phase W3 report: coverage

Date: 2026-12-22. Scope (from [WORKBENCH.md §8](WORKBENCH.md#w3-coverage)): show how much is written about each nation, by type and by century.

**Built.**
- **Checked by hand** in the web build, on a copy of Avasar's text files.
- **Not checked by hand:** the native window, pop-outs, and notes placed by borders. Tests cover those, and borders place 5 notes in Erathis. In Avasar, properties already place every note that lies inside Saxum or Turochan, the two nations with borders.

## What it does

- **Workbench ▸ Coverage** is a grid with a column for each nation and a row for each kind of note. Darker means more, and the number is always there. Arrow keys go from cell to cell.
- **A number** lists its notes under the grid. **An empty cell** starts a new note with its nation filled in, in the folder that nation uses for that type, or the folder name the others use ("People").
- **A dotted underline** marks numbers that include notes counted only because of their folder.
- **Write these as properties…** turns those guesses into facts. It lists every change first, with a tick for each, and saves them as one undo step.
- **History** has the same columns, with centuries down the side. Centuries with nothing in them are joined into one line, such as "400–1099: nothing dated".
- **Columns and rows…** picks the type of the columns and which types get a row. It's saved in the vault, in `_worldbuilder/workbench.yaml`.

## What it shows in Avasar

It agrees with the plan: no nation for 0 characters, 3 factions and 0 cities, and 32 of 36 events in Saxum. In Erathis, nothing is placed by folder.

- **81 notes** have a nation only by folder, 27 of them the characters of Saxum. All 81 can be written as properties. **I haven't done that in your vault.**
- **The Osirion Emirate** has one language and nothing else.
- **Nothing is dated** from 400 to 1099. Outside Saxum, the 1100s to the 1300s have five dated notes.

## Changes from the plan

- **A row counts subtypes:** towns are in City and wars in Event. Gods would then land in Character, so a new setting, `leave-out`, keeps `deity` out by default.
- **Properties are tried in the order of `via`,** and the first that leads to a nation wins. A person's home says more than their faction's seat.
- **A note is never overwritten:** if it already names something in the property that would be written, another property is used, or the note is left alone and named in the dialog.
- **Notes on the map outside the nation's border** start unticked in that dialog, because Checks would then report them.
- **History leaves out** sessions, maps, boards and relationships.
- **With the filter on,** empty cells don't offer a new note, since the cell may only be filtered.

## Limits

- If a folder holds one nation and also notes about elsewhere, they are counted as that nation's. The underline and the dialog are there for that.
- Columns are one type at a time.
- `via` can only be changed in the file.

## Tests

350 core tests (8 new in `phaseW3.test.ts`) and 15 desktop tests pass, with both type checks and the web build. The grid takes 2 ms on Avasar, and about 45 ms with 10,000 places and 40 bordered nations (80 ms the first time).
