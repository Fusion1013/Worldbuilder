# Phase W2 report: expected fields

Date: 2026-12-22. Scope (from [WORKBENCH.md §8](WORKBENCH.md#w2-expected-fields)): say what notes of each type should have, and fill in what's missing.

**Built**, and Avasar's types have their lists ([below](#avasars-lists)).
- **Checked by hand** in the web build, on a copy of Avasar's text files.
- **Not checked by hand:** the native window, yes/no fields, dates, numbers and images in Fill in, and **Restore**.

## What it does

- **Workbench ▸ Fields** lists the types, with a bar for each expected field, emptiest first. Nothing is expected until you choose it: **Choose the expected fields…** shows a tick list with how many notes have each field now.
- **Fill in:** click a field to get the notes without it, most linked first, each with the right input beside it. Enter saves and goes to the next note. In a list, Enter adds one, and Enter on the empty box moves on. Filling in `home` for ten characters took no mouse, and each was its own undo step.
- **A filled note stays in the list** with a ✓ until you leave, so a slip can be put right.
- **Not needed** says a note goes without a field on purpose. It then counts as neither filled nor missing.
- **In the note panel**, one line says "4 of 6 expected fields" and opens to the missing ones. Clicking one goes to its input.
- **In the type editor**, a new **Exp.** column does the same as the tick list, with inherited fields below.

## How it's stored

`expected.fields` in the type's file, as planned in [WORKBENCH.md §4.1](WORKBENCH.md#41-expected-in-a-type-schema). Comments in the file are kept.
- `leader | leaders` means either will do. The tick list keeps such pairs together, but they are made in the file.
- A type without its own list uses its parent's. In Avasar, `deity` therefore gets `character`'s list until it has its own.
- A dated value (`ruler@1185`) counts. An empty value, `?`, `-`, `TBD` and `placeholder.png` don't.
- `expected.ask` is read already, for the questions in W4.

New worlds start with lists for city, region, character and faction. Existing worlds aren't changed.

## Changes from the plan

- **Players' copies of type files leave out `expected`.** The plan missed this: a question such as "Who poisoned the king?" would have reached them.
- Choices from a list are saved on Enter or on leaving the box, not on each arrow key as in the note panel. Otherwise the first arrow press would have saved the wrong one.

## Limits

- Coordinates and borders can't be typed in Fill in. Their rows say how to place them on the map.
- Fill in writes the undated property. A value that starts on a date is added in the note panel.

## Avasar's lists

Added on 2026-12-22, after they were agreed: two lines at the end of 13 type files, nothing else changed. The lists come from what the notes already use. The last column is how many notes lacked each field that day.

| Type | Notes | Filled | Expected fields, and how many notes lack them |
| --- | --- | --- | --- |
| character | 46 | 35 % | faction 46, home or region 42, species 37, rank 16, description 8 |
| faction | 45 | 37 % | leader or leaders 41, description 31, region or base_of_operations 29, rank 26, kind 14 |
| city (and town) | 34 (4) | 47 % (50 %) | ruler 28, description 21, size 18, population 17, region 6 |
| species | 28 | 29 % | description 28, image 19, environment 18, creature_type 15 |
| nation | 10 | 36 % | ruler 7, government 7, fc-date 7, languages 6, capital 5 |
| plant | 46 | 64 % | environment 46, rarity 7, properties 7, description 7 |
| plane | 22 | 69 % | description 19, attuned_god 6, celestial_body 2, kind 0 |
| material | 47 | 76 % | description 28, properties 17, rarity 1, kind 0 |
| language | 18 | 92 % | regions 3, language_group 0 |
| deity | 16 | 97 % | dtitle 1, plane 1, rank 0, essence 0 |
| event (and war) | 36 (1) | 98 % | region or at 1, description 1, fc-date 0 |

The counts for city and event leave out town and war, shown in brackets. `month` and `weekday` got `words: 0`, since their content is their properties. That took Unfinished from 260 notes to 236.

Worth a second look: no plant has an `environment` and no species a `description`, so those may be fields you don't use. Untick them under **Workbench ▸ Fields ▸ Change…**.

## Tests

342 core tests (7 new in `phaseW2.test.ts`) and 15 desktop tests pass, with both type checks and the web build. The population test "a 1,000-year run takes under 50 ms" still fails on some runs: 1 of 3 when run alone. This phase doesn't touch that code.
