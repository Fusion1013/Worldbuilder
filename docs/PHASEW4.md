# Phase W4 report: questions

Date: 2026-12-22. Scope (from [WORKBENCH.md §8](WORKBENCH.md#w4-questions)): turn the gaps from every list into a few questions, answered where they are asked. This is the last phase of the plan.

**Built.**
- **Checked by hand** in the web build, on a copy of Avasar's text files.
- **Not checked by hand:** the native window, pop-outs, and the **Link to…** button on a question.

## What it does

- **Workbench ▸ Next** asks five questions, and is the tab the Workbench opens on. **More** adds five. On 2026-12-22, Avasar's were:
  - Which stories are told in the Ohkyr Dominion?
  - Who leads the Saxum Triumvirate?
  - What happened in the Turochan Kingdom between 1169 and 1356?
  - 6 notes link to the Material Plane, which has no text yet. What is it like?
  - What is Siar Wilds? 5 notes mention it.
- **Answer on the card:** an input for a property, **Create…** for a missing note, **Write…** for text. Another question then takes its place, and the others stay where they are. From the keyboard, the cursor moves on to it.
- **Lists,** such as leaders, stay until you press Enter on the empty box, so you can add several.
- **Not needed** says it's meant to be like this. **Another** asks something else instead.

## How questions are chosen

One of each kind of gap first, then at most two of a kind and two about the same note in every five. More links count for more, with some luck that changes each day. The same day always gives the same questions.

To word one yourself, add `ask` to `expected` in the type's file: `ask: { ruler: "Who rules {title}?" }`.

## What Not needed writes

| Question about | Where |
| --- | --- |
| A property | `not-needed: [ ruler ]` in the note |
| Short text | `not-needed: [ words ]` in the note |
| No notes of a type | `not-needed: [ lore notes ]` in the nation's note. Coverage then shows – instead of + |
| A gap in history | `not-needed: [ history ]` in the nation's note. It covers all of that nation's gaps |
| A missing note | `ignore-links` in `workbench.yaml` |

`lore notes` (any type works the same way) and `history` are new.

## Changes from the plan

- **The day counts for more.** The plan let it break ties only. In Avasar the same few nations would then have come up every day.
- **"The" is added** to names such as the Turochan Kingdom, and an event's "1186 APC - " is left off.
- **Another** is remembered until the app closes, not only until the panel does, since the Text view hides the panel.
- **A missing note that seems to exist under another name** gets its own question: "Is Tommy the same as Old Tom?"
- **`history-gap`** in `workbench.yaml` is now read. The default is 100 years, and `0y` never asks.

## Limits

- The wording is English only, and "the" depends on a list of words such as Kingdom and Empire. `fc-display-name` on a note changes what it's called.
- **Not needed** for `lore notes` or `history` is taken back with Undo, or by editing `not-needed` in the note.
- History asks about the longest gap between two dated notes, not about the time since the last one.

## Tests

355 core tests (5 new in `phaseW4.test.ts`) and 15 desktop tests pass, with both type checks and the web build. Finding the questions takes under 10 ms on Avasar. A made-up world with 10,000 notes and 50,000 gaps takes 240 ms the first time and about 115 ms after an edit. That second figure is over the plan's 50 ms, but it only runs while Next is open and doesn't hold up typing.
