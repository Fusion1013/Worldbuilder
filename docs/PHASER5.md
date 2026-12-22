# Phase R5 report: canvas import and checks

Date: 2026-12-22. Scope (from [RELATIONS.md §14](RELATIONS.md#14-roadmap)): a canvas import wizard, consistency checks and relation queries.

*Done when:* the Erathis WIP canvases become notes; errors are caught.

**Met.**
- **Canvases:** a test imports both into an empty world. The families, marriages, birth order, houses, alliances and rivalries match the notes made by hand in R3, tie for tie.
- **Errors:** the checks find 22 problems in the sample world, listed [below](#what-the-checks-found-in-erathis).
- **Not run:** the native window.

## How to use it
- **Import:** **World → Import a canvas…** Pick a canvas in the vault or choose a file. Correct how it was read on the left, look through the notes and relations on the right, then press **Import**. It is one undo step.
- **Checks:** the **Checks** panel has a **Relations** tab. Each row can be dismissed, and some have a fix.
- **Queries:** type them in the filter bar, a board's scope or a saved filter.

## What was built

### Canvas import (`core/src/relations/canvas.ts`, `CanvasImport.tsx`)

| On the canvas | Becomes |
| --- | --- |
| `👑Name ♂ (1319-1355)` | a character with sex and dates; the only 👑 in a house is its leader |
| a small empty node | a union; an affair if orange (the colour can be changed) |
| numbered lines out of a union | children in that order |
| `Rivals - Ideals, History` | a rivalry note with those reasons |
| a "Family Tree" or "House …" group | a faction, and membership for the people in it |
| another group with people in it | an event with them as participants |
| a "… Union" group round one union | that union's title and text |
| an empty card | a person without a name, or a note when they have both parents and children |
| short lists on a faction card | properties (`ideals`, `power`); the rest stays as text |

- **Existing notes** are matched by title or alias. They only gain what they lack. Where the canvas and the note differ, the note is kept and the difference is listed.
- **Two people with one name** become two notes, told apart by their parents.
- **"In reality, …" paragraphs** go in a GM-only callout.
- **Nothing is dropped silently.** The **To check** tab lists what was left out and why, and what the canvas doesn't say: which of several 👑 ruled when, and who is marked dead without a year.
- **A board** of the imported notes can be made too, if they get a tag.
- The canvas file is never changed. Importing is off in player preview.

### Checks (`core/src/relations/checks.ts`)
- A child born before a parent, or after a parent's death.
- A parent too young or too old.
- A marriage outside someone's life.
- Someone who is their own ancestor.
- One relation with two different start dates.
- A relation to the wrong type of note, such as a city as a parent.
- A link to a note that doesn't exist (fix: create it).
- A name in plain text that has a note (fix: link it).
- Optionally, a child whose house isn't their father's or mother's.

A year counts as the whole year, so a check only speaks up when no reading of the dates works. The limits are in `_worldbuilder/relations.yaml`:

```yaml
checks:
  parent-age: [ 12, 75 ]
  mother-age: [ 12, 55 ]
  posthumous-birth: 1      # years after the father's death
  house: none              # or father, mother
  species: { elf: { parent-age: [ 60, 700 ] } }
```

### Queries (`core/src/relations/relquery.ts`)
- `ancestor-of`, `descendant-of`, `kin-of [[X]] depth 2`
- `related-to [[X]] via parent, spouse depth 3`
- `path [[A]] to [[B]]`: the notes on a shortest path between them
- Any relation's own words: `allied-with [[X]]`, `child-of [[X]]`, `vassal-of [[X]]`
- `alive`, the same as `active`

They hold at the time cursor. In 1040 a family from the 1300s has no relations yet; choose a later date or Timeless.

## What the checks found in Erathis
All 22 are about ages. **None of these dates were changed**, since only the author knows which is wrong. In Preia, 21 rows are children whose parent was 11 or younger:

| Parent | Child |
| --- | --- |
| Michail Terenti (9), Sonya Dorofei (7) | Inessa and Nestor Terenti |
| Kseniya Terenti (11, 10) | Maks and Vanya Dorofei |
| Vanya Dorofei (10, 11), Alina Jekaterina (8, 9) | Anatoliy and Samuil Dorofei |
| Manya Terenti (10, 11) | Amvrosiy Terenti and Fedya Dorofei |
| Natalya Savva (11) | Bogdan and Igor Gerasim |
| Bogdan Gerasim (10) | Toma Gerasim |
| Aleks Dorofei (9), Aleksandra Nelya (9) | Dunya Dorofei |
| Tolrn Dorofei (8), Anna Nelya (11) | Elmira and Marianna Dorofei |

The other is King Odran, born in 762, whose son Prince Aldwin was born in 951.

## Also fixed
- **Birth order in the sample:** R3 dropped the canvas's child numbers where two siblings share a birth year or have none, so they were sorted by name. The importer showed this, and 32 Preia notes now have `birth-order`.
- **Birth order across marriages:** `birth-order` counts within one couple. For a parent with two unions, the couples' children are now merged by birth date. Before, the second couple's first child could come ahead of the first couple's.
- **Tolrn Dorofei** has the canvas spelling "Tolᴙn" as an alias, so importing again finds the note.

## Checked in the web build
- The family canvas on the sample world: "Nothing to import: the vault has all of it".
- A small test canvas: imported with a board, which opened laid out as a family tree. Undo left the vault's files as they were.
- The Relations tab: 22 rows; dismissing and restoring one.
- `child-of [[Vanya Dorofei]]`: nothing in 1040, results in Timeless.
- Player preview: the import is disabled.

The two fix buttons were tested in code, not clicked, because the sample has no such problem.

## Tests
`packages/core/test/phaseR5.test.ts`, 17 tests. All 288 core and 15 desktop tests pass, and so do both type checks and the production web build.

## Left for later
- **Importing the Connections canvas on Erathis** would add one line to House Vikentiv's `power`, because the canvas words the trade routes differently. Duplicate wording isn't detected.
- **After undoing an import,** the board tab it opened stays, titled "gone".
- **GEDCOM and exports** (the rest of [RELATIONS.md §10.9](RELATIONS.md#109-import-and-export)) are in R7.
