# Phase P1 report: facts from the text

Date: 2026-12-22. Scope (from [PROSE-TO-STRUCTURE.md §8](PROSE-TO-STRUCTURE.md#p1-first-slice)): a list of facts that characters' and factions' sentences state and no property holds, to accept, edit or reject.

**Built**, and Avasar's types and the Council's note are [in place](#avasar).
- **Checked by hand** in the web build, on a copy of Avasar.
- **Not checked by hand:** the native window, **Keep it secret** and **Replace**. Keeping a fact secret has a core test; replacing a value has none.
- **Not shown yet:** how good the rules are on a world they weren't written for ([below](#how-often-it-is-right)).

## What it does

- **Workbench ▸ From text** lists the facts, each with its sentence and the words that gave it away. Clicking the sentence opens it in the Text view.
- **Accept** writes the property. **Edit…** changes the value or adds years. **Reject** takes the fact off the list.
- **Facts nothing speaks against are ticked.** **Accept 32…** shows everything that will be written, then writes it as one undo step.
- **Former is not current.** "Served for 20 years before resigning" asks for both years. "Joined the Triumvirate" asks whether it is still true.
- **Doubts are said in words:** the text isn't sure, the name isn't a link, the text names two for a field that holds one, or only GM-only text says so.
- **A part of a faction,** such as "The Council", offers **Create The Council…**. Once that note exists, links to the heading mean it.
- **Keyboard:** arrows move, A accepts, E edits, R rejects, Space ticks. After a row goes, the next one has the focus.

## How it's stored

Accepted facts are ordinary properties. A past one is a pair, `faction@1200: "[[X]]"` and an empty `faction@1232:`.

`_worldbuilder/prose.yaml` holds what was rejected, with a hash of each sentence. Linking a name or moving a comma doesn't bring a fact back; changing the words does. The file can also hold `off` (rules switched off), `titles` ("Archmage") and `leave-out` (types not read, `map` by default). Players never get it.

## How often it is right

I judged every result myself, once.

| Rule | Avasar | Right |
| --- | --- | --- |
| `member` | 31 | 31 |
| `led-by` | 5 | 5 |
| `leads` | 4 | 4 |
| `from` | 4 | 4 |
| `based` | 2 | 2 |
| `born-in` | 2 | 2 |
| `of-region`, `lives` | 0 | – |

- **Avasar:** 48 facts, none wrong. All 20 current members and all 6 leaders are there. None of the 10 former members is offered as current. The three wrong cases from the plan are gone.
- **Against what was already filled in:** with those properties emptied in memory, the rules found 7 more facts, and all 7 matched the recorded value. Three of them came from `of-region`.
- **These figures flatter the rules.** They were adjusted on this same text until it came out right.
- **The second vault says little.** Erathis gave 2 facts, both right, because it has little prose. No rule has been measured on text it wasn't fitted to, so the plan's 80 % limit is untested. A world by somebody else would settle it.

**Speed:** Avasar takes about 0.1 s the first time. With 10,000 typed notes it is 0.7 s the first time, 0.04 s after an edit and 0.3 s after a new name.

## Changes from the plan

- There is no AI pass, as you decided.
- Rows, the edit form and the accept dialog are in one file, `FromTextTab.tsx`.
- Event, session and relationship notes aren't read for facts about now. Events are P2.
- "He" and "she" are followed only while they can't mean somebody else.
- A name inside a longer one doesn't count: "Thieves Guild" isn't the note Guild.

## Limits

- **An unusual wording is missed.** "The previous and much loved ruler of X" isn't read, while "The former ruler of X" is.
- Years are typed by hand, and a dated value can't be added beside a plain one. [P2](PHASEP2.md) lifted both.
- A type without a fitting property shows the fact, but the property has to be added in the type editor. Adding it from the row is P4.

## Avasar

Added on 2026-12-22, after they were agreed. No fact has been accepted yet.

- `character.yaml`: `origin: { type: link, target: [ place ], relation: "from" }`. Six characters have a value waiting.
- `character.yaml`: `kind: member` on `faction`. `faction.yaml`: `kind: leads, inverse: true` on `leader` and `leaders`. Members and leaders now count as such on boards and in the graph.
- `faction.yaml`: `operates_under: { type: link, target: [ faction ], relation: "operates under", kind: vassal }`.
- A note `The Council` beside the Triumvirate's, with `operates_under: "[[The Saxum Triumvirate]]"` and no text yet. The 13 council members' facts now point to it and are ticked.

This added no hints: 17 before and after.

## Tests

17 new tests in `packages/core/test/phaseP1.test.ts`, mostly tables of sentences with the expected fact or none. They include undo to identical files, years at the right dates, and the check that `prose.yaml` and a secret note's name never reach players. All 372 core and 15 desktop tests pass.
