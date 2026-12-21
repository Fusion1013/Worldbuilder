# Phase R2 report: boards and auto layout

Date: 2026-12-21. Scope (from [RELATIONS.md §14](RELATIONS.md#14-roadmap)):
- board notes and their `.board.json`;
- the board view;
- the network, layered and circle layouts, in a worker;
- layout scoring;
- pins and stable re-layout;
- cards;
- the board view replaces `GraphView`.

*Done when:* the house connections canvas can be rebuilt as a live board.

**All pass.**
- **Core test:** the done-when is checked on the sample world.
- **Web build:** checked at 1024×768.
- **Not run:** the native window.

**Sample world.** The *Preia Noble House Connections* canvas in `WIP/` is rebuilt as notes:
- **Six houses** in `Factions/Preia/`: Dorofei, Matfey, Gerasim, Vikentiv, Terenti and Oxana.
  - Each has the canvas's `ideals` and `power` as lists, tagged `preia`.
  - Alliances are `allies` properties: Dorofei–Terenti, Dorofei–Oxana, Matfey–Vikentiv, Oxana–Gerasim. Oxana's `rivals` names Terenti.
- **Five rivalry notes** in `Relations/Preia/`, with the canvas's reasons:
  - Dorofei–Gerasim (history);
  - Vikentiv–Dorofei (ideals, history);
  - Dorofei–Matfey (history);
  - Vikentiv–Gerasim (ideals);
  - Matfey–Terenti (ideals).
- **`Boards/Preia Noble Houses.md`:** scope `tag:preia`, kinds ally, rival and enemy, cards showing ideals and power.
- **A `board` schema** was added to the starter schemas and the sample's types.

It lays out with **0 crossings, 0 edges under cards and 0 overlaps** in about 6 ms.

## What was built

### Boards (`relations/board.ts`)

**A board is a note of type `board`.** Its properties say what it shows:
- `scope`, a query in the shared language;
- `kinds` and `hide-kinds`;
- `layout`: auto, network, layered or circle;
- `mode`: only `auto` is drawn so far;
- `time`, a fixed date for a frozen board;
- `card`: auto, card or compact;
- `card-fields`;
- the flags `labels`, `mentions`, `ghosts`, `placeholders`, `isolated` and `valence-pull`.

`boardSettings` reads them. Anything missing takes the default, and an unknown layout, mode or card value is listed as an error.

**Pins and the viewport live in a sidecar.**
- **File and link:** `<board>.board.json`, linked from the note as `board-file: "[[…]]"`. This follows the pattern of sketches and art files.
- **Format:** pins are `[x, y]` node centres keyed by node id. They are written sorted, rounded to 0.1, with `version: 1`, so diffs stay small.
- **Creation:** the first pin creates the file and the link in one undo step.
- **No facts in it:** deleting the file only resets the layout.
- **Sidecar rules:** `board.json` joins `isSidecarPath`, so the file is watched, indexed and moved with its note like other sidecars.

**`boardData(vault, settings, cursor, extra?, match?)`** decides what a board draws:
- **Notes:** the notes in scope, leaving out maps, calendars, boards and relationship notes.
- **Relations:** those between in-scope notes at the board's date (its own `time`, or the cursor), filtered by kind. `kindCounts` counts them before the kind filter, so the side list can offer every kind.
- **Placeholders and missing notes:** shown only when they hang off a note in scope.
- **Outside relations:** relations to notes outside the board are counted per card, drawn as a "+N" badge. Clicking it brings those notes in (`extra`).
- **Mentions:** plain body links, drawn as thin grey dashed lines when `mentions` is on. A mention isn't drawn where the pair already has a relation, and the kind filter can hide mentions.
- **Ghosts:** notes that don't exist at the date stay as faded cards if they have relations at another time.
- **Cards:** sized here (title, subtitle with life span and type, one line per card field), so the layout can run before anything is drawn. `compact` cards are a dot and a name. `auto` picks compact over 60 notes.
- **Cap:** 700 nodes, the best connected kept, as the old graph did.

### Layouts (`relations/layout.ts`)

All written here, in core, with no dependencies. *This departs from the design, which named elkjs.* The design's three layouts, a seeded random generator and a score were small enough to write and test directly. The interface (`runLayout(graph, options) → {layout, positions, score, ms}`) is the one an elkjs back end would implement, if one is ever needed.

**Score** (`scoreLayout`): crossings ×10, edges passing under a card ×8, card overlaps ×50, and the spread of edge lengths ×2. Lower is better.

**Network** (`layoutNetwork`): stress majorization.
- **Distances:** graph (BFS) distances times an ideal length taken from the card sizes. Separate components sit just outside each other.
- **Valence pull:** allies are pulled closer and enemies pushed apart.
- **Seeds:** 16 seeds up to 30 nodes, 6 up to 80, 1 above; the best score is kept. Up to 40 nodes, a swap pass then exchanges pairs of nodes while that lowers the score.
- **Stable re-layout:** when at least half the nodes have a previous position, the layout starts from there (one seed), so adding a note moves the others little.
- **Overlaps:** always removed at the end (`removeOverlaps`), leaving pins where they are.

**Layered** (`layoutLayered`): Sugiyama.
- **Constraints:** descent puts parents above children; hierarchy (liege, member of, leads) puts the higher one above. Unions and other symmetric kinds put both ends in the same layer.
- **Steps:** cycles are broken depth-first; layers are assigned by longest path; dummy nodes go on long edges. Then 12 barycentre sweeps, and coordinates are nudged towards neighbours.

**Circle** (`layoutCircle`): every order is tried up to 8 nodes; above that, breadth-first order plus swaps that remove chord crossings.

**Auto:**
- **Candidates:** network always; layered when at least 30% of edges are descent or hierarchy; circle up to 12 nodes.
- **Choice:** the lowest score wins. The toolbar shows which layout won ("auto (network)").
- **Re-layouts:** later re-layouts keep that choice, so the board doesn't jump between layouts.

**Pins** are fixed points in every layout. Pins of nodes no longer on the board are ignored.

### The board view (`apps/desktop/src/relations/`)

- **`layout.worker.ts` and `layoutClient.ts`:** the layout runs in a module worker. It falls back to the main thread where workers aren't available or fail; it is the same function, so the result is the same. Only the latest request is drawn.
- **`BoardView.tsx`:** SVG.
  - **Cards:** coloured by type, with a GM badge for secret notes, a 📌 on pinned cards and the "+N" badge.
  - **Edges:** coloured by kind or category. Directed ones have arrows; derived ones (siblings) are dotted; dashes follow the registry style. Several kinds between one pair fan out.
  - **Labels:** shown when zoomed in or when an end is hovered.
  - **Hover:** a card dims everything else but its neighbours. An edge shows a tooltip: both ends, reasons, valence, span and where it comes from (the property, or the relationship note).
  - **Controls:** wheel to zoom, drag the background to pan, Fit. New positions are tweened over 350 ms.
  - **Pins:** dragging a card pins it, written to the sidecar as one undo step. Double-clicking a pinned card unpins it. Unpin all, and Re-layout from scratch (pins stay).
  - **Side panel:** scope (a query), relation kinds by category with counts, and the show flags. Each change is written to the board note's properties, so it is undoable and visible in the Inspector.
  - **Mode buttons:** Map, Matrix and Timeline are there but disabled until their phases.
- **The Graph panel** shows a board.
  - **`params.board`:** that board note, and the tab is titled "Board: …".
  - **No board:** "All notes" replaces the old canvas graph. Every note appears, with mentions on and compact cards, and the filter bar's match applies. Its settings and pins are kept in the panel's params. "Save as board" turns them into a new note in `Boards/` and opens it.
  - **Removed:** `GraphView.tsx`.
- **Open board:**
  - **Button:** board notes have an "Open board" button in the note panel.
  - **Behaviour:** it focuses a Graph panel already showing that board, or opens a new one (`openBoard` in the workspace model).

### Player files

`Redactor.redactBoard` drops the pins of hidden notes from a board's sidecar, including placeholders owned by hidden notes, because their ids would name them. The sidecar goes to players only when a players' note links to it, as for every sidecar.

### Fixed in passing

These were older bugs, found while checking the board in the app:
- **Map labels showed through a hidden map tab** over whatever panel was in front of it (Graph, Table…). The label canvas set `visibility: visible` after every redraw, which overrides a hidden parent. It now clears its own value and inherits (`MapView.tsx`).
- **Dock tabs didn't show titles set after a panel opened.** The tab didn't listen for title changes. Also, `addPanel` put back the kind's title after the panel's first render. The tab now listens and re-reads the title, and `setTitle` applies the latest title again after the current task (`DockLayout.tsx`). This also affects locked Inspectors opened with "Keep".

## Checked in the web build

On Erathis at 1024×768:
- **Preia board:** opened from its note's "Open board", in a tab titled "Board: Preia Noble Houses". It showed 6 notes, 10 relations, 0 crossings and 0 edges under cards, with ideals and power on the cards.
- **Tooltip:** hovering the Vikentiv–Dorofei rivalry shows "Reasons: ideals, history", valence −1 and the rivalry note.
- **Pins:** dragging House Oxana pinned it ("Unpin all (1)"). That created `Preia Noble Houses.board.json` and set `board-file` on the note; the re-layout around the pin still had 0 crossings. Undo removed the file and the property.
- **Reload:** the board panel came back with its params after a reload.
- **All notes:**
  - With mentions on: 154 notes and 288 relations, kinds grouped by category.
  - With "mentions in text" unticked: 132 notes and 201 relations (this found the mention-filter bug, now fixed and tested).
- **Console:** no errors from this phase. A React key warning from the card code was fixed.

## Tests

`packages/core/test/phaseR2.test.ts`, 13 tests:
- **Board settings:** defaults, lists, bad values and the frozen time.
- **Board file:** round-trip, sorting, bad pins and unreadable JSON. It is found through `board-file`, and editing it is an undoable text edit.
- **Board data:** scope, kinds and hide-kinds, outside counts, placeholders, card lines, isolated notes, mentions (and hiding them) and a bad scope. Also the board at a date, ghosts, and a frozen board winning over the cursor.
- **Geometry:** segment crossings, and edges under cards.
- **Network:** a 3×3 grid gets 0 crossings, overlaps and edges under cards. It is deterministic and keeps pins. Re-layout after adding a node moves the old ones less than 120 units. With valence pull, allies sit closer than enemies.
- **Layered:** parents above children, a liege above its vassal, partners in one layer. A cycle doesn't hang it.
- **Circle:** finds a crossing-free order for a scrambled hexagon (every order tried) and a scrambled 10-ring (swaps).
- **Auto:** keeps the best score, removes overlaps, keeps pins, ignores stale pins.
- **Sample world:** the Preia board has the six houses, 4 alliances and 6 rivalries, the canvas's reasons and power lines on the cards. It lays out with 0 crossings, 0 overlaps and 0 edges under cards in under 500 ms.
- **Player files:** pins of hidden notes and their placeholders are dropped.

All tests pass: 237 core and 15 desktop. Both packages type-check.

## Left for later

- **Family layout** (§6.2, unions as nodes, generations by birth) is phase R3, with the family tree canvas as its done-when. Today's layered layout puts parents above children but doesn't group couples.
- **Big tangles:** the "All notes" board on the sample has about 1,000 crossings with mentions on and about 200 without. A good layout exists for curated boards; for everything, scope and kind filters are the tools. Edge bundling and clustering could come later (§6.6).
- **Board viewport:** the sidecar can store it, but the view doesn't save it yet; it fits on open.
- **Map mode** is phase R4; **Matrix and Timeline** are in R7.
- **Editing relations from the board** (§9: drawing an edge, quick actions, the relation popover) has no phase in §14 yet. R3, with the family cards, is the natural place.
