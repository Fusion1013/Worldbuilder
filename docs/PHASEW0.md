# Phase W0 report: links inside tables

Date: 2026-12-22. Scope (from [WORKBENCH.md §8](WORKBENCH.md#8-implementation-plan)): read table links correctly everywhere, and close the secret-name leak.

**Built.** Obsidian needs the bar in a link escaped inside a table (`[[Note\|shown]]`). The app took the backslash as part of the note's name.
- **Checked by hand** in the web build, on a small test vault: the Text view, the note panel's links, and Preview as player.
- **Not run:** the native window, and the separate player window. It is built from the same redacted copy as the preview.

## What changed for the user

| Before | Now |
| --- | --- |
| A table link to a GM-only note reached players with the note's name | Players see only the shown text, or "someone" / "an unknown place" |
| The Text view's lock warning missed those links | It marks them |
| Working table links counted as missing | They count as links |
| Backlinks, the graph and `linksTo` queries left them out | They are included |
| Linking an unlinked mention in a table row broke the table | The bar is escaped |

In Avasar, link targets that lead nowhere went from 262 to 95, and note-to-note links from 1,242 to 1,412. Its player export has no links to its GM-only notes. Graphs and backlink lists will look fuller: those links were always written, just not read.

## How it works
- `splitLink` in `links.ts` splits a link into target, heading and shown text. The index, the Text view, player redaction, Dataview, queries and the preview all use it.
- Name lookup ignores a trailing backslash, which covers the smaller patterns that read a link out of a property.

## Limits
- Typing a link with autocomplete inside a table doesn't escape the bar for you.
- A mention is seen as being in a table only when its row starts with `|`.

## Tests
324 core tests (5 new in `phaseW0.test.ts`) and 15 desktop tests pass, with both type checks and the web build. The population test "a 1,000-year run takes under 50 ms" fails on some runs and passes on others. This phase doesn't touch that code.
