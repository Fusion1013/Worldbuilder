# Phase P3 report: names to link, and found values

Date: 2026-12-22. Scope (from [PROSE-TO-STRUCTURE.md §8](PROSE-TO-STRUCTURE.md#p3-names-to-link-and-suggestions-where-the-gaps-are)): list names in the text that aren't links yet, and show what the text says where a field is empty.

**Built.** Nothing in the Avasar vault was linked or accepted.
- **Checked by hand** in the web build, on a copy of Avasar: linking all 65 names and undoing it, leaving and restoring a name, and accepting a found value in Fields, in Next and in the note panel.
- **Not checked by hand:** the native window, choosing between two notes with the same name, and the notice on GM-only notes. Avasar has neither case. Core tests cover what they write, not how they look.

## What it does

- **Names to link** is a second list under **From text**. Each row is a note that names another without linking to it, with the sentence. **Link it** turns the first mention into a link; the words stay the same.
- **Several at once:** ticked rows are linked in one undo step.
- **Leave it** keeps a name as text. It is listed again when a new sentence has that name.
- **A name that two notes share** asks which one is meant.
- **Fields → Fill in** shows "Found in the text" beside the empty input, with **Accept**.
- **Next** shows it above the input of a question.
- **The note panel** has a line such as "2 facts in the text".
- **Look…** replaces Accept where a year or a choice is needed first. It opens that row in From text.

## What it finds in Avasar

- **65 names in 42 notes.** Linking them all changed 50 lines, and with the links read as text those lines were the same as before. One undo gave back identical files.
- **Three may mean another note:** "Drufali" in the Home Page, The RoundTable and the history of Drufali can be the city or the City-State. The list offers the city, because only that note has the name Drufali. The other 62 looked right.
- **42 empty expected fields** have a value in the text, 40 of them one click away.
- **Erathis** gives 12 names. One is doubtful: a board's name read as the faction.

**Speed:** Avasar takes 0.03 s. With 10,000 typed notes it is 0.24 s the first time and 0.01 s after an edit.

## Changes from the plan

- The plan expected about 49 names. There are 65 without any from maps; I haven't traced the difference.
- Biome notes are left out. "Fjell - Mountain" in a word list isn't about the note Mountain.
- Descriptions are read too, and linked after the text itself.

## Fixed from P2

A year read from one note about another, such as a death in an event, stayed in the list after it was accepted. The file was written correctly. A test now covers it.

## Limits

- Tables, headings and infoboxes aren't searched. The Text view's own list of unlinked mentions still covers them.
- A name broken over two lines isn't offered, since a link can't be.

## Tests

10 new tests in `packages/core/test/phaseP3.test.ts`, and one more for P2. Core: 395 of 396 pass in the full run. The other is an older speed test of the population calculator, which has a 50 ms limit; it passes when run alone, three times out of three. All 15 desktop tests pass.
