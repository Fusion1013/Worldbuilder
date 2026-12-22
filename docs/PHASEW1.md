# Phase W1 report: wanted and unfinished notes

Date: 2026-12-22. Scope (from [WORKBENCH.md §8](WORKBENCH.md#w1-wanted-and-unfinished)): the Workbench panel with its first two tabs.

**Built.** Open it with **Window ▾ → Workbench**, or from the link in Checks. It opens as a tab beside the Map and is for the GM only.
- **Checked by hand** in the web build, on a copy of Avasar: every action below except the ones listed under "Not checked".
- **Not checked by hand:** the native window, pop-out windows, **Restore**, and the closed group of bare dates. Taking back "not needed" is covered by tests.

## Wanted

Names that notes link to, with no note behind them. The ones most notes mention come first: in Avasar, Taundor (8 notes, 11 links), Siar Wilds, then Akmé, out of 94.

- **Click a row** for every mention. Click a mention to open that note in the Text view at that line.
- **Create…** opens the New note dialog with the name, and the type and folder where they can be worked out. A type guessed only from a heading is offered, not filled in.
- **Link to existing…** points every mention at a note you have. You see each changed line first, and it is one undo step. When a note is clearly the one meant, the button names it: `Raazhan Dominion` offers `Raazhan Dominion Overview`. Avasar has five of these.
- **Not needed** leaves the name out for everyone, in `_worldbuilder/workbench.yaml`.

## Unfinished

Notes that are short, have a `todo` or `draft`, hold placeholders such as `TBD`, `?` or `placeholder.png`, or have open tasks. Avasar has 260: 173 short, 67 with placeholders, 52 with a to-do, 51 drafts (many have several reasons).

- **× on a reason** says the note is fine as it is. It goes into the note as `not-needed: [ words ]`, one reason at a time, so calling a note long enough doesn't also drop its to-do.
- **The buttons at the top** hide a reason, such as drafts.
- **Group by type** shows how long each type's notes should be, and lets you change it. It starts at 25 words; 0 means length doesn't matter. Setting events to 0 took Avasar's list from 261 to 229.

Both tabs can be limited to the notes the filter matches, and can show what was marked as not needed, to take it back.

## Elsewhere

- The New note dialog has a **GM only** tick box everywhere, and warns when a changed name means links won't lead to the note.
- A note made from a link in the Text view now goes in the closest folder for its type, not the fullest one.
- Players never get `not-needed` or `workbench.yaml`.

## Changes from the plan

- "Not needed" is a × on each reason, not one button per note, for the reason above.
- 94 wanted names, not 95: the marker texts (`TBD`) don't count as names.
- `noteFacts` calls its markers `placeholders`, and `relinkMutations` became `relinkPlan`, which also returns the lines for the preview.

## Speed

| Vault | First time | After that |
| --- | --- | --- |
| Avasar, 507 notes | 63 ms | 6 ms |
| Stress vault, 10,001 notes | 150–200 ms | 9–20 ms |

The 10,000-note targets (250 and 50 ms) are met. Avasar's first opening is over its 40 ms target when both tabs are counted together; each alone is about at or under it.

## Limits

- A type guessed from a property is right about four times in five, so check it before creating. `Marshal Olav Hansen` is offered as a faction, because that is what the property usually links to.
- Placeholder words are matched as written, in capitals. Avasar's templates also use `DESCRIPTION`, which isn't in the default list; add it under `markers: text:` in `workbench.yaml` (that replaces the default list, so repeat the others).
- HTML tags in a note count as words.

## Tests

335 core tests (11 new in `phaseW1.test.ts`) and 15 desktop tests pass, with both type checks and the web build. `scripts/bench-index.ts` now times the workbench too.
