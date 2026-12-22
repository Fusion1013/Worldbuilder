---
title: Worldbuilder — Prose to structure design
status: draft
version: 0.5
date: 2026-12-22
tags: [design, prose, relations, workbench, planning]
---

# Worldbuilder — Prose to structure: design and implementation plan

> A review queue of facts that a world's sentences already state and its properties don't. Each suggestion shows the sentence it came from, and the user accepts, edits or rejects it. It is feature 2 in [FEATURE-SUGGESTIONS.md](FEATURE-SUGGESTIONS.md#2-prose-to-structure).
>
> The [workbench](WORKBENCH.md) finds the empty field. This finds the sentence that fills it.

**In short**

- One new Workbench tab, **From text**, and a "found in the text" line wherever the workbench shows an empty field.
- Suggestions come from rules: a cue such as "led by", a link or known name beside it, and a check that the field accepts that type of note. **Nothing is written without a click.**
- **"Was" matters as much as "is".** Ten of the 30 memberships found in Avasar's prose are former ones. Writing those as plain values would be wrong, so past facts are written with dates or not at all ([§4.3](#43-now-then-and-unknown)).
- Avasar's event notes turned out to be the best source. All 20 membership changes found in them were right, and they come with dates.
- One small file is added, `_worldbuilder/prose.yaml`, which remembers what was rejected.
- Four phases, P1 to P4. P1 ([report](PHASEP1.md)), P2 ([report](PHASEP2.md)), P3 ([report](PHASEP3.md)) and P4 ([report](PHASEP4.md)) are built. There is no AI pass: rules only ([§9](#9-no-ai-pass)).

---

## 1. Goals and non-goals

### 1.1 Goals

- **S1. Never write alone.** Every value is accepted by a person who has seen the sentence.
- **S2. Rather miss a fact than invent one.** A rule that is often wrong is removed or narrowed, even if it finds more.
- **S3. Show the evidence.** The sentence, the note it is in, and the words that triggered the rule. No score.
- **S4. Say each thing once.** Four sentences stating one fact are one suggestion with four sources. A rejected suggestion stays away.
- **S5. The vault stays the database** ([DESIGN.md §1](DESIGN.md#1-vision)). Suggestions are computed, never stored. Accepted ones become ordinary properties.
- **S6. Work in any world.** Fields and target types come from the schemas. Cue words can be added to.
- **S7. Keep secrets.** A fact read from GM-only text never reaches a player-visible property without a warning.

### 1.2 Non-goals

- **Rewriting prose.** The only change to a body is turning a name into a link, or a callout into a rendered infobox, when asked.
- **Understanding text.** Rules match patterns. Irony, rumour and unreliable narrators are the reader's job, which is why there is a review.
- **Creating notes.** A name with no note belongs to the Wanted tab.
- **Other languages than English,** at first. The rules are data, so others can be added.
- **Judging which source is right.** When text and property disagree, both are shown.

---

## 2. What the Avasar vault shows

Measured on `worlds/AvasarVault-Worldbuilder` on 2026-12-22 with the app's own parser and a throwaway rule prototype, leaving out templates and the folders the workbench skips.

> **How far to trust the precision figures.** I labelled the results myself, in one pass, and wrote the rules after reading many of the same notes. Expect worse results on text the rules haven't seen. P1 measures that ([§8](#p1-first-slice)).

### 2.1 What is there

| Finding | Numbers | What it decided |
|---|---|---|
| The fields are empty | `faction` 62 of 62 characters (deities included), `home` 62 of 62, `region` 58 of 62. `leader` or `leaders` 41 of 45 factions, `region` 29 of 45 | There is something to fill |
| Sentences | 3,939 different ones in 453 typed notes. 1,136 hold a link | Small enough to read all of them each time |
| The same sentence twice | 249, mostly the `description` property repeated in the body | Read both, and merge |
| Suggestions found by the prototype | 82 different ones, from 96 matches | A queue a person can finish in one sitting |
| Already in the properties | 10 of 82 | Hide them |
| Wrong | 3 of 82 | [§2.2](#22-what-went-wrong) |
| No field for it in Avasar's types | 7 of 82: "from", "born in", "child of" | Say so, and offer to add the field. Never use the nearest one instead |
| Characters who would get a faction | 31 of 46: 20 of them current from their own text, the rest former or found only in events. About 6 more lead one | The relation boards get something to draw |
| Factions without a leader who would get one | 6 of 41 | Most factions name no leader in their text. The Next tab still has to ask |
| `home` | **0 found** | See below |

**`home` can't come from Avasar's text.** FEATURE-SUGGESTIONS.md lists it in the first slice. The field's label is "lives in", and the prototype found no sentence that says where someone lives. It found where people are *from* and were *born*, which is a different fact. The rule is still built, because other worlds will have such sentences, but in Avasar it will find nothing.

### 2.2 What went wrong

| Case | Example | Rule it led to |
|---|---|---|
| A pronoun about something else | "It is ruled by the Queen of Winter", in the overview of the continent Elisus, is about an empire named earlier | "It", "he" and "they" mean the note's subject only when no other note of a fitting type was named since the last heading |
| A subgroup | "Leader of the \[\[The Registran#Bracchium Artifex\|Artifex\]\]" is not the leader of the Registran | A link to a heading is about that part. Show the heading, and never offer leadership from it |
| A part of the subject | "A smaller branch operates out of Drufali" is not the faction's base | "branch", "chapter" and "some of" before the cue stop the rule |
| **Past facts** | "Served on the Triumvirate for 20 years before being expelled" | [§4.3](#43-now-then-and-unknown) |
| Past words, present facts | "has served for over 30 years", "was appointed", "original founder" | A past-tense word alone decides nothing |
| Near names | The text says "Valeriana Cortoun", the note is "Valerian Courtoun" | Not matched by rules |

### 2.3 Events

Avasar's event notes are short and regular: "\[\[A\]\] replaces \[\[B\]\] on \[\[The Saxum Triumvirate\]\]", with a date in `fc-date`. The prototype found 11 people joining and 9 leaving, all 20 right. FEATURE-SUGGESTIONS.md doesn't mention this source. It gives both ends of a membership with dates, which is what the timeline and dated boards need.

Also, 36 of 37 events have no `participants`, and 25 of those link people or factions in their text, 59 links in all.

### 2.4 Dates

| Finding | Numbers | What it decided |
|---|---|---|
| Years written in prose | 91, in 32 notes. About half are inside links | Read the shown text of links too |
| Notes with a year in the text and no `fc-date` | 22 | Many of those years date something else, such as a wall or a war, so a date needs a cue: "was founded in", "born in", "died in" |
| Forms | `1254 APC`, `1254APC`, `253 BPC` | Built from the calendar's eras |
| Relative | 22 sentences such as "35 years ago" | Not offered. They depend on when they were written |

Reading dates also finds mistakes. Valerian Blackwood's text says 1270 where the event it links to is in 1370. Celeste Krystof served "over 50 years" by the text, and 32 by the events.

### 2.5 Unlinked mentions

| Way of searching | Mentions | Time |
|---|---|---|
| Today's `unlinkedMentions`, once per note, any case | 997 for 130 names. Noise such as "plants" (99) and the home page's alias (56) | 5.4 s |
| All names in one search, same case, only named things, on sentences | 205, in 66 pairs of notes that aren't linked yet | 23 ms |

Named things are characters, factions, places, events, planes, languages, cultures and items. Of the 66 pairs, 17 come from map notes describing what the map shows, so maps are left out by default.

### 2.6 Infoboxes

47 notes have an infobox callout. An earlier conversion lifted them into properties, and only 7 rows still disagree for real. Six are deliberate (a city's `region` is a mountain range in one and the nation in the other). One is a mistake: Wrᴎgord's population is 23,100 in one and 48,100 in the other. Comparing them is worth little in Avasar, so it comes late and stays small.

---

## 3. What has to be in place first

Nothing here is a bug. These are gaps the feature would fall into.

| Gap | Today | Needed |
|---|---|---|
| **Memberships aren't memberships yet** | Avasar's `faction` field has no `kind`, so the relation graph shows it as "member of" but doesn't treat it as the `member` kind. Boards can't group people by house | Set `kind: member` on `faction`, and `kind: leads, inverse: true` on `leader` and `leaders`. The starter types already do. This edits the user's vault, so it is proposed and agreed first, as W2 did |
| **Writing a dated value** | A plain value is ignored once a dated one exists ([`time.ts`](../packages/core/src/time.ts) `effectiveKey`) | Accepting `faction@1230` on a note with a plain `faction` must say so and offer to date the old value |
| **Reading a date from a sentence** | `Calendar.parse` reads `1254-03-02`, not "1254 APC" | A finder for years with era names, [§5.4](#54-dates) |
| **Searching for many names** | One pass over all notes for each name | One pass for all names, [§5.2](#52-names) |

I checked in memory that an ended membership works: with `faction@1239: "[[F]]"` and an empty `faction@1259:`, the relation graph has the link in 1245 and not in 1200 or 1260. With no date set, the graph shows every value the field ever had, so a former member appears there too. That is how dated relations already behave.

---

## 4. Data model

### 4.1 A suggestion

Computed, never stored.

```ts
export interface Suggestion {
  id: string;                    // note, field, value and date; the same after a restart
  note: VaultPath;               // the note that would change
  field: string;                 // "faction"; "" when the type has no such field
  value: string;                 // a wikilink, a date or plain text
  since?: string; until?: string;
  when: "now" | "past" | "unknown";
  state: "new" | "adds" | "differs" | "no-field";
  sources: Source[];             // at least one
  notices: Notice[];             // "hedged", "subgroup", "secret", "plain-name", "past"
}
export interface Source { note: VaultPath; property?: string; line?: number; sentence: string; cue: [number, number]; rule: string; secret: boolean }
```

The note that changes is often not the note that was read. "Leader of \[\[House Dorofei\]\]" in a person's note fills `leader` on the house.

| State | Meaning | What the row offers |
|---|---|---|
| `new` | The field is empty | Accept |
| `adds` | A list that has other values | Add to the list |
| `differs` | A single value that says something else | Keep both as they are, replace, or date them. Never part of accepting several at once |
| `no-field` | The type has no fitting field | Add the field…, or reject |

A fact the properties already hold isn't shown.

### 4.2 `_worldbuilder/prose.yaml`

Optional, and created by the first rejection or changed setting.

```yaml
rejected:
  - { note: "The Sanctified Host", field: base_of_operations, value: "Drufali", said: [ 8f3a21c0 ] }
off: [ of-region ]               # rules switched off
titles: [ Archmage, Master, Lady, Sir ]   # skipped when comparing names
rules:                           # added cues, see §5.3
  - { field: patron, cues: [ "in the service of", "sworn to" ] }
  # optional: subject and object (types), and on: object to fill the field of the note named after the cue
leave-out: [ map ]               # types whose text isn't read; the workbench's `exclude` applies too
```

**Rejections last as long as the sentence does.** `said` holds a short hash of each source sentence, without link markup, case or punctuation. The suggestion stays away while all its sources are ones already rejected. Rewriting the sentence, or stating the fact somewhere new, brings it back. Linking a name in the sentence doesn't.

**Why a file, when `not-needed` lives in the note?** "This nation has no ruler" is a fact about the world and belongs in the note. "This rule misread that sentence" is about the tool, and would only clutter the note's properties. The cost is that renaming a note brings its rejected suggestions back once.

It is parsed in `rebuildWorld` and edited through undoable mutations, like `workbench.yaml`. `playerFiles` copies world files as they are, so **it needs a line that skips this one**: a rejected suggestion can name a secret note.

### 4.3 Now, then and unknown

Whether a fact still holds decides what is written.

| `when` | Decided by | Written as |
|---|---|---|
| `now` | "is", "leads", "currently", "has served … for", and no ending elsewhere in the note | `faction: "[[X]]"` |
| `past` with dates | Events that say when it began and ended | `faction@1230: "[[X]]"` and an empty `faction@1275:` |
| `past` without dates | "former", "previous", "until", "before being expelled", "resigned", or a past fact about someone whose `fc-end` has passed | Nothing by itself. The row asks for the years, and Accept waits for a start |
| `unknown` | Plain past tense: "was", "served", "led" | The row asks "Still true?" with **Yes**, **Ended…** and **Reject** |

- **An end needs a beginning.** An empty `faction@1275:` alone would make the years before it unknown, and the membership would be lost. When only the end is known, the row asks for the start. If the text gives a length ("served for 45 years"), it offers the start that follows from it, marked as worked out.
- **Changing sides.** Someone who leaves one faction in 1240 and joins another in 1250 gets three dated values. Two at once don't fit a single `link` field. The row says so, and offers a relationship note through `relationPlan`, which already makes one when there is a date.
- **Leaders** work the same way: "previous ruler" never fills `ruler`.
- **Years** are written as quoted strings, as the notes do now.

---

## 5. How suggestions are made

### 5.1 Sentences

1. Take the `description` property and the body. Leave out code, comments, tables, headings, callouts and embeds. `> [!secret]` callouts are read and marked secret.
2. Split into sentences. Links are kept whole, so `[[Gulstad, City of Gold]]` or a full stop in a title doesn't end one.
3. Skip template text and marker texts (`???`, `QUOTE`, the workbench's `markers`).
4. Merge sentences that are equal once links are reduced to their shown text.

Each sentence keeps its note, line and heading, so a click opens it in the Text view.

### 5.2 Names

A name in a sentence is a link, or plain text that matches a note exactly.

- **One search for all names:** titles, aliases, titles without a `name-suffixes` ending (`shortTitle`), and the part before a comma ("Gulstad" for "Gulstad, City of Gold").
- Same case, whole words, longest first, at least four letters, and only notes whose type is a named thing.
- **A name two notes share is never guessed.** It is ignored in rules, and offered as a choice under unlinked mentions.
- Titles such as "Archmage" are skipped when comparing, from a list in the settings.

**Whose fact is it?** The subject is the first name in the sentence, or the note itself when the sentence starts with its name, a pronoun or no subject at all ("Served on the …"). The pronoun rule from [§2.2](#22-what-went-wrong) applies.

### 5.3 Rules

A rule is data, not code:

```ts
export interface Rule {
  id: string;
  subject: string[];             // types the subject may have
  cues: string[];                // "led by", "headed by"
  object: string[];              // types the name after the cue may have
  writes: { on: "subject" | "object"; fields: string[]; kind?: string };
  within?: number;               // words allowed between cue and name; default 3
}
```

| Rule | Example | Fills |
|---|---|---|
| `member` | "member of X", "served on X", "joined X" | `faction` on the person |
| `leads` | "leader of X", "leads X" | `leader` or `leaders` on X, or `ruler` when X is a place |
| `led-by` | "led by X", "ruled by X" | The same, from the other side |
| `based` | "based in X", "headquarters in X" | `base_of_operations`, or `region` when X is a region |
| `of-region` | "a noble house from X" | `region` on the faction |
| `lives` | "lives in X" | `home` |
| `from`, `born-in` | "a dwarf from X", "born in X" | A field meaning origin or birthplace. **Never `home`** |
| `capital-of`, `located` | "the capital of X", "located in X" | `capital` on X; `region` on the place |
| `child` | "son of X" | A field of kind `parent` |

**Finding the field.** A rule names a relation kind and some usual field names. It uses the subject type's field with that `kind`, else one with one of those names, else one whose `relation` label equals the cue. That last step gives every world rules for its own fields: `patron: { type: link, relation: "sworn to" }` reads "sworn to X" with no setup. When a type has both `leader` and `leaders`, `fillKey` chooses, as in the Fields tab.

**The check.** The value's type must be in the field's `target`. This removes most nonsense, such as a city as someone's faction.

**What stops a rule:** a negation ("never joined", "not a member"), a question, a part of the subject ("a branch of"), or another name between cue and object. **What adds a notice:** "could be", "it is thought", "rumoured", "claims to be". A fact with a notice isn't ticked when accepting several.

### 5.4 Dates

The finder is built from the default calendar's eras: a number of up to four digits, then an era's name or abbreviation, with or without a space. A year with no era is only read in a link's shown text or after a cue such as "in the year". The result goes through `vault.calendars.parse` and is refused if that fails.

| Source | Fills |
|---|---|
| "was founded / formed / built in *year*", about the subject | `fc-date` |
| "born in *year*", "died in *year*" | `fc-date`, `fc-end` |
| "disbanded / dissolved / destroyed in *year*" | `fc-end` |
| A `member` or `leads` sentence with "in *year*" or "since *year*" | The `@date` of that suggestion |
| An event with `fc-date` and a joining, leaving or replacing verb | A dated membership |
| People and factions linked in an event | `participants`, offered as one list to tick |

"X replaces Y on Z" makes two suggestions: X's beginning and Y's end.

### 5.5 Unlinked mentions

The same name search, as a second list. One row per pair of notes, only when the note doesn't link there yet, and only the first mention. **Link it** uses `linkMention`, which already escapes `|` in tables. A name two notes share shows a choice. Accepting ten in one note is one undo step.

The Text view's own unlinked-mentions list keeps its loose search. There, one note at a time, the noise is bearable.

### 5.6 Infoboxes

For notes with an infobox callout, compare each row with the property of the same name after evening out number formats, links, units and era names. Rows with a year in them ("130.000 in 1350 APC") aren't compared. Real differences join the queue as `differs`, with **Use the infobox's**, **Use the property's** and **Leave both**.

**A rendered infobox** is an ` ```infobox ` block that draws the type's properties. **Replace the callout…** is offered only when every row matches a property, and shows what will change. Obsidian would show the block as code, so whether this is worth having is [question 3](#122-open).

---

## 6. The queue

```text
┌ Workbench ─────────────────────────────────────────────────────────┐
│ Next │ Wanted │ Unfinished │ Fields │ From text 61 │ Coverage      │
│ [Facts 61] [Names to link 49] [Differences 7]     Group: by field ▾│
├────────────────────────────────────────────────────────────────────┤
│ ☑ House Dorofei · leader → Aleks Dorofei                           │
│     "Aleks Dorofei is the leader of House Dorofei…"   and 1 more   │
│                                    [Accept] [Edit…] [Reject]       │
│ ☐ Ordo Magi · leader → Lady Sortelle Armon                         │
│     "Founded and led by Lady Sortelle Armon."                      │
│     Ordinary text, not a link      [Accept] [Edit…] [Reject]       │
│ ☐ Master Illius Mornath · faction → The Saxum Triumvirate          │
│     "Served on The Saxum Triumvirate for 10 years before…"          │
│     No longer true: from when?     [Add the years…] [Reject]       │
├────────────────────────────────────────────────────────────────────┤
│ 12 ticked                                         [Accept 12…]     │
└────────────────────────────────────────────────────────────────────┘
```

- **A tab in the Workbench, not a new panel.** It fills the same fields, needs the same width, and its rows behave the same way.
- **A row** reads "note · field → value", then the sentence with the cue marked. Clicking the sentence opens it in the Text view, and clicking a name opens that note beside the list.
- **Grouping:** by field (all memberships together, quickest to judge), by note, or by source. Easiest first: `new` before `differs`, links before plain names.
- **Edit…** opens the input the Fields tab uses, with the note picker limited to the field's targets, plus the start and end dates.
- **Accept several.** Only rows that are `new` or `adds`, hold now, and have no notice start ticked. The button opens a list of every property that will be written, and all of it is one undo step.
- **Reject** takes no confirmation and can be undone. **Turn this rule off** is in the row's menu.
- **Keyboard:** arrows move, `A` accepts, `E` edits, `R` rejects, Space ticks. A queue of 60 should take minutes.

**Elsewhere:**

| Place | Addition |
|---|---|
| Fields → Fill in | "Found in the text: Gulstad" under the empty input, with Accept |
| Next | A question whose answer was found shows it as the first choice |
| Note panel | "2 facts in the text" beside the completeness line |

These use the same `Suggestion`, so accepting one anywhere removes it everywhere.

**Secrets.**

- GM only, and never built from a player vault.
- A suggestion from GM-only text that would write to a property players can see carries the notice "from GM-only text", is never ticked, and offers **Keep it secret**: a secret relationship note through `relationPlan({ secret: true })`. Where the relation has no kind, only a warned Accept is left.
- A value that links to a secret note needs no notice of its own. The redactor already handles that link.

---

## 7. Architecture

### 7.1 Core: `packages/core/src/prose/`

Pure functions over a `Vault`, with no UI.

| File | Holds |
|---|---|
| `settings.ts` | Parsing and writing `prose.yaml`; rejections and their hashes |
| `sentences.ts` | Cleaning, splitting, merging |
| `names.ts` | The name index, one search for all names, whose sentence it is |
| `rules.ts` | The built-in rules, rules from the schema, and finding the field |
| `when.ts` | Now, past or unknown; hedges and negations |
| `dates.ts` | Years in text |
| `events.ts` | Joining, leaving, replacing, participants |
| `suggest.ts` | Putting it together: merging, state, notices, order, mutations |
| `mentions.ts` | Names to link |
| `infobox.ts` | Comparing callouts with properties |

```ts
export function sentencesOf(vault: Vault, n: NoteRecord): Sentence[];                    // cached
export function nameIndex(vault: Vault): NameIndex;                                      // per vault.version
export function suggestions(vault: Vault, opts?: { scope?: (n: NoteRecord) => boolean; rejected?: boolean }): Suggestion[];
export function suggestionsFor(vault: Vault, path: VaultPath, field?: string): Suggestion[];
export function acceptPlan(vault: Vault, s: Suggestion, edit?: { value?: string; since?: string; until?: string }):
  { mutations: Mutation[]; summary: string; error?: string };
export function rejectMutations(vault: Vault, s: Suggestion[], on: boolean): Mutation[];
export function namesToLink(vault: Vault, scope?: (n: NoteRecord) => boolean): NameToLink[];
```

`acceptPlan` returns a summary and an error like `relationPlan`, so the preview and the write can't differ. It reads the note again when called, so a suggestion that has gone stale fails with a message instead of overwriting.

**Changes elsewhere in core:** `vault.ts` (`prose` settings in `rebuildWorld`), `secrets.ts` (leave `prose.yaml` out of `playerFiles`), `index.ts`. `schema.ts` doesn't change: a rule reads the `relation`, `kind` and `target` that are already there.

### 7.2 Speed

Sentences are kept per `NoteRecord` in a `WeakMap`, as `noteFacts` does. Matching depends on every note's name, so it is redone when names change, and otherwise only for changed notes. Results are worked out once per `vault.version`, only while something shows them, behind `useDeferredValue`.

The prototype, with no caching, loaded Avasar and ran every rule in under 0.4 s in all. I haven't measured the stress vault.

| Measure | Target |
|---|---|
| Avasar, first opening | under 150 ms |
| 10,000 notes, first opening | under 1 s, in slices so the panel stays usable |
| 10,000 notes, after one edit | under 50 ms |

If the second target is missed, the work moves to a worker, as board layouts did.

### 7.3 Desktop

New in `apps/desktop/src/workbench/`: `FromTextTab.tsx`, which holds the rows, the edit form and the accept dialog.

Also touched: `WorkbenchView.tsx` (the tab and its count), `FieldsTab.tsx`, `NextTab.tsx`, `ExpectedLine.tsx`, `styles.css`. All edits go through `run(label, mutations)`.

---

## 8. Implementation plan

| Phase | Delivers | Size | Needs |
|---|---|---|---|
| **P1** | The queue, for characters and factions, with rejections | M | — |
| **P2** | Dates, and dated memberships from events | M | P1 |
| **P3** | Names to link, and suggestions inside Fields, Next and the note panel | S | P1 |
| **P4** | Places and other types, own rules, infobox differences | M | P1 |

P2, P3 and P4 don't depend on each other. For Avasar, P2 is worth the most after P1.

### P1. First slice

*Status: built* (2026-12-22, see [PHASEP1.md](PHASEP1.md)).

1. `sentences.ts` and `names.ts`, with tests.
2. `rules.ts` with `member`, `leads`, `led-by`, `based`, `of-region`, `lives`, `from` and `born-in`, and `when.ts`.
3. `settings.ts`: rejections. Leave `prose.yaml` out of the player vault, with the leak test in the same change.
4. `suggest.ts`: merging, states, notices, `acceptPlan`. Until P2, a past fact can be accepted only by typing its years in **Ended…**.
5. The From text tab: rows, Edit, Reject, keyboard, accepting several with a preview.
6. Propose `kind: member` and `kind: leads` for Avasar's types, shown and agreed first.
7. **Measure on text the rules weren't written from.** Label every suggestion once on Avasar and once on a second vault. Write the share that was right, per rule, in `PHASEP1.md`. A rule under 80 % is narrowed or off by default.

*Done when:* the 20 current members found in Avasar (13 of them in the Council, which is [a faction of its own](#121-resolved)) can be given their faction from the queue, 6 factions a leader, and none of the 10 former members is offered as a current one. The three wrong cases in [§2.2](#22-what-went-wrong) don't appear. A rejection survives a restart and returns when its sentence is rewritten. Accepting twelve is one undo step, which gives back identical files.

### P2. Dates and events

*Status: built* (2026-12-22, see [PHASEP2.md](PHASEP2.md)).

1. `dates.ts`, from the calendar's eras.
2. `events.ts`: joining, leaving, replacing, participants.
3. Dated writing in `acceptPlan`: placing keys, dating an existing plain value, asking for a missing start.
4. `fc-date` and `fc-end` from cues.
5. Differences between a stated length and the dates, and between a link's year and its target's, shown under Differences.

*Done when:* all 20 membership changes in Avasar's events are offered with the right year, Perenelle Valtoria shows as a member of the Triumvirate on a board in 1245 and not in 1280, and Valerian Blackwood's 1270 is listed as a difference.

### P3. Names to link, and suggestions where the gaps are

*Status: built* (2026-12-22, see [PHASEP3.md](PHASEP3.md)).

1. `mentions.ts` on P1's name search, and its list.
2. "Found in the text" in Fields, Next and the note panel.

*Done when:* Avasar lists about 49 pairs with none from map notes, linking changes only the link text, and answering a question on the Next tab with a found value takes one click.

### P4. More types

*Status: built* (2026-12-22, see [PHASEP4.md](PHASEP4.md)), without the rendered infobox: question 3 is still open.

1. `capital-of`, `located`, `child`, and rules for deities and cultures.
2. Rules from `relation` labels and from `prose.yaml`, and **Add the field…** for `no-field` suggestions, in the row itself.
3. Infobox differences. The rendered infobox only if question 3 is a yes.

*Done when:* "born in" can be accepted after adding a birthplace field without leaving the panel, Avasar shows 7 infobox differences, and a field with a new `relation` label gets suggestions with no other setup.

---

## 9. No AI pass

Decided on 2026-12-22: rules only. An AI pass would find facts that are phrased in unexpected ways, but it would send unpublished text to another company. What the rules miss stays for the Fields and Next tabs to ask about.

---

## 10. Testing

| Area | Approach |
|---|---|
| Sentences | Links with commas and full stops, abbreviations, lists, CRLF files, unclosed fences, `description` repeated in the body |
| Rules | A table of sentences with the expected result **or none**. Every wrong case in [§2.2](#22-what-went-wrong) is in it, reworded. A new mistake is added before it is fixed |
| Now and then | A table of its own: "has served", "served", "former", "was appointed", "original founder" |
| Dates | Each era form, dates in links, years without an era, numbers that aren't years, a calendar with several eras |
| Writing | Undo gives back identical bytes. Dated keys land beside their siblings. A stale suggestion fails. `relationGraph` shows the relation at the right dates |
| Rejections | Stay after a restart and after linking a name; return after a rewrite |
| Secrets | The leak scan gains `prose.yaml`. Suggestions from GM-only text always carry their notice. The suggestion list is empty for a player vault |
| Speed | `scripts/bench-index.ts` gains a pass over the stress vault |
| By hand | The web build on Erathis and Avasar |

`worlds/` isn't in this repository, so automated tests use small made-up vaults that copy Avasar's patterns. Avasar's own numbers are checked by hand.

---

## 11. Decisions and risks

### 11.1 Decisions

| # | Decision | Chosen | Alternatives | Reason |
|---|---|---|---|---|
| D-P1 | Where it lives | A Workbench tab | Its own panel; a tab in Checks | Same rows, same fields, same width |
| D-P2 | Storing suggestions | Computed each time | A saved queue | A saved one goes stale with every edit |
| D-P3 | Rejections | In `prose.yaml`, by fact and sentence | In the note; local storage | Shared between editors, and not clutter in the note |
| D-P4 | Confidence | Reasons and notices in words | A percentage | A number from hand-written rules would be made up |
| D-P5 | Past facts | Dated or asked about, never plain | Write them and let the user fix it | A third of the memberships found are former |
| D-P6 | "From" and "born in" | Their own field, or none | Fill `home` | `home` means "lives in" |
| D-P7 | Rules | Data, plus the schema's own labels | Code per rule; a language library | Works in other worlds, and can be read and switched off |
| D-P8 | Plain names | Exact and same case | Fuzzy | Near names are often other people |
| D-P9 | AI | None | An optional pass, off by default | The user's choice. Rules cost nothing, send nothing and can be tested |

### 11.2 Risks

| Risk | Answer |
|---|---|
| Wrong suggestions get accepted out of habit | Few and good over many. Nothing doubtful is ticked, the sentence is always visible, and undo is one step |
| The rules fit Avasar and nothing else | Measured on a second vault in P1, with a limit under which a rule is off |
| Text and properties drift apart after accepting | Not solved here. P2's differences catch dates, and P4's infoboxes |
| A secret leaks through an accepted value | The notice, no ticking, and the secret relationship note |
| Properties written for facts better left as prose | Only fields the type already has are offered |
| Overlap with the workbench | One queue behind both. The workbench asks, and this answers |

---

## 12. Questions

### 12.1 Resolved

| Question | Answer |
|---|---|
| Is `home` in the first slice? | The rule is, but it finds nothing in Avasar ([§2.1](#21-what-is-there)) |
| Is an AI pass wanted at all, or rules only? | Rules only ([§9](#9-no-ai-pass)) |
| Should Avasar's characters get a `birthplace` or `from` field? | Yes. `character` has `origin`, "from", which both rules fill |
| Is "The Council", a heading in the Triumvirate's note, the Triumvirate or a faction of its own? | A faction of its own, which operates under the Triumvirate. A link to a heading means the note of that name when there is one. Until then the row offers to create it |

### 12.2 Open

| # | Question | Leaning |
|---|---|---|
| 3 | Is a rendered infobox worth it, if Obsidian shows it as a code block? | No, while the vault is also read in Obsidian |
| 5 | Can someone be in two factions at once? | Avasar's `faction` holds one. Relationship notes cover the rest. Making it a list is a change to the type, and could be proposed with P1 |
