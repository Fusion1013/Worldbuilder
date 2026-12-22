---
title: Worldbuilder — World workbench design
status: draft
version: 0.1
date: 2026-12-22
tags: [design, workbench, planning]
---

# Worldbuilder — World workbench: design and implementation plan

> A panel that answers "what should I work on next?". It lists what a world is missing: notes that are linked but don't exist, notes that are barely written, properties nobody filled in, and nations with no history. It is feature 1 in [FEATURE-SUGGESTIONS.md](FEATURE-SUGGESTIONS.md#1-world-workbench).
>
> Checks finds facts that **contradict** each other. The workbench finds facts that are **absent**.

**In short**

- One new panel, **Workbench**, with five tabs: Next, Wanted, Unfinished, Fields and Coverage.
- Everything is computed from the notes. Only three things are ever stored, all in the vault: which fields a type should have, what the user marked "not needed", and a small optional settings file.
- Five phases, W0 to W4. Each one is useful without the next.
- **W0 is a bug fix to do whatever happens to the rest.** Links inside tables are misread today, and that can show players the name of a secret note ([§3.1](#31-links-inside-tables-are-misread)).

---

## 1. Goals and non-goals

### 1.1 Goals

- **B1. Show absences, ranked.** The first row should be worth doing. A thin nation comes before a thin mineral.
- **B2. Close the gap where it is shown.** Create the note, fill the field or relink from the row, without hunting for the note first.
- **B3. Explain every row.** "2 words · 7 notes link here", never a bare score.
- **B4. The vault stays the database** ([DESIGN.md §1](DESIGN.md#1-vision)). Results are never written into notes, and shared decisions sync with the vault.
- **B5. Let the user say "that's fine".** A list that keeps showing things nobody intends to fix stops being read.
- **B6. Work in any world.** Nothing depends on Avasar's folders or type names. Those are defaults that can be changed.

### 1.2 Non-goals

- **Reading facts out of prose.** "Led by [[X]]" in a sentence becoming a `leader` property is feature 2. The workbench only shows that `leader` is empty.
- **Contradictions.** They stay in Checks.
- **Task management.** No assignees, due dates or progress history. Existing `todo` and `editors` properties are read, not replaced.
- **Judging quality.** Word counts say a note is short, not that it is bad.

---

## 2. What the Avasar vault shows

Measured on `worlds/AvasarVault-Worldbuilder` on 2026-12-22 with the app's own parser. Templates are left out, and the table-link bug is corrected for. These numbers settled several design choices.

| Finding | Numbers | What it decided |
|---|---|---|
| Wanted notes | 95 targets. Only 17 are linked from two or more notes | A link count alone leaves 78 ties, so ranking needs more than that ([§5.1](#51-wanted-notes)) |
| Thin notes, one limit for all | 173 of 443 typed notes have under 25 words of prose. That includes 32 of 36 events and all 24 months and weekdays | The limit is set **per type**. Lower limits for events and calendar types bring it to 116 |
| Normal length varies by type | Median words: event 12, material 23, character 38, plane 94, faction 118, nation 746 | Same |
| Unfinished markers | 52 `todo`, 51 `draft`, 36 `"QUOTE"`, 21 placeholder images, 16 notes with a `?` table cell, 12 `IMAGE HERE`, 4 `TBD` | Markers are a list the user can edit |
| Thin (with those lower limits) or marked | 202 notes | Long enough to need ranking, grouping and "not needed" |
| Nation from properties only | No nation found for 42 of 46 characters, 29 of 45 factions, 6 of 34 cities | Properties alone make a misleading grid |
| Nation from properties, then folder | No nation found for 0 characters, 3 factions, 0 cities | Fall back to the folder, and show that it was inferred ([§5.4](#54-coverage)) |
| Leaders are stored two ways | The faction type has both `leader` and `leaders` | An expected field can name alternatives |

The word counts here leave out infoboxes, tables, headings and placeholders. That is why 173 is higher than the 105 in FEATURE-SUGGESTIONS.md.

**Can a missing note's type be guessed?** I tested this on notes that do exist, by guessing each one's type from the links to it:

| Clue | Right | Use |
|---|---|---|
| The property that links to it (`leaders`, `regions`) | 101 of 129 (78 %) | Fill in the type |
| The heading above the link ("Cities", "People") | 80 of 138 (58 %) | Offer it as a suggestion |
| Other links on the same line | 23 of 121 (19 %) | Not used |

Only 14 of the wanted links in Avasar come from a property, and 9 targets have a useful heading. For most wanted notes the user will pick the type. The design says so in the dialog instead of filling in a poor guess.

**Speed.** Counting words in all 507 notes took 14 ms, and in the 10,001-note stress vault 62 ms. Finding unresolved links took 1 ms and 14 ms. No worker or background index is needed.

---

## 3. What has to be fixed first

### 3.1 Links inside tables are misread

Inside a Markdown table, Obsidian requires the `|` in a link to be escaped: `[[Gulstad, City of Gold\|Gulstad]]`. Several parsers split on `|` without removing the backslash, so they look for a note called `Gulstad, City of Gold\`.

| Effect | Evidence |
|---|---|
| **Secret names can reach players.** The redactor doesn't recognise the link, so it leaves it as written | Reproduced in memory: in a player vault, a table link to a secret note "Hidden Cult" shown as "the cult" came through whole, while the unescaped forms were redacted. Avasar has 3 such links from visible notes to GM-only ones |
| Links look broken when they aren't | 268 links in Avasar. The wanted list would have 262 entries instead of 95 |
| Backlinks and graph links are lost | 1,242 note-to-note links found, 1,412 with the fix |

The fix is one shared function in `links.ts`, `splitLink(inner)`, that returns target, heading and shown text and treats `\|` as `|`. These places use it instead of their own split:

- [`links.ts`](../packages/core/src/links.ts) `parseInner`
- [`linking.ts`](../packages/core/src/linking.ts) `wikilinkSpans`
- [`secrets.ts`](../packages/core/src/secrets.ts): `redactLinks`, the board check in `isHidden`, and both reference scans in `playerFiles`
- [`dataview.ts`](../packages/core/src/dataview.ts) `mkLink`, and `resolveAsset` in [`vault.ts`](../packages/core/src/vault.ts)
- [`query.ts`](../packages/core/src/query.ts) link terms, and [`render.tsx`](../apps/desktop/src/markdown/render.tsx) (`Embed`, `wikilink`)

Many smaller patterns read a link out of a property. Instead of changing each, name lookup (`resolve`, `resolveLoose`, `resolveAsset`) ignores a trailing backslash, which no file name can end in.

Any code that **writes** a link into a table row must write `\|`.

---

## 4. Data model

### 4.1 `expected` in a type schema

```yaml
# _worldbuilder/types/nation.yaml
expected:
  fields: [ capital, ruler, government, languages, fc-date ]
  words: 100
  ask: { ruler: "Who rules {title}?" }     # optional, see §5.5

# _worldbuilder/types/faction.yaml
expected:
  fields: [ leader | leaders, region | base_of_operations, kind ]

# _worldbuilder/types/month.yaml
expected: { words: 0 }                     # never thin
```

| Key | Meaning |
|---|---|
| `fields` | Properties a finished note has. `a \| b` means either will do. Built-in properties such as `fc-date`, `coords` and `image` are allowed |
| `words` | Fewer words of prose than this is thin. `0` turns the check off. Default 25 |
| `ask` | The question for a missing field, when the built-in wording doesn't suit |

**Inheritance.** Each of the three keys comes from the nearest type that sets it, as `anchor` does. A subtype's list replaces its parent's. In Avasar `deity` extends `character`, and a god shouldn't be expected to have a `home`.

**Why a list, when FEATURE-SUGGESTIONS.md proposes a flag on each field?** A flag can't mark `fc-date` or `coords`, which aren't schema fields. It can't say "either of these". And a subtype redefining a field replaces it whole, so marking the inherited `region` would mean copying its definition.

**What counts as filled.** The property, or any dated version of it (`ruler@1040`), has a value other than an empty one, `?`, `-` or a marker text.

### 4.2 `not-needed` on a note

```yaml
not-needed: [ ruler, words ]     # this nation has no ruler, and is meant to be short
```

Names of expected fields, or `words`, `image` or a marker. `not-needed: all` keeps the note off the workbench. On a nation, `lore notes` means it's meant to have no lore, and `history` that gaps in its history are fine.

It lives in the note, so it survives renames, syncs to the other editors, can be undone, and can be read in Obsidian. Checks keeps its dismissals in local storage, where they stay on one computer. That suits hints about possible mistakes, but "Drufali has no ruler" is a decision about the world.

`not-needed` is always removed from the player vault. It could tell players that something exists.

### 4.3 `_worldbuilder/workbench.yaml`

Optional. Without it the defaults below apply. The app creates it when the user first changes a setting.

```yaml
exclude: [ "01 - Resources" ]            # folders to leave out; templates always are
markers:
  properties: [ todo, draft ]
  text: [ TBD, TBA, TODO, QUOTE, IMAGE HERE ]
  images: [ placeholder.png ]
ignore-links: [ small city ]             # wanted targets nobody intends to write
coverage:
  columns: nation                        # default: nation, else region
  rows: [ city, character, faction, event, language, lore ]   # each counts its subtypes too
  leave-out: [ deity ]                   # subtypes no row counts
  via: [ region, regions, at, place, home, seat, base_of_operations, faction, house, part-of ]
history-gap: 100y
name-suffixes: [ Overview ]              # left off names in questions and near matches
```

FEATURE-SUGGESTIONS.md expected no new files. This one is needed because `ignore-links` has no note to live in, and markers and coverage belong to the whole world. It follows `environment.yaml` and `relations.yaml`: parsed in `rebuildWorld` and edited through undoable mutations. Unlike most settings files it must not reach players, because `ignore-links` can hold secret names. `playerFiles` copies settings files as they are, so it needs a line that skips this one.

---

## 5. The five tabs

### 5.1 Wanted notes

Links whose target is neither a note nor a file.

**Grouping.** Targets are compared by file name, ignoring case, folder and `.md`, so `Taundor` and `Places/Taundor` are one row.

**Ranking**, in order:
1. number of different notes that link to it
2. whether a property links to it, since then a fact is broken as well as a sentence
3. number of links
4. how many notes link to the notes that mention it

**A row** shows the name, "8 notes, 11 links" and its first mention. Opening it lists every mention with its sentence. Clicking a mention opens that note at that line.

| Action | What it does |
|---|---|
| **Create…** | Opens the existing New note dialog with name, type and folder filled in |
| **Link to existing…** | Points every mention at a note that exists, keeping the text shown. One undo step |
| **Not needed** | Adds it to `ignore-links` |

**Type and folder.** The type comes from [§2](#2-what-the-avasar-vault-shows): filled in from a property, suggested from a heading, otherwise left for the user. A name like `1254APC - Erudi Founding` suggests an event with its year as `fc-date`. The folder is one already holding notes of that type, choosing the closest to the notes that mention it, so a character from Ohkyr lands in Ohkyr's `People` folder. `createLinked` in the Text view then uses the same function.

**Near matches.** Some wanted notes exist under another name: `Raazhan Dominion` is wanted, and `Raazhan Dominion Overview` exists. When a target equals an alias, or equals a title without a `name-suffixes` ending, the row leads with **Link to Raazhan Dominion Overview**. Obsidian doesn't follow aliases in links, so the links are rewritten: `[[Raazhan Dominion Overview|Raazhan Dominion]]`, with `\|` in tables.

**Dates.** Bare dates such as `1121 APC` are collected in one closed group at the end.

**Secrets.** When every mention is in a GM-only note, property or callout, the row says "only in GM-only text" and the new note starts with `secret: true`.

### 5.2 Unfinished notes

One row per note, with every reason it is listed:

| Reason | When |
|---|---|
| Thin | Fewer words of prose than its type's `words` |
| To do | A marker property is set. The text of `todo` is shown |
| Placeholder | A marker text or image, or a table cell holding only `?` |
| Open tasks | Unticked `- [ ]` lines |

**Prose** is the `description` property plus the body, without infobox callouts, tables, headings, embeds, code, comments and marker texts. Empty headings are shown as a detail, but don't list a note by themselves, because templates create them.

**Order.** Most linked first, then fewest words. The tab can group by type, filter by reason, and show **Nothing links here**, which is off at first (129 notes in Avasar).

**Actions.** Open in Text, **Not needed**, and on a type group **Set the length for this type…**, which writes `expected.words`. That matters in worlds like the Erathis sample, where 254 of 281 typed notes are short on purpose, most of them people in a family tree.

Maps, boards and relationship notes are never thin: their content is data.

### 5.3 Fields

Which expected fields are filled, by type.

- **By type:** a row per type with its note count, share filled, and a bar for each expected field, emptiest first.
- **Fill in:** choosing a field lists the notes missing it, most linked first, each with the right input beside it: a note picker limited to the field's target types, a date, a number, a list. Enter saves and moves to the next one. This reuses the inputs in [`PropertyInputs.tsx`](../apps/desktop/src/PropertyInputs.tsx), and each value is its own undo step.
- **Set up:** a type without `expected.fields` shows **Choose the expected fields…**, a tick list of its fields with how many notes already have each one. The type editor gets the same column.
- **In the note panel:** one line, "4 of 6 expected fields", that opens to the missing ones. Hidden when the type expects nothing.

A field marked `not-needed` counts as neither filled nor missing.

### 5.4 Coverage

A grid of nations against note types. Each cell has a number, and a darker shade for a higher one. The number is always there, so the grid never relies on color alone.

**Which nation a note belongs to**, first match wins:
1. **Properties:** follow the `via` properties up to five steps, stopping at a column note. A faction in a city in Saxum is Saxum's. A list such as a language's `regions` counts in every nation it names
2. **Borders:** the note's place is inside the column note's shape
3. **Folder:** the note is inside the column note's folder, but only if no other column note lives in that folder. In the Erathis sample all three regions share `Places/`, so folders say nothing there

Values are read at the world's present date, and dead people and past events still count. The grid measures what is written, not who is alive.

A cell shows how many of its notes were placed only by folder ("27, 27 by folder"). **Write these as properties…** previews and sets `region` on them in one undo step, which turns a guess about folders into a fact that maps, queries and boards can use. It is offered only for types that have a link field to a region or place.

- **Empty cell:** creates a note of that type with its nation filled in.
- **Filled cell:** lists its notes under the grid.
- **No nation:** the last column. Types that don't belong to a nation, such as deities and materials, are left out by leaving them out of `rows`.

**History** is a second grid: the same columns, with centuries down the side, counting dated notes. In Avasar it would show 32 of 36 events in Saxum, and nothing dated between 308 and 1167 APC.

### 5.5 Next: questions

The first tab once it exists. It shows five questions, and **More** adds five.

| Gap | Question |
|---|---|
| An expected field | "Who rules Drufali?" |
| A wanted note | "What is Akmé? 4 notes mention it." |
| A thin note many others link to | "7 notes link to Raazhan Dominion, which has 2 words. What is it like?" |
| An empty coverage cell | "Which factions matter in the Osirion Emirate?" |
| A gap in a nation's history | "What happened in Ohkyr between 308 and 1167?" |

**Wording** comes from the type's `ask`, then a built-in list for common properties (`ruler`, `capital`, `home`, `leader`, `founded`), then "What is the *government* of X?".

**Names.** "Who rules Ohkyr Dominion Overview?" reads badly. A question uses `fc-display-name`, else an alias the title starts with, else the title without a `name-suffixes` ending.

**Choice.** Questions are ranked by how many notes link to the subject, then mixed so that no kind of gap and no single note takes more than two of the five. The day adds some luck to the ranking, so the list stays the same all day and changes tomorrow.

**Answering** happens on the card: an input for a field, **Create…** for a note, **Write…** for text. **Not needed** is always there, and **Another** swaps the question until the panel closes.

---

## 6. The panel

```text
┌ Workbench ─────────────────────────────────────────────┐
│ Next │ Wanted 95 │ Unfinished 202 │ Fields │ Coverage   │
│ ☐ Only notes matching the filter                        │
├─────────────────────────────────────────────────────────┤
│ Taundor                     8 notes · 11 links          │
│   …"the cataclysm that destroyed Taundor"…              │
│                 [Create…] [Link to existing…] [⋯]       │
│ Siar Wilds                  5 notes · 8 links           │
└─────────────────────────────────────────────────────────┘
```

- **Its own panel, not a tab in Checks.** FEATURE-SUGGESTIONS.md suggests a Checks tab as a first slice. I recommend against it: Checks already has four tabs in a narrow panel, the coverage grid needs width, and moving it later would mean migrating saved layouts. Registering a panel takes one entry in [`panels.ts`](../apps/desktop/src/workspace/panels.ts). Checks gets a link to it.
- **Where it opens:** as a tab beside the Map, like Table. The note panel stays visible on the right, so clicking a row shows the note without losing the list.
- **GM only**, and never built from the player vault.
- **No badge in the toolbar.** Missing things aren't errors, and a permanent "202" would only nag.
- **Filter:** the shared filter can narrow every tab, so `region = [[Saxum Sovereignty Overview]]` gives one nation's list. For wanted notes it applies to the notes that mention them. Off at first.
- **Remembered:** the tab, grouping and scope are panel parameters, saved with the layout.
- **Keyboard:** arrows move between rows, Enter opens, and row actions can be reached with Tab. `workbench` joins `KEYBOARD_PANELS`, so the map's shortcuts stay quiet.
- **Empty lists** say what was checked: "Every link leads to a note."

---

## 7. Architecture

### 7.1 Core: `packages/core/src/workbench/`

Pure functions over a `Vault`, with no UI, like `relations/checks.ts`.

| File | Holds |
|---|---|
| `settings.ts` | Parsing and writing `workbench.yaml`, and its defaults |
| `facts.ts` | What one note says by itself: words, markers, open tasks, empty headings |
| `wanted.ts` | Wanted notes, near matches, `relinkMutations` |
| `guess.ts` | Type and folder for a missing note |
| `unfinished.ts` | Reasons and ranking |
| `expected.ts` | Filled and missing fields, by note and by type |
| `coverage.ts` | Which column a note belongs to, the grid, the centuries, `placeMutations` |
| `questions.ts` | Gaps to questions, wording, the daily choice |

```ts
export interface NoteFacts { words: number; markers: Marker[]; openTasks: number; emptyHeadings: string[] }
export function noteFacts(vault: Vault, n: NoteRecord): NoteFacts;            // cached

export interface Wanted {
  key: string; target: string;
  mentions: { path: VaultPath; property?: string; line?: number; text: string; secret: boolean }[];
  notes: number; near?: VaultPath; date?: boolean; secretOnly: boolean;
}
export function wantedNotes(vault: Vault, scope?: Predicate): Wanted[];
export function guessNote(vault: Vault, w: Wanted): { type?: string; sure: boolean; folder: string; props: Record<string, unknown> };
export function relinkMutations(vault: Vault, w: Wanted, to: VaultPath): Mutation[];

export type Reason = { kind: "thin" | "todo" | "placeholder" | "tasks"; text: string };
export function unfinishedNotes(vault: Vault, scope?: Predicate): { note: NoteRecord; reasons: Reason[]; words: number; links: number }[];

export function expectedOf(vault: Vault, n: NoteRecord): { filled: string[]; missing: string[]; notNeeded: string[] };
export type Membership = { column: VaultPath; how: "property" | "border" | "folder" }[];
export function memberOf(vault: Vault, n: NoteRecord): Membership;
```

**Changes elsewhere in core**

- `schema.ts`: `expected` in `TypeSchema`, `parseSchema`, `SchemaSet.resolve`, `SchemaDraft` and `writeSchemaText`
- `vault.ts`: `workbench` settings, parsed in `rebuildWorld`
- `secrets.ts`: always drop `not-needed`, and leave `workbench.yaml` out of `playerFiles`, and `expected` out of the type files in it
- `index.ts`: exports

### 7.2 Caching

- **Per note:** a `WeakMap` keyed by the `NoteRecord`. The vault makes a new record whenever a file changes, so an old entry can never be read and nothing needs clearing. The map is replaced when the settings change.
- **Across notes:** results are worked out once per `vault.version`, and only while the panel is showing. The React side uses `useDeferredValue`, so saving in the Text view never waits for the workbench.

| Measure | Target |
|---|---|
| First opening, 10,000 notes | under 250 ms |
| After one edit, 10,000 notes | under 50 ms |
| Avasar, any tab | under 40 ms |

Long lists show 100 rows and a **Show more** button.

### 7.3 Desktop: `apps/desktop/src/workbench/`

`WorkbenchView.tsx` (tabs, scope), `WantedTab.tsx`, `UnfinishedTab.tsx`, `FieldsTab.tsx`, `CoverageTab.tsx`, `NextTab.tsx`, and `workspace/panels/WorkbenchPanel.tsx`, which reads the workspace store.

Also touched: `panels.ts`, `model.ts` (`KEYBOARD_PANELS`, `createLinked`), `NewNoteDialog.tsx` (a suggested type, a GM-only tick box), `NotePanel.tsx` (the completeness line), `SchemaEditor.tsx`, `RegionChecks.tsx` (the link), `styles.css`.

All edits go through `run(label, mutations)`, so every action can be undone.

---

## 8. Implementation plan

| Phase | Delivers | Size | Needs |
|---|---|---|---|
| **W0** | Table links read correctly everywhere; the leak closed | S | — |
| **W1** | The panel, with Wanted and Unfinished | M | W0 |
| **W2** | Expected fields and Fill in | M | W1 |
| **W3** | Coverage and history grids | M | W1 |
| **W4** | Questions | S | W2, W3 |

W2 and W3 don't depend on each other. If only part gets built, W0 and W1 are the first slice FEATURE-SUGGESTIONS.md asks for.

### W0. Links inside tables

1. Add `splitLink` to `links.ts`, with tests for `\|`, headings, block ids and embeds.
2. Use it in the places listed in [§3.1](#31-links-inside-tables-are-misread).
3. Add escaped links, embeds and properties to the Phase 6 leak tests.
4. Check that Dataview tables, the graph, backlinks and the Text view's link warnings agree on a table-heavy note.

*Done when:* a table link to a GM-only note is redacted in every player output, and Avasar's unresolved targets drop from 262 to 95.
*Status: built* (2026-12-22, see [PHASEW0.md](PHASEW0.md)).

### W1. Wanted and Unfinished

1. `settings.ts`, and `expected.words` in `schema.ts` (parse, inherit, write).
2. `facts.ts`, `wanted.ts`, `guess.ts`, `unfinished.ts`, with tests.
3. `not-needed`: read it, write it, and drop it for players. Leave `workbench.yaml` out of the player vault.
4. The panel, its two tabs, the filter scope and saved parameters.
5. The New note dialog's suggested type and GM-only tick box. `createLinked` moves to `guess.ts`.
6. **Link to existing**, with a preview of every changed line.
7. The link from Checks, then `PHASEW1.md`.

*Done when:* in Avasar, Taundor, Siar Wilds and Akmé lead the wanted list; creating Taundor from its row removes the row and fixes its 11 links; linking `Raazhan Dominion` to its Overview is one undo step; and "Not needed" survives a restart and shows in the note's properties.
*Status: built* (2026-12-22, see [PHASEW1.md](PHASEW1.md)).

### W2. Expected fields

1. The rest of `expected` in `schema.ts`, and `expected.ts`.
2. The Fields tab: by type, then Fill in.
3. **Choose the expected fields…** and the type editor's column.
4. The note panel's completeness line.
5. Starter schemas get `expected` for city, region, character and faction. Existing worlds aren't changed.
6. Propose `expected` for Avasar's types. This edits the user's vault, so it is shown and agreed first.

*Done when:* `home` can be filled in for ten Avasar characters without leaving the panel or touching the mouse, each as its own undo step, and a dated `ruler@1185` counts as filled.
*Status: built* (2026-12-22, see [PHASEW2.md](PHASEW2.md)).

### W3. Coverage

1. `coverage.ts`: `memberOf`, the grid, the centuries.
2. The two grids, the cell lists, and creating from an empty cell.
3. **Write these as properties…**, with a preview.
4. A small settings form for columns and rows.

*Done when:* the grid agrees with [§2](#2-what-the-avasar-vault-shows) (no nation for 0 characters, 3 factions and 0 cities), Erathis places nothing by folder, and writing the 27 folder-placed Saxum characters as properties is one undo step after which none of them is "by folder".
*Status: built* (2026-12-22, see [PHASEW3.md](PHASEW3.md)).

### W4. Questions

1. `questions.ts`: gaps from every tab, wording, names, the daily choice.
2. The Next tab, answering on the card, **Not needed** and **Another**.
3. Next becomes the tab a new layout opens on.

*Done when:* five questions about Avasar read as natural English with no "Overview" in them, cover at least three kinds of gap, stay the same when the panel is reopened, and answering one replaces it.
*Status: built* (2026-12-22, see [PHASEW4.md](PHASEW4.md)).

---

## 9. Testing

| Area | Approach |
|---|---|
| Links | Table-driven cases for `splitLink`. The same body read by `bodyLinks` and `wikilinkSpans` gives the same targets (fast-check) |
| Secrets | The leak scan gains escaped links, `not-needed` and `workbench.yaml`. The workbench is never built from a player vault |
| Facts | Small notes for each rule: infobox, tables, `?` cells, code, CRLF files, unclosed fences |
| Wanted | Grouping, ranking, near matches, dates, secret-only. Relinking changes only the links: undo gives back identical bytes, and table links stay escaped |
| Expected | Inheritance, alternatives, dated values, `not-needed`, writing a schema back without losing comments |
| Coverage | Each rule and their order, loops in `via`, shared folders, notes in several nations |
| Questions | Same day, same list; no note more than twice; names with aliases and suffixes |
| Speed | `scripts/bench-index.ts` gains a workbench pass over the stress vault |
| By hand | The web build on Erathis and Avasar, as in earlier phases |

`worlds/` isn't in this repository, so automated tests use small made-up vaults that copy Avasar's patterns. The Avasar numbers in this document are checked by hand.

---

## 10. Decisions

| # | Decision | Chosen | Alternatives | Reason |
|---|---|---|---|---|
| D-W1 | Where it lives | Its own panel from the first phase | A tab in Checks, moved later | The grid needs width, and saved layouts wouldn't need migrating |
| D-W2 | Expected fields | A list on the type | A flag on each field | Allows built-in properties, alternatives and clean inheritance |
| D-W3 | "Not needed" | In the note, shared | Local storage, like Checks | Avasar has four editors, and it is a fact about the world |
| D-W4 | Ranking | Ordered reasons the row can show | A weighted score | A score can't be explained or argued with |
| D-W5 | What is thin | A length per type | One limit; a share of the type's median | One limit flags every event. A median hides a type where everything is a stub |
| D-W6 | Notes with no region property | Inferred from the folder, and labelled | Properties only; folders silently | Properties alone miss 42 of 46 characters. An unlabelled guess would pass as fact |
| D-W7 | Guessing a type | Only from properties and headings | Always guess | Guessing from neighbouring links was right 19 % of the time |

## 11. Risks

| Risk | Answer |
|---|---|
| The list is long and discouraging | Ranked, five questions at a time, no badge, and easy to say "not needed" |
| Filling fields for the sake of the bar | No overall score for the world, and nothing is expected until the user chooses it |
| Overlap with feature 2 | The workbench finds the empty field. Feature 2 can later add "found in the text: …" to the same row |
| Relinking changes many notes | A preview first, one undo step, and only the link text is touched |
| W0 changes counts elsewhere | Expected: graphs and backlinks gain links that were always written. Noted in the phase report |

## 12. Questions

### 12.1 Resolved (2026-12-22)

| Question | Answer |
|---|---|
| Should `not-needed` be a property in the notes, or kept in `workbench.yaml`? | In the notes ([§4.2](#42-not-needed-on-a-note)) |
| Do `draft: true` notes belong in Unfinished? | Yes, with a reason filter to hide them ([§5.2](#52-unfinished-notes)) |

### 12.2 Open

| # | Question | Leaning |
|---|---|---|
| 1 | Should coverage columns also allow continents or cultures? | One column type at a time, chosen in settings |
| 2 | Should `editors` give each person their own list? | Later, with feature 12. Until then the filter `editors = Fusion` does it |
| 3 | Are Avasar's bare date links (`1121 APC`) meant to become notes? | Assume not. If they should lead to the timeline, that is a separate change |
