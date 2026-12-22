---
title: Worldbuilder — Relationship editor design
status: draft
version: 0.1
date: 2026-12-21
tags: [design, relations, family-tree, graph, map]
---

# Worldbuilder — Relationship editor design

> A design for one editor that handles **every kind of relationship** in a world: family trees, marriages and affairs, alliances and rivalries between houses and factions, vassalage, trade, wars and treaties between nations. It turns DESIGN.md's goal [G4 "Relationships you can see"](DESIGN.md#11-goals) into a full editor. It builds on the existing typed relations ([DESIGN.md §4.6](DESIGN.md#46-type-schemas)), the map link overlay ([§7.5](DESIGN.md#75-link-overlay)), the relationship graph ([§8](DESIGN.md#8-search-navigation-and-other-views), today `GraphView.tsx`) and temporal properties ([§9.4](DESIGN.md#94-temporal-properties)).
>
> It has two required view modes:
> 1. **Auto layout**: the editor arranges nodes and links in its own view, placing them so links cross and overlap as little as possible ([§6](#6-mode-1-auto-layout)).
> 2. **Map anchored**: relations are drawn on a map between the places the notes belong to ([§7](#7-mode-2-map-anchored)).
>
> It also suggests more modes and features ([§8](#8-additional-modes), [§10](#10-suggested-features)). The architecture is a set of registries, so new relation kinds, layouts, views and checks can be added later without changing the core ([§11](#11-extensibility-architecture)).

---

## 1. Starting point: the Erathis canvases

The user built two Obsidian Canvas files by hand in `examples/Erathis/WIP/`. They show what the editor has to express, and what is tedious to maintain by hand.

### 1.1 `Preia Noble Houses.canvas`: family trees

159 nodes and 149 edges across six houses (Dorofei, Terenti, Gerasim, Oxana, Grisha Renat, and the families that married in). The conventions the user invented:

| Canvas convention | Meaning | What the editor should do |
|---|---|---|
| 240×60 text card "Name ♂️ (1319-1355)" | A person, with sex and life span | A character note with `fc-date` / `fc-end`; the card is rendered from the note |
| 👑 before the name | Head of house / title holder at some point | Derived from a `title` or `head-of` relation with dates, not typed by hand |
| Card color red (1) / green (4) | Dead / alive (in the present) | Derived from `fc-end` and the **time cursor**: scrub to 1350 and the colors change |
| Small 60×60 node, color 6 (cyan) | A marriage: both partners link into it | A **union** node, derived from `spouse` relations or a `union` note |
| Small 60×60 node, color 2 (orange) | A union outside marriage (affair) | A union of kind `affair` |
| Edge from union to child labelled 1, 2, 3… | Children and their birth order | `parents` on the child; order from birth date, with an override |
| Empty cards | Unknown or unnamed people (a spouse whose name isn't decided) | **Placeholder** nodes that don't need a note ([§3.5](#35-placeholders-unknown-people)) |
| Colored groups: "The Tamerian Tragedy", "Betrayal", "Keep the Bloodline Pure" | A story or event involving a set of people | A link to an **event note** with `participants`, drawn as a hull around them ([§10.7](#107-story-groups-and-annotations)) |
| Green groups: "Terenti-Dorofei Union" | A politically important marriage with a write-up | A **union note** with a body |
| Groups "House X - Family Tree" | Which house a person belongs to | Clusters by `house` membership, computed, not drawn by hand |
| Text "Violetta was not a true Dorofei", "In reality, the assassination was orchestrated by Aleks" | Public story vs truth | **Perspectives** and secrets ([§10.2](#102-secrets-and-perspectives-public-story-vs-truth)) |

### 1.2 `Preia Noble House Connections.canvas`: house relations

Six house cards (Dorofei, Matfey, Gerasim, Vikentiv, Terenti, Oxana) with ideals and power bases in the text, and ten edges labelled "Allies" (green) or "Rivals - Ideals, History" (red). The conventions:

| Canvas convention | What the editor should do |
|---|---|
| Edge color green / red | Relation **valence** (ally +, rival −) sets the color |
| Edge label "Rivals - Ideals, History" | A relation kind (`rival`) plus **reasons** (`ideals`, `history`) as structured data |
| Card text "Rivalries & Conflicts: House Dorofei - Has blocked Gerasim trade access" | The relation's own description: belongs on a **relationship note** or the relation's note text, shown when hovering the edge |
| A marriage between Dorofei and Oxana in the family canvas, an alliance between them in this one | **Roll-up**: relations between people imply relations between their houses ([§10.4](#104-roll-up-from-people-to-houses-to-nations)) |

### 1.3 What hurts in the canvases today

- **Layout is manual.** Adding one child to the Dorofei tree means moving a dozen cards. Edges cross the Tamerian Tragedy group and run under cards.
- **Facts are duplicated.** Dates sit in card text, death is a color, birth order is an edge label. Nothing checks that a child isn't born after a parent's death.
- **No time.** The tree shows one moment (the colors are "as of now"). There's no way to see the court in 1350.
- **Two canvases, one world.** The same people and houses can't be seen together or filtered, and neither canvas can be put on a map.

---

## 2. Goals and non-goals

### 2.1 Goals

- **R1. One model for all relations.** Kinship, personal, political, economic and military relations are the same kind of thing: a typed edge between notes, with direction, dates, valence and optional text.
- **R2. The vault is still the database** (DESIGN.md §1). Every relation is stored in Markdown notes readable in Obsidian. Layout positions are view state, never facts.
- **R3. Automatic, readable layout** that keeps link crossings and overlaps low, stays stable as the data changes, and has a dedicated family-tree layout.
- **R4. Map anchoring.** Any relation whose ends can be resolved to a place can be drawn on a map.
- **R5. Time-aware.** Every view respects the time cursor: who was alive, married, allied, at war at a date.
- **R6. Secret-aware.** GM-only relations and "true" versions of public stories never leak into player views.
- **R7. Fast data entry.** Building a 150-person family tree should take an evening, not a week.
- **R8. Extensible.** Relation kinds, layouts, view modes, node cards, derivations, checks, importers and exporters are plug-ins behind small interfaces.

### 2.2 Non-goals (for the first version)

- A full genealogy application (sources and citations per fact, DNA, research logs).
- Writing back to `.canvas` files. Canvas import is one-way ([§10.9](#109-import-and-export)).
- Real-time multi-user editing (same as DESIGN.md §1.2).
- Graph analytics beyond what worldbuilding needs (no community detection research, just useful presets).

---

## 3. Data model

### 3.1 Concepts

| Term | Meaning |
|---|---|
| **Relation** | A typed edge between two notes, with a **kind**, a direction (or symmetric), an optional time span, optional valence, reasons and text. |
| **Relation kind** | An entry in the relation registry (`parent`, `spouse`, `ally`, `vassal`…) that gives the labels, direction, inverse, category, style and layout role. |
| **Category** | Groups kinds for filtering and coloring: `kinship`, `romance`, `personal`, `political`, `economic`, `military`, `religious`, `membership`, custom. |
| **Valence** | A number from −3 (war, blood feud) to +3 (sworn alliance, devoted). Optional. Drives color in sentiment views. |
| **Union** | A partnership that can have children: marriage, betrothal, affair, concubinage. Drawn as its own small node in family layouts. |
| **Placeholder** | A person or entity mentioned in a relation but without a note ("unnamed daughter"). |
| **Derived relation** | A relation computed from others (siblings from shared parents, house-to-house union from a marriage), never stored. |
| **Relation source** | Where a relation came from: a property, a relationship note, a body inline field, or a derivation. Every edge can be clicked back to its source. |
| **Board** | A saved relationship view: a note that defines the scope, kinds, mode and layout (like a map note defines a map). |

### 3.2 Three ways to store a relation

Relations need to be cheap when they're simple (a child's parents) and rich when they matter (a political marriage with a story). So there are three storage forms, all read into the same in-memory relation graph.

**A. Property relations** (exists today). A link property whose schema field names a kind:

```yaml
---
type: character
fc-date: "1335"
fc-end: "1369"
house: "[[House Dorofei]]"
parents: ["[[Mitya Dorofei]]", "[[Kseniya Terenti]]"]
spouse@1358: "[[Alina Jekaterina]]"
title@1355: "[[Head of House Dorofei]]"
---
```

```yaml
# _worldbuilder/types/character.yaml (additions)
fields:
  parents:  { type: links, target: [character], kind: parent, inverse: true }   # "Vanya is child of Mitya"
  spouse:   { type: links, target: [character], kind: spouse, temporal: step }
  lovers:   { type: links, target: [character], kind: lover, secret: true }
  house:    { type: link,  target: [faction],   kind: member, temporal: step }
  title:    { type: links, target: [title],     kind: holds, temporal: step }
```

The existing `relation: "ruled by"` string keeps working: a field with `relation` and no `kind` gets an automatic kind named after its key, so nothing in current vaults breaks.

**B. Relationship notes.** A note whose type extends `relationship`, for relations that deserve a body, dates, several reasons, or more than two members:

```yaml
---
type: union
kind: marriage
partners: ["[[Leonti Vikentiv]]", "[[Violetta Yevgeni]]"]
fc-date: "1356"
purpose: "End the Dorofei–Vikentiv rivalry"
houses: ["[[House Dorofei]]", "[[House Vikentiv]]"]   # optional; derived if missing
---
# Dorofei–Vikentiv Union

This union was an attempt to end the long rivalry between the two houses...

> [!secret] GM only
> House Dorofei hid that Violetta was not a true Dorofei until after the wedding.
```

```yaml
---
type: rivalry
between: ["[[House Vikentiv]]", "[[House Gerasim]]"]
reasons: [ideals]
valence: -2
fc-date: "1340"
---
# Vikentiv–Gerasim rivalry

Strongly clashing ideals: Vikentiv's freedom of self against Gerasim's pure bloodline.
```

Starter relationship types: `relationship` (generic, with `kind`), `union`, `alliance`, `rivalry`, `vassalage`, `trade-agreement`, `feud`. The existing `treaty` and `war` history types also act as relationship notes (their `sides` / `participants` become edges for the span of the event).

**C. Body inline fields** (optional, off by default). Dataview-style `rival of:: [[House Gerasim]]` lines in a note body are read as relations if the user turns this source on, so vaults already written for Dataview light up without edits. Worldbuilder never writes this form.

**Which form the editor writes.** When the user draws an edge, the editor writes form A on the note that "owns" the relation (the child for `parent`, the vassal for `vassal`, the alphabetically first note for a symmetric kind, unless the kind says otherwise). The relation popover has **Promote to note**, which moves it to form B and keeps everything. Form B is suggested automatically when the user types a description, adds reasons, or links an event.

### 3.3 The relation registry

Kinds live in `_worldbuilder/relations.yaml` (optional; a starter set is built in, and the user's file overrides or extends it):

```yaml
categories:
  kinship:   { color: "#8d99ae" }
  romance:   { color: "#e07a9b" }
  political: { color: "#457b9d" }
  economic:  { color: "#e9c46a" }
  military:  { color: "#e63946" }

kinds:
  parent:
    label: "parent of"
    inverse: "child of"
    category: kinship
    directed: true
    layout: descent          # family layout treats it as a generation step
    order-by: fc-date        # siblings ordered by birth; `birth-order` overrides
    variants: [biological, adoptive, foster, claimed]
  spouse:
    label: "married to"
    symmetric: true
    category: kinship
    layout: union            # becomes a union node between the partners
    union-kind: marriage
  lover:
    label: "lover of"
    symmetric: true
    category: romance
    layout: union
    union-kind: affair
    style: { dash: true }
  member:
    label: "member of"
    inverse: "has member"
    category: membership
    layout: cluster          # used to group nodes (houses, guilds)
  holds:
    label: "holds"
    category: political
    badge: crown             # node badge while the relation holds
  ally:
    label: "allied with"
    symmetric: true
    category: political
    valence: 2
  rival:
    label: "rival of"
    symmetric: true
    category: political
    valence: -1
    style: { dash: true }
  war:
    label: "at war with"
    symmetric: true
    category: military
    valence: -3
    style: { width: 3 }
  vassal:
    label: "vassal of"
    inverse: "liege of"
    category: political
    layout: hierarchy        # layered layout puts the liege above
  trade:
    label: "trades with"
    symmetric: true
    category: economic
    weight-by: volume        # line width from a property on the relationship note
  reasons: [ideals, history, trade, religion, territory, blood, honor]   # suggestions for `reasons`
```

Each kind can set: labels and inverse label, `symmetric` or `directed`, category, default valence, style (color, dash, width, arrow), node badge, layout role (`descent`, `union`, `cluster`, `hierarchy`, `none`), allowed endpoint types, ordering, variants, whether it rolls up ([§10.4](#104-roll-up-from-people-to-houses-to-nations)), and whether it's secret by default.

### 3.4 Time

Relations use the same time rules as everything else ([DESIGN.md §9](DESIGN.md#9-time-and-history)):

- **Property relations** follow temporal keys: `spouse@1358`, `house@1340`, `allies@1372: []` (the alliance ended).
- **Relationship notes** hold from `fc-date` to `fc-end`.
- **Implicit ends**: a marriage ends when a partner dies unless `fc-end` says otherwise; a person shows as dead after their `fc-end`. The canvas's red/green coloring is this rule.
- **Kind-level rules**: `parent` relations are timeless once the child is born, but the child only appears after `fc-date`.

At any time T the engine produces the relation graph **as of T**; timeless mode shows everything with dates on hover.

### 3.5 Placeholders (unknown people)

Many canvas cards are empty: spouses and children the author hasn't named. Creating a note for each would clutter the vault, so a plain-text item in a link list is a placeholder:

```yaml
parents: ["[[Grigori Dorofei]]", "Unnamed wife"]
```

Placeholders appear as dashed cards, take part in layout, and have **Make note** in their menu. Two placeholders with the same text on the same note are the same node; placeholders on different notes are different, unless the user merges them (which writes a note).

### 3.6 Houses, branches and other groups

A house is a `faction` note. Useful extra fields, all optional:

```yaml
type: faction
subtype: noble-house
founded-by: "[[Vlad Gerasim]]"
branch-of: "[[House Dorofei]]"        # cadet branch, e.g. the Tamerian branch
seat: "[[Wrigord]]"                   # used for map anchoring (§7.2)
ideals: [Order, Tradition, Conservatism]
power: [Military, Wrigord City Council, Landholding]
color: "#1d3557"                      # house color for cards and hulls
```

Membership is the `member` kind (usually the character's `house` property, temporal so marrying in or founding a new house shows: Vlad Gerasim's `house@1345: "[[House Gerasim]]"`). If a character has no `house`, it can be **inferred** from the father or mother, by a rule set per world (patrilineal, matrilineal, or none), and the inferred value is shown in italics.

---

## 4. Architecture overview

```mermaid
flowchart LR
    subgraph Vault["Vault (notes)"]
        P["Property relations"]
        RN["Relationship notes"]
        IF["Inline fields (opt-in)"]
        B["Board notes + .board.json"]
    end
    subgraph Core["packages/core/src/relations"]
        REG["Relation registry"]
        EXT["Extractors"]
        DER["Derivations"]
        RG["RelationGraph @ T"]
        Q["Queries (kin-of, path)"]
        CHK["Checks"]
    end
    subgraph UI["apps/desktop/src/relations"]
        BV["Board view"]
        L["Layout engines (worker)"]
        R["Renderers: auto, map, matrix…"]
        ED["Edit tools"]
    end
    P & RN & IF --> EXT --> RG
    REG --> EXT & DER
    DER --> RG
    RG --> Q & CHK
    RG --> BV --> L --> R
    B --> BV
    ED -- "Mutations (Vault.apply)" --> Vault
```

- **Extractors** turn each storage form into raw relations, each with its source location.
- **Derivations** add computed relations (siblings, in-laws, roll-ups).
- The **RelationGraph** is built per time cursor and secrets mode, cached and updated incrementally when notes change (reusing the index's change events).
- **Views** never read notes directly: they take a RelationGraph and a board's settings.
- **Edits** become ordinary `Mutation`s through `Vault.apply`, so undo, atomic writes and conflict handling are unchanged ([DESIGN.md §11.3](DESIGN.md#113-core-interfaces-sketch)).

The existing `GraphView.tsx` becomes the "All notes" preset of the board view using the general layout; its `graphData()` is replaced by the RelationGraph.

---

## 5. Boards

A **board** is a saved relationship view, stored as a note so it lives in the vault, can be linked from other notes, and syncs:

```yaml
---
type: board
scope: "type = character and house in ([[House Dorofei]], [[House Terenti]], [[House Gerasim]])"
include-kinds: [parent, spouse, lover, member, holds]
mode: auto                     # auto | map | matrix | timeline | free
layout: family                 # family | layered | network | radial | circle | clustered
cluster-by: house
time: "1374"                   # optional; empty = follow the global time cursor
map: "[[World Map]]"           # map used by map mode
card: person                   # node card template
perspective: truth             # truth | public | a perspective name (§10.2)
---
# Preia noble houses

Notes about this board, shown in its side panel.
```

- **Scope** uses the shared query language ([DESIGN.md §7.6](DESIGN.md#76-filtering)) plus the relation queries in [§10.5](#105-relation-queries-and-kinship-calculator) (`kin-of [[Aleks Dorofei]] depth 3`).
- **Expand on demand**: nodes outside the scope that are linked to it show as a "+4" stub; clicking it pulls them in for this session, and **Add to board** writes them into the scope.
- **View state** (pinned positions, collapsed branches, manual offsets, viewport, annotation shapes) goes in a sidecar `Preia noble houses.board.json` next to the note. It holds no facts: deleting it only resets the layout. Like scenarios, it syncs with the vault so a board looks the same on every device.
- A board with no note (opened from a note's **Show relations** button, or from the Graph pane) is a temporary board; **Save as board** writes the note.

### 5.1 Board screen

```text
┌───────────────────────────────────────────────────────────────────────────────┐
│ Preia noble houses   [Auto ▾ Map  Matrix  Timeline]  Layout: Family ▾  ⟲  ⤓   │
├──────────────┬─────────────────────────────────────────────────┬──────────────┤
│ Scope        │                                                 │ Selection    │
│  query…      │              ( board canvas )                   │  Vanya       │
│ Kinds        │                                                 │  Dorofei     │
│  ☑ parent    │                                                 │  1335–1369   │
│  ☑ spouse    │                                                 │  child of …  │
│  ☑ lover     │                                                 │  married to …│
│  ☐ member    │                                                 │  [Open note] │
│ Clusters     │                                                 │  Relations ▾ │
│  ☑ by house  │                                                 │              │
│ Perspective  │                                                 │              │
│  ◉ truth     │                                                 │              │
│  ○ public    │                                                 │              │
├──────────────┴─────────────────────────────────────────────────┴──────────────┤
│ Time  ◀ ───────────────●──────────────────────── ▶ 1374   (shared time bar)   │
└───────────────────────────────────────────────────────────────────────────────┘
```

The left panel and the legend are the same component in every mode. The time bar is the existing `TimeBar.tsx`.

---

## 6. Mode 1: Auto layout

The editor places everything. The user can pin nodes, but never has to.

### 6.1 Layout engines

Different relation structures need different layouts. Each board picks one; **Auto** picks for the user from the structure of the graph (mostly `descent` edges → family; mostly `hierarchy` → layered; otherwise network).

| Layout | Use | Algorithm |
|---|---|---|
| **Family** | Family trees, dynasties | Layered (Sugiyama) with union nodes, generations as layers, house clusters ([§6.3](#63-family-layout)) |
| **Layered** | Vassalage, org charts, chains of command, "part of" | Sugiyama: layer assignment, crossing reduction, coordinate assignment, orthogonal or spline edges |
| **Network** | House politics, nation relations, any mixed graph | Stress majorization with crossing-reduction passes ([§6.4](#64-network-layout)) |
| **Clustered network** | Many factions with members | Network layout of clusters, then each cluster laid out inside its hull |
| **Radial** | One character's world ("ego view") | Selected node in the center, rings by hop distance, ordered to reduce crossings |
| **Circle** | Small sets where every pair matters (the six houses) | Nodes on a circle, order chosen to minimize crossings; edges as chords or arcs |

**Library.** [ELK](https://eclipse.dev/elk/) via `elkjs` covers layered (with compound nodes, orthogonal routing and strong crossing minimization), stress, radial and force. It runs in a **web worker** so layout never blocks the UI. The family and network layouts add pre- and post-processing around it ([§6.3](#63-family-layout), [§6.4](#64-network-layout)). The engine interface ([§11.2](#112-interfaces-sketch)) allows swapping in other libraries (`d3-force`, `cola.js` for constraints) per layout.

### 6.2 What "minimal overlap" means here

All layouts are scored on the same measures, so they can be compared and tuned, and shown in a debug overlay:

1. **Node overlap**: zero. Every layout ends with an overlap-removal pass (cards are big rectangles, not points).
2. **Edge–node overlap**: edges never run under a card that isn't one of their ends. Routing goes around cards (orthogonal routing in layered layouts, spline routing with obstacles in network layouts).
3. **Edge crossings**: as few as possible. This is the main quality measure.
4. **Edge–edge overlap**: parallel edges between the same pair are fanned out; collinear edges sharing a corridor are separated or bundled ([§6.5](#65-edge-routing-and-labels)).
5. **Label overlap**: edge and node labels are placed after routing, with collision avoidance.
6. **Edge length spread** and **aspect ratio**: secondary, keep the drawing compact and readable.

### 6.3 Family layout

Family trees are not trees: people have two parents, marry across houses, remarry, and have children with several partners. The layout handles this with **union nodes** and generations.

**Steps**

1. **Build the family graph.** For each pair of partners (from `spouse`, `lover` or a union note), make a union node. Each child is attached to the union of its parents; a child with one known parent attaches to a single-parent union. Edges: partner → union, union → child.
2. **Assign generations.** By default, by descent depth from the oldest ancestors, so partners share a layer (married-in partners are pulled to their spouse's layer). Option: **time axis**, where the vertical position is the birth year, so generations that overlap in time read correctly and the time cursor becomes a horizontal line across the tree.
3. **Cluster by house.** Each house is a compound node (ELK hierarchical layout) so its members stay together, like the canvas groups, but computed. A person who marries into another house stays in their birth house cluster with a short union edge across, or moves to the spouse's house cluster, per board setting.
4. **Reduce crossings.** Layer-by-layer barycenter sweeps plus transposition (ELK's layer sweep), with the constraints that partners are adjacent to their union node, siblings stay in birth order (the canvas edge labels 1, 2, 3…), and the line of succession can be kept on the left.
5. **Assign coordinates** (Brandes–Köpf, balanced), so parents sit centered over their children.
6. **Route edges** orthogonally: a horizontal bar under each union, vertical drops to each child, the classic genealogy look.
7. **Cut long edges.** When a marriage would drag an edge across half the drawing (a Dorofei marrying a Gerasim placed far away), the layout may show a **linked copy** of the person (a ghost card, "→ see House Gerasim"). Copies are used only when they remove more crossings than a threshold; clicking one jumps to the original.

**Options:** direction (top-down, left-right), collapse branches (a collapsed branch shows as a "+12 descendants" stub), show only the bloodline of a person (ancestors and descendants), show siblings' spouses or not, hide placeholders.

### 6.4 Network layout

For mixed relations (the six houses, nations, guilds), with few nodes but dense edges:

1. **Initial layout** with stress majorization (ELK `stress`), which keeps graph distance close to drawing distance and is deterministic.
2. **Crossing reduction**: for small graphs (under ~60 nodes) run several seeds and orderings in the worker and keep the one with the best score ([§6.2](#62-what-minimal-overlap-means-here)). This is cheap at this size and works much better than one force run. For larger graphs, one run plus local node swaps that remove crossings.
3. **Valence pull** (optional): allies drawn closer together, rivals and enemies pushed apart, so the drawing itself shows the political blocs.
4. **Cluster constraints**: members of a faction or alliance inside one hull.
5. **Overlap removal** and **routing** ([§6.5](#65-edge-routing-and-labels)).

### 6.5 Edge routing and labels

- Several relations between the same pair (Dorofei and Vikentiv are rivals *and* linked by a union) are drawn as one **multi-edge**: parallel curves, or one line with stacked labels when zoomed out.
- Arrowheads only on directed kinds. Symmetric kinds have none; asymmetric feelings (A trusts B, B despises A) draw as two half-lines meeting in the middle, each colored by its own valence ([§10.3](#103-asymmetric-relations-and-sentiment)).
- **Edge bundling** (optional) for dense boards: edges that run the same way are pulled together.
- **Labels** sit along the edge, flip to stay upright, hide when zoomed out, and always show on hover. The label is the kind's label plus reasons ("Rivals: ideals, history").

### 6.6 Stability and animation

A layout that jumps around whenever the data changes destroys the reader's mental map.

- **Incremental layout**: when nodes are added or the time cursor moves, the new layout starts from the previous positions and changes as little as possible (ELK interactive mode / seeded stress).
- **Animated transitions**: nodes slide to new positions; nodes that stop existing at the time cursor fade out (or stay as faded ghosts, a board option, so the tree's shape doesn't jump while scrubbing).
- **Pins**: dragging a node pins it (stored in `.board.json`); layouts treat pins as fixed. **Re-layout** (⟲) clears unpinned positions; **Unpin all** clears everything.
- Layout results are cached per board, scope and time in the worker, so scrubbing back and forth is instant.

### 6.7 Node cards

Cards are rendered from note data by **card templates**, chosen per type or per board:

- `person`: name, life span, sex symbol, portrait (from an `image` property), house color stripe, badges from relations that hold at T (👑 for `holds` a title), dead shown desaturated with a † after the dates.
- `house`: name, color, ideals, power (the content of the connections canvas cards), member count at T.
- `nation`: name, flag, capital, ruler at T.
- `compact`: a dot and a name, for big graphs.

Templates are small declarative files (fields, icons, layout), with the option of a custom React component through the plug-in registry ([§11](#11-extensibility-architecture)). Level of detail switches automatically with zoom: full card → name only → dot.

---

## 7. Mode 2: Map anchored

The same relations, drawn on a map between places. This extends the link overlay ([DESIGN.md §7.5](DESIGN.md#75-link-overlay)) rather than replacing it: the overlay becomes the map renderer of the relation graph.

### 7.1 Two ways in

- **From a board**: switch the mode to **Map**. The board's scope, kinds, filters and time carry over; nodes move to their anchors on the board's `map`.
- **From a map**: the **Relations** layer in the layers panel, with kind and category toggles and a scope query. Selecting a city or faction on the map shows its relations ("Selected" mode, the existing default).

### 7.2 Anchoring: where does a node go on the map?

Cities and regions have places. Characters, houses and nations usually don't, so each type has an **anchor rule**, a chain of fields to follow until a place is found:

```yaml
# _worldbuilder/types/character.yaml
anchor: [coords, at, home, house.seat]       # first one that resolves, at the time cursor
# _worldbuilder/types/faction.yaml
anchor: [coords, seat, capital, territory]   # territory = a region: anchor at its label point
# _worldbuilder/types/nation.yaml
anchor: [capital, territory]
```

- Anchors resolve **at the time cursor**: a character who moved, a house that changed seat, a capital that moved are all drawn where they were.
- Nodes with no anchor are listed in an **Unplaced** tray at the side of the map with their relation count; dragging one onto the map offers to set its anchor field (`home`, `seat`…).
- A node anchored in a **child space** (a character living in a district of a city map) anchors to the child space's anchor on the world map, as the overlay already does.

### 7.3 Aggregation

Many nodes share an anchor (ten Dorofei living in Wrigord). Drawing each relation separately would be noise, so:

- Nodes on the same anchor merge into a **stack** with a count; edges between stacks merge into one edge per kind with a count and a width by count ("Wrigord ↔ Thessa: 4 marriages, 1 rivalry").
- Relations **inside** a stack (Dorofei married to Terenti, both in Wrigord) show as a small ring badge on the stack, expanded on click.
- **Roll-up level** ([§10.4](#104-roll-up-from-people-to-houses-to-nations)): show people, houses, or nations. At nation level, the map shows nation-to-nation relations between capitals or territories.
- Zooming in splits stacks that resolve to different places in a city map.

### 7.4 Drawing on the map

- **Arcs**, not straight lines: curvature separates edges in both directions and avoids running along coastlines and labels. Edges between the same pair fan out.
- **Bundling** at world zoom: edges that leave a region in the same direction bundle into one trunk (force-directed edge bundling, computed in the worker on the projected anchor positions).
- Edges avoid map labels and marker icons where possible (route around their boxes, or fade under them).
- **Region relations as fills**: for nation-level relations, an alternative to lines is a **choropleth**: select a nation and every other territory is tinted by its relation to it (green ally, grey neutral, red war). This scales much better than lines between many nations.
- **Off-map ends**: a stub and a count badge, as in the existing overlay ("+3 off-map").
- **Animated time**: alliances appear and break as the time cursor moves; during playback, a relation starting or ending gets a brief pulse, like the map's founded/destroyed flourishes.
- **Travel along relations** (optional): for `trade` kinds with route shapes, follow the route geometry instead of an arc.

### 7.5 Editing on the map

Drawing a relation on the map works as on the board: drag from one marker to another, pick a kind. When an end is a place but the relation is meant for a person or house there, the picker offers "Relation between *Wrigord* / *House Dorofei* (seat) / *Aleks Dorofei* (lives here)".

---

## 8. Additional modes

The mode switch is a registry ([§11](#11-extensibility-architecture)), so these can come later.

### 8.1 Free mode (manual board)

For users who like to arrange things themselves, as in the canvases. All nodes are placed by hand (with snapping and alignment guides); new nodes get an automatic position near their neighbors. **Tidy selection** runs the auto layout on just the selected nodes. Positions are saved in `.board.json`. Free mode and auto mode can be mixed: in auto mode every pinned node is a free node.

### 8.2 Matrix mode

An adjacency matrix: rows and columns are nodes, cells show the relation kinds and valence between each pair. For nations and houses this is often clearer than any drawing: every pair is visible, nothing crosses, and empty cells show relations the author hasn't decided yet. Rows ordered by cluster (alliances form visible blocks). Clicking a cell creates or edits the relation between that pair.

### 8.3 Timeline mode

Relations as bands over time: one lane per node (or per pair), with marriage, alliance and war bands. Shows how the political landscape changed, e.g. Dorofei–Vikentiv: rivalry, then the union of 1356, then rivalry again. Reuses the Timeline view's axis and interaction (`Timeline.tsx`).

### 8.4 Ego view

A radial layout centered on one note, rings by hops, kinds filtered. Opened from any note with **Show relations** (and in the note panel's existing local graph). Handy at the table: "who does this NPC know?".

---

## 9. Editing

### 9.1 Creating relations

- **Drag from a node's handle to another node** → kind picker, filtered by the two types (a character to a character offers kinship, romance and personal kinds first). Recently used kinds on top.
- **Drag to empty space** → create a new note (or placeholder) and the relation in one step.
- **Quick actions** on a person card: *Add child*, *Add spouse*, *Add parent*, *Add sibling* (creates the child with the same parents). *Add child* asks for name, sex, birth year, and the other parent from the person's unions.
- **Keyboard entry** for speed (R7): select a person and type `+c Elmira ♀ 1375` (child), `+s Alina Jekaterina 1358` (spouse), `+p` (parent). One line per relative; the parser shows what it will create before writing.
- **Paste a list**: paste lines like `Vanya Dorofei ♂ 1335-1369, child of Mitya Dorofei and Kseniya Terenti` to create notes and relations in bulk, previewed first.

### 9.2 Editing and inspecting a relation

Clicking an edge opens the **relation popover**: kind, direction, dates (with the calendar-aware date input), valence, reasons, variant (biological / adoptive / claimed), secret toggle, perspective, the source location ("from *parents* in Vanya Dorofei.md, line 6"), and the description if it's a note. Buttons: *Open source*, *Promote to note*, *Reverse*, *Delete*.

The **note panel** gets a **Relations** section grouped by category, with inverse labels ("child of Mitya Dorofei", "parent of Elmira…"), derived relations in italics ("sibling of Maks"), and an **Add relation** button. This also improves the existing backlinks panel.

### 9.3 Where writes go

Every edit is a `Mutation` list through `Vault.apply`, one undo step with a readable label ("Add child Elmira Dorofei to Aleks Dorofei"). The owner rule from [§3.2](#32-three-ways-to-store-a-relation) decides which note is changed. Symmetric relations are written **once**; the engine adds the reverse. If both sides already have it (hand-written in Obsidian), that's fine: they merge into one edge, and a check offers to remove the duplicate.

Deleting a node from a board only removes it from the board's scope; deleting the note is a separate, explicit command.

---

## 10. Suggested features

These go beyond the two required modes. Each is designed to fit the registries, so any can be skipped or done later.

### 10.1 Time scrubbing everywhere

The global time cursor drives every board: people appear at birth and grey out at death, marriages form and end, alliances flip. The canvas's manual red/green colors become automatic. **Play** animates a dynasty across a century. A board can also be **frozen** at a date (`time:` in the board note) to show "the court in 1374".

### 10.2 Secrets and perspectives: public story vs truth

The canvases are full of hidden truths: Violetta presented as a true Dorofei, the Tamerian Tragedy blamed on another family while Aleks arranged it, Bogdan's secret second family. This needs more than a secret flag.

- **Secret relations**: any relation can be `secret` (the field, a `secret: true` relationship note, or a `> [!secret]` block). Secret relations are hidden in player view and exports, as with every other secret ([DESIGN.md §10](DESIGN.md#10-secrets-and-player-view)), and respect `revealed-in`.
- **Perspectives**: a relation can be marked as one perspective's version: `variant: claimed` for a claimed parent, or `perspective: public` on a relationship note. A board's **Perspective** switch shows *truth* (GM), *public* (what everyone believes), or a named faction's belief ("what House Vikentiv thinks"). Where the versions differ, GM mode shows both: the true edge solid and the public one as a dotted ghost labelled "claimed".
- Combined with reveals by session, the GM can see "what the players believe about the Dorofei succession as of Session 8".

### 10.3 Asymmetric relations and sentiment

Feelings aren't always mutual. A relationship note can carry `valence-a` and `valence-b` (or property relations on both sides with different kinds). The board draws two half-edges, each colored by its own side. A **sentiment view** colors every edge by valence on a red–grey–green scale, which turns the house connections canvas into a heat map of tension.

### 10.4 Roll-up from people to houses to nations

Relations between members imply relations between their groups. A **roll-up derivation** turns "Erast Dorofei married to Lana Gerasim" into "House Dorofei ↔ House Gerasim: union (1 marriage, 1320)", and characters at war into their nations at war. The board's **level** setting (people / houses / realms) chooses what to show; rolled-up edges list their underlying relations on hover. Which kinds roll up, and into what, is set per kind (`roll-up: tied` in `relations.yaml`; `self` keeps the kind). This connects the two canvases: the family tree and the house connections become two levels of one board.

### 10.5 Relation queries and kinship calculator

The query language ([DESIGN.md §7.6](DESIGN.md#76-filtering)) gains relation operators, usable in boards, maps, search and table views:

```text
related-to [[Aleks Dorofei]] via parent, spouse depth 3
ancestor-of [[Elmira Dorofei]]
descendant-of [[Rodion Dorofei]] and alive
kin-of [[Vanya Dorofei]] depth 2
allied-with [[House Dorofei]]                  -- at the time cursor
path [[Aleks Dorofei]] to [[Leonti Vikentiv]]   -- shortest relation path
```

The **kinship calculator** names the relation between two people ("Elmira is Vanya's great-niece", "second cousin once removed"), from the parent graph, with the path highlighted on the board.

### 10.6 Succession lines

Title holders (👑 in the canvas) come from the `holds` kind with dates. A **succession view** lists the holders of a title over time and computes the current line of succession under a rule chosen per title (male-preference primogeniture, absolute primogeniture, agnatic seniority, elective…), highlighting the heir on the family tree. Scrubbing the time cursor shows how the line shifts after each death, which makes plots like the Tamerian Tragedy visible: four heirs die, and Aleks moves to the front.

### 10.7 Story groups and annotations

The canvas groups (The Tamerian Tragedy, Betrayal, Keep the Bloodline Pure) are events involving a set of people. On a board, any **event or history note** whose `participants` are on the board can be shown as a soft hull around them, labelled with the event's title, with its summary on hover. Toggle per event or per history type. Free-form sticky notes and arrows (not facts) can also be added to a board and are stored in `.board.json`.

### 10.8 Consistency checks

Added to the Consistency panel ([DESIGN.md §8](DESIGN.md#8-search-navigation-and-other-views)), each with a one-click fix where possible:

- Child born before a parent, or after a parent's death (beyond a configurable gap for the father).
- A parent too young or too old at the birth (thresholds per species).
- Marriage outside either partner's life span.
- Cycles in descent (someone is their own ancestor).
- A symmetric relation written on both sides with different dates.
- A directed relation whose endpoint types don't match the kind (a city as a parent).
- `house` membership that disagrees with the inference rule (flagged, not fixed: may be deliberate, like Vlad).
- A relation to a note that doesn't exist (broken link) or to a placeholder that matches an existing note's name ("Unnamed wife" vs a new note).

### 10.9 Import and export

- **Obsidian Canvas import.** A wizard reads a `.canvas` file and proposes notes and relations, with a preview: cards with "Name ♂ (1319-1355)" become characters with sex and dates; small cyan/orange nodes become unions; numbered child edges become `parents` with birth order; edges with labels become relations whose kind is picked by matching the label ("Allies" → `ally`, "Rivals - Ideals, History" → `rival` with reasons); groups become houses or events, chosen per group; empty cards become placeholders; card colors map to a meaning the user picks (red = dead → no change needed, dates already say it). Existing notes are matched by name. The canvas file itself is left untouched. The two Erathis canvases are the test fixtures.
- **GEDCOM** import and export for family trees, so authors can use genealogy tools or bring in trees they already have.
- **Export** a board as SVG, PNG or PDF (print-size family trees across several pages), GM or player version, at a chosen date, with a legend. Also **Mermaid** and **CSV** (edge list) export.

### 10.10 Player view

Boards open in the player view window ([DESIGN.md §10.3](DESIGN.md#103-player-view-second-window)) with secrets filtered and the public perspective forced: a shareable "known noble houses" chart for the table.

### 10.11 Smaller ideas

- **House colors** propagate to cards, hulls and map stacks.
- **Generation numbering** and "as of T, age 39" on cards.
- **Highlight on hover**: hovering a person highlights their unions, parents and children, and dims everything else.
- **Search on the board** (Ctrl+F) that pans to the match.
- **Saved views within a board** (bookmarks for "Tamerian branch", "Gerasim scandal").
- **Statistics panel**: living members per house at T, marriages between each pair of houses, average life span.

---

## 11. Extensibility architecture

Everything that might grow is a registry entry behind a small interface. Built-ins use the same registries as future additions.

### 11.1 Registries

| Registry | Adds | Examples |
|---|---|---|
| `RelationKinds` | Kinds (from `relations.yaml` and built-ins) | `parent`, `ally`, `owes-debt-to` |
| `Extractors` | New storage forms | property, relationship note, inline field, a future "chat log" form |
| `Derivations` | Computed relations | sibling, in-law, cousin, roll-up, inferred house |
| `LayoutEngines` | Layouts | family, layered, network, radial, circle |
| `ViewModes` | Whole renderers | auto, map, free, matrix, timeline |
| `CardTemplates` | Node cards | person, house, nation, compact |
| `Checks` | Consistency rules | birth after death, cycles |
| `Importers` / `Exporters` | Formats | canvas, GEDCOM, SVG, Mermaid, CSV |
| `QueryOperators` | Relation queries | `ancestor-of`, `kin-of`, `path` |

### 11.2 Interfaces (sketch)

```ts
interface RelationKind {
  id: string;                       // "parent"
  label: string;                    // "parent of"
  inverse?: string;                 // "child of"
  symmetric: boolean;
  category: string;
  valence?: number;                 // -3..3
  layoutRole: "descent" | "union" | "cluster" | "hierarchy" | "none";
  style?: EdgeStyle;
  badge?: string;
  rollup?: { via: string; as: string };
  secret?: boolean;
}

interface Relation {
  id: string;                       // stable: source + key + target
  kind: string;
  from: NodeRef;                    // note path or placeholder
  to: NodeRef;
  span?: { from?: WorldTime; to?: WorldTime };
  valence?: number;
  reasons?: string[];
  variant?: string;                 // biological, adoptive, claimed…
  perspective?: string;             // "truth" if absent
  secret: SecretInfo;
  source: RelationSource;           // property, note, inline, derived (+ location for click-to-source)
  order?: number;                   // birth order etc.
}

type NodeRef = { note: string } | { placeholder: string; owner: string };

interface RelationGraph {
  at: WorldTime | "timeless";
  nodes: Map<string, GraphNode>;
  edges: Relation[];
  neighbors(node: string, kinds?: string[]): Relation[];
  subgraph(scope: Query, opts?: { depth?: number; kinds?: string[] }): RelationGraph;
}

interface Extractor   { id: string; extract(note: Note, ctx: ExtractContext): Relation[] }
interface Derivation  { id: string; derive(graph: RelationGraph, ctx: DeriveContext): Relation[] }

interface LayoutEngine {
  id: string;
  accepts(graph: LayoutGraph): number;          // 0..1 fit score, for "Auto" layout choice
  layout(graph: LayoutGraph, opts: LayoutOptions, previous?: Positions): Promise<LayoutResult>;  // runs in the worker
}

interface LayoutResult {
  positions: Positions;             // node boxes
  routes: Map<string, Path>;        // edge geometry
  labels: Map<string, Point>;
  ghosts?: GhostNode[];             // linked copies (family layout)
  score: LayoutScore;               // crossings, overlaps… (§6.2)
}

interface ViewMode {
  id: string;                       // "auto", "map", "matrix"
  label: string;
  mount(el: HTMLElement, ctx: ViewContext): ViewHandle;   // ctx: graph, board, selection, time, edit API
}

interface Check { id: string; run(graph: RelationGraph, vault: Vault): Issue[] }
```

**Rules for extensions**

- Views and layouts never write files; they call the edit API, which produces `Mutation`s.
- Derivations are pure and must not depend on each other in a cycle; the engine runs them in dependency order and caches by graph version.
- Every relation keeps its `source`, so any view can offer "open where this comes from".
- Unknown kinds (a vault edited with a newer version, or a typo) still load, drawn grey with the raw key as label, and are listed in the Consistency panel. Nothing is dropped (DESIGN.md G1).

### 11.3 Packages

Following the current layout of the repository:

```text
packages/core/src/relations/
  registry.ts        # kinds, categories, loading relations.yaml
  extract.ts         # property, note and inline-field extractors
  derive.ts          # siblings, in-laws, roll-up, inferred house
  graph.ts           # RelationGraph at T, incremental updates
  query.ts           # relation operators for the query language
  kinship.ts         # kinship calculator, succession rules
  checks.ts          # consistency checks
  import/canvas.ts   # canvas → mutations (pure, testable)
  import/gedcom.ts
apps/desktop/src/relations/
  BoardView.tsx      # pane, side panels, mode switch
  layout.worker.ts   # elkjs + family/network pre/post-processing
  modes/auto.tsx  modes/map.ts  modes/matrix.tsx  modes/timeline.tsx  modes/free.tsx
  cards/             # card templates
  edit/              # handles, kind picker, quick entry parser, relation popover
```

`GraphView.tsx` is folded into `BoardView` once the auto mode covers its features.

---

## 12. Performance

| Measure | Target |
|---|---|
| Build the relation graph for 10,000 notes | < 300 ms cold, < 10 ms incremental per changed note |
| Family layout, 200 people | < 300 ms in the worker |
| Network layout, 60 nodes, best of 20 seeds | < 500 ms |
| Network layout, 1,000 nodes | < 2 s, progressive (show a fast layout first, refine) |
| Time scrub on a 200-person board | 60 fps (cached layouts, fade only) |
| Map relations layer, 2,000 edges with bundling | < 500 ms to bundle, 60 fps pan and zoom |

Rendering: SVG for boards up to a few hundred nodes (crisp text, easy hit testing, easy SVG export); canvas or WebGL beyond that, with the same card templates drawn in a simplified style.

---

## 13. Testing

- **Unit**: extractors (every storage form, temporal keys, placeholders), derivations (siblings with half-siblings, in-laws, roll-up), kinship names, succession rules, query operators.
- **Property-based** (fast-check): random family graphs never produce cycles in derived relations; symmetric relations are always reported once; layouts never overlap nodes.
- **Layout quality**: golden scores (crossings, overlaps) on fixture graphs, including both Erathis canvases after import; a regression fails if the score gets worse beyond a tolerance.
- **Round-trip**: editing on a board then reading the note in a fixture vault keeps unknown properties, comments and order (the existing writing tests).
- **Import**: the two Erathis canvases import to an expected set of notes and relations (snapshot).
- **End to end**: create a family on a board, scrub time, switch to map mode, toggle player view, confirm secrets are hidden.

---

## 14. Roadmap

Phases sized like the existing PHASE docs. Each phase is usable on its own.

| Phase | Scope | Result |
|---|---|---|
| **R1. Relation model** *(built: [PHASER1.md](PHASER1.md))* | Registry and `relations.yaml`, `kind` on schema fields, property and relationship-note extractors, RelationGraph at T, placeholders, Relations section in the note panel | Relations exist as a first-class model; nothing new to look at yet except the note panel |
| **R2. Boards and auto layout** *(built: [PHASER2.md](PHASER2.md))* | Board notes and `.board.json`, BoardView, elkjs worker, network, layered and circle layouts, scoring, pins, stable re-layout, cards, replace `GraphView` | The house connections canvas can be rebuilt as a live board |
| **R3. Family layout** | Union nodes, generations and time axis, house clusters, birth order, orthogonal routing, linked copies, collapse, derived siblings and in-laws, quick actions and keyboard entry | The noble houses canvas can be rebuilt and kept up to date easily *(built: [PHASER3.md](PHASER3.md))* |
| **R4. Map anchored mode** | Anchor rules, Unplaced tray, aggregation and stacks, arcs and bundling, choropleth, Relations layer on maps, editing on the map | Relations visible on the world map at any date *(built: [PHASER4.md](PHASER4.md); roll-up came in R7)* |
| **R5. Canvas import and checks** | Canvas import wizard, consistency checks, relation queries | The Erathis WIP canvases become notes; errors are caught *(built: [PHASER5.md](PHASER5.md))* |
| **R6. Secrets and perspectives** | Secret relations, perspectives, player view boards, reveals | GM and player versions of the same chart *(built: [PHASER6.md](PHASER6.md))* |
| **R7. Extras** | Roll-up levels, matrix and timeline modes, ego view, succession, kinship calculator, sentiment view, story hulls, GEDCOM, export | The suggested features, in any order *(built: [PHASER7.md](PHASER7.md))* |

---

## 15. Decisions and alternatives

| Decision | Chosen | Alternatives considered |
|---|---|---|
| Where relations live | In notes: properties for simple ones, relationship notes for rich ones | A central `relations.json` (easy to query, but invisible in Obsidian and breaks "the vault is the database"); canvas files as the source (no time, no types, can't be queried) |
| Parent links | On the child (`parents`) | `children` on the parent (lists get long and must be kept in order); union notes for every couple (many near-empty notes). Union notes stay available when there is something to say |
| Symmetric relations | Written once, mirrored in memory | Written on both sides (Obsidian backlinks look nicer, but the two copies drift apart) |
| Layout library | elkjs in a worker, plus own family and network steps | d3-force only (fast, but poor at crossings and no layered layout); Graphviz WASM (great layered layouts, but harder to make incremental and interactive); cola.js (constraints, but weaker at scale) |
| Layout positions | Sidecar `.board.json`, synced | In the board note's frontmatter (clutters it with hundreds of numbers); in the cache (lost between devices, so boards look different everywhere) |
| Map relations | Extend the existing link overlay | A separate map layer type (duplicates styling, filtering and off-map logic) |

---

## 16. Open questions

1. **Ownership of symmetric relations**: alphabetical owner is predictable but arbitrary. Would the user rather pick a "primary" side per kind (e.g. spouse always on both, ally on the more powerful faction)?
2. **House inference**: patrilineal by default, or no inference unless the world config says so?
3. **Placeholder identity**: should placeholders be shareable across notes ("Unnamed wife" of Grigori used as mother in two children's notes)? Today each child's note would create its own unless they are on the same note. A short id syntax (`"?wife-of-grigori"`) is one option.
4. **Inline fields**: read Dataview inline fields as relations by default, or only when turned on?
5. **Board positions in sync**: is syncing `.board.json` wanted, or should layouts be per device?
6. **Canvas import of the 👑 marker**: map it to a `holds` relation (needs a title note and dates) or to a simple `head-of-house` flag to start with?
7. **Perspective depth**: is *truth* vs *public* enough for v1, or are named per-faction beliefs needed early?
