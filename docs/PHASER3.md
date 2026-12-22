# Phase R3 report: the family layout

Date: 2026-12-21. Scope (from [RELATIONS.md §14](RELATIONS.md#14-roadmap)):
- union nodes, generations and a time axis;
- house clusters and birth order;
- orthogonal routing;
- linked copies and collapse;
- derived siblings and in-laws;
- quick actions and keyboard entry.

*Done when:* the noble houses canvas can be rebuilt and kept up to date easily.

**All pass.**
- **Core test:** the done-when is checked on the sample world (`sample world: the Preia family tree…`).
- **Web build:** checked at 1024×768 and 1800×1100.
- **Not run:** the native window.

**Sample world.** The family tree canvas *Preia Noble Houses* in `WIP/` is rebuilt as notes, by a one-off script that is not part of the product:
- **96 people** in `People/Preia/<house>/`:
  - Each is type `character`, tagged `preia`, with `sex`, `fc-date` (born), `fc-end` (died) and `faction` (the house group the card sat in).
  - Marriages are `spouse` on one partner, affairs are `lovers`, and children have `parents`.
  - `birth-order` comes from the canvas's edge labels, where a child has no birth year.
  - Vlad Gerasim's text card is the body of his note.
- **7 union notes** in `Relations/Preia/Families/`:
  - The three coloured union groups (Dorofei–Vikentiv, Terenti–Dorofei, Dorofei–Oxana) keep their texts.
  - Four marriages with a partner or children who have no names yet. Those are placeholders ("Unnamed spouse of Amvrosiy Terenti", "Child 1"), so no note is invented for them.
- **Unnamed people:**
  - An empty card that is both a child and a parent became a real note, "Sibling of Inessa Terenti", because a placeholder belongs to one note.
  - Its sibling is "Sibling of Kseniya Terenti".
- **The two Varlam Dorofeis** are told apart by their parents: "Varlam Dorofei (child of Violetta and Anatoliy)" and "… (child of German and Mila)".
- **3 story notes** in `History/Preia/` (The Tamerian Tragedy, Keep the Bloodline Pure, Betrayal):
  - They are `event`s with the people in the group as `participants`.
  - Each text's "In reality…" part is put in a GM-only callout.
- **House Dorofei's heads:** `leader@1269` is Rodion (his birth year, as a placeholder: corrected in R4, a plain `leader` never applied), then `leader@1328` Erast, `@1341` Mitya, `@1355` Vanya, `@1369` Anatoliy and `@1374` Aleks.
  - **This is inferred.** The canvas only marks the six with 👑. I assumed each succeeded at the previous head's death. Fix the years if the story says otherwise.
- **`Boards/Preia Family Tree.md`:**
  - scope `type = character and tag:preia`;
  - kinds parent, spouse, lover and betrothed;
  - layout `family`, `past: true`;
  - frozen at 1380, so the whole tree shows whatever the time cursor says.
- **Schemas:** the starter and sample `character` types gain `sex` (male, female) and `birth-order`. The `board` type gains `family` as a layout, plus `past`, `axis`, `copies` and `bloodline`.

## What was built

### The family layout (`core/src/relations/family.ts`)

`layoutFamily(graph, {pins, gap, axis, copies})` returns positions, an orthogonal route for every edge, the union dots, linked copies and (by birth year) the time scale.

- **Unions.** Each set of parents is one union: from `parent` links and from partner links (spouse, betrothed, lover).
  - A union is an affair when every partner link is one, and is drawn dashed.
  - A child with one known parent hangs from that parent's card.
- **Generations.** Children go one row below their parents and partners share a row. People with no parents go just above their eldest child. A married-in partner is on their partner's row.
- **Rows** are blocks of partners, laid out person, union, person (a star when someone has more than two partners).
- **Ordering:**
  - 14 barycentre sweeps, keeping the order with the fewest crossings;
  - siblings stay in birth order;
  - each block is turned the way that keeps children under their parents;
  - houses stay together when other things are equal.
- **Coordinates** come from isotonic regression per row: as close as possible to the parents (going down) and the children (going up), without changing the order.
- **Long drops.** A union whose children are two or more rows down (a married-in generation in between) gets a channel: a narrow slot in each row it crosses, so its line goes between cards, not under them.
- **Routing:**
  - Partners are joined by a horizontal line through the dot, or over the top when other cards are between them.
  - Children hang from a bar under the dot.
  - Bars in the same gap that overlap get their own heights. Of two overlapping bars, the one whose drops would cut the other goes higher.
- **By birth year** (`axis: time`): y follows the birth date, at one row height per median parent–child gap. Undated people are estimated from their parents, partners or children.
- **Linked copies.** A person drawn far from their own parents (beside their partner) can get a dashed copy under their parents. Copies are kept only when they lower the layout's score; on the Preia tree none do since the channels came in.
- **Pins** are kept.
- **Auto** picks the family layout when parent and partner links are at least 35% of the board's relations.

### Boards (`core/src/relations/board.ts`)
- **`past`:** keep the dead and relations that have ended by the board's date, drawn faded.
- **`bloodline`:** a person's ancestors and descendants, with the descendants' partners.
- **Folding:** a person's descendants can be folded away (`collapsed` in the `.board.json`), with partners who are only there through them. The card shows "+N".
- **Cards on family boards:**
  - The subtitle is sex and lifespan.
  - 👑 marks a leader: gold while they lead, plain for someone who once led.
  - † and a faded card mark the dead.
  - The card's house is taken from its membership (`faction`).
- **Compact cards** now depend on how many cards are drawn, not how many notes the scope takes in. The Noble Houses board was going compact once the 96 people were tagged `preia`.

### The board view (`apps/desktop/src/relations/BoardView.tsx`)
- Routed lines on family layouts:
  - affairs dashed, betrothals dotted;
  - union dots, hollow for affairs;
  - birth-order numbers above each child.
- House frames: each run of a house's people in a row gets a soft tinted frame with the house's name.
- Linked copies are dashed. Clicking one selects the original and pans to it.
- With rows by birth year, there are year ticks down the side and a line at the board's date.
- Sibling lines (derived) are hidden on family layouts: the bar shows them.
- **Family** section in the side panel:
  - the dead and the past;
  - linked copies;
  - rows by generation or by birth year;
  - bloodline, and "Bloodline of the selected person";
  - unfold all.
- **Adding relatives.** Select a person and the side panel offers + child, + spouse, + parent and + sibling.
  - You can also press `+` on the board and type a line such as `+c Elmira ♀ 1375`, `+s Alina Jekaterina 1358-1390` or `sister Tasha`.
  - Before Enter, it says what it will do: "Creates Zoya Dorofei (♀, 1375), child of Vanya Dorofei and Alina Jekaterina."
  - A one-word child or sibling takes the family name.
  - The child's other parent is the person's only partner.
  - A new note goes in the person's folder, with their tags and house.
  - A name that already exists is linked, not duplicated. If that person already has other parents, it refuses and asks for another name.
  - All of it is one undo step.

### In-laws (`core/src/relations/kin.ts`, `NoteRelations.tsx`)
The note panel's Relations list ends with derived in-laws: parents and siblings of partners, partners of children and of siblings. Each says who it goes through ("parent-in-law of Violetta Platon, through Anatoliy Dorofei").

## Checked in the web build
- **The Preia Family Tree board:** 107 cards and 179 relations, 6 crossings, 0 lines under cards. Checks:
  - 4 house names on 19 frames;
  - 32 union dots (6 affairs);
  - 72 birth numbers;
  - 36 dead;
  - six crowns, Aleks's in gold;
  - no console errors.
- **Vanya Dorofei:**
  - Selecting him showed the add box.
  - `+c Elmira ♀ 1365` offered to link the existing Elmira Dorofei, who has other parents. That case now refuses, because of the check added after this.
  - `+c Zoya ♀ 1365` showed the summary, and Enter created `Zoya Dorofei.md` with the right parents, sex, year, tags and house. Undo removed it.
- **Fold:** folding Vanya hid 14 descendants (107 → 89 cards), and the `.board.json` held `collapsed`. Undo removed the file again.
- **Rows by birth year:** year ticks from 1270 to 1380, and the date line.
- **The inspector at 1360:** Vanya's children were numbered 1st to 4th, and the house's `leads` was from 1355. His in-laws were listed with who they come through.

## Tests
`packages/core/test/phaseR3.test.ts`, 16 tests:
- **The layout:**
  - rows and married-in partners;
  - birth order;
  - unions and affairs;
  - centring over children;
  - routes that are orthogonal and start at the dot;
  - the same result every time;
  - pins;
  - channels;
  - bar tracks;
  - the time axis;
  - copies that never make the layout worse;
  - auto choosing family.
- **Boards:** the past, crowns and houses, bloodline and folding, and folds in the board file.
- **Adding relatives:** kin lines, plans (surname, both parents, house, linking, refusing someone else's child, siblings), applied through the vault.
- **In-laws.**
- **The sample tree:** at least 100 people, no overlaps, no lines under cards, at most 8 crossings, the six heads, and no relation errors.

Results:
- **All tests:** 253 core and 15 desktop pass.
- **Type checks:** both packages pass.

## Left for later
- **Rows by birth year are a reading view:**
  - On the Preia tree they give 20 crossings and 45 lines under cards, against 6 and 0 by generation, because people born in the same years overlap across families.
  - I tried putting the bar under the parents instead, and it was worse, so I took it out.
  - A real fix needs routing that knows about cards (R5).
- **The tree's 6 crossings come from the data:** Mitya's marriage into House Terenti and his affair, plus Erast's line to Mitya. The canvas also has crossings there.
- **The tree is wide.** The youngest generation is one long row, about 40 cards. Folding and bloodlines help. Wrapping a generation onto two rows is not done.
- **Drag-to-reparent is not done:** dragging a card onto another card to make it a child or spouse.
- **The Map, Matrix and Timeline modes** are still disabled (R4 and R7).
