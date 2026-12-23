---
title: Worldbuilder — Planes and portals design
status: draft
version: 0.1
date: 2026-12-23
tags: [design, planes, portals, cosmology, planning]
---

# Worldbuilder — Planes and portals: design and implementation plan

> Which other worlds there are, how they hang together, and where and when you can cross. It is feature 4 in [FEATURE-SUGGESTIONS.md](FEATURE-SUGGESTIONS.md#4-planes-and-portals).
>
> A space answers "where is this?". A plane answers "which reality is this in?", and a portal joins two of those answers.

**In short**

- A **portal is a note** with a place on the map and a `leads-to` link. Its `opens` line uses the condition language the almanac already has: `opens: phase Junon = full`. The map shows which portals are open at the cursor.
- The **cosmology board** is an ordinary board with a new **rings** layout. It works on Avasar's plane notes as they are, with gods, celestial bodies and metals as lines on the cards.
- A **plane needs no map**. It can have one later, as a space without a parent, which the app mostly supports already.
- **Planar bleed** is worked out from the portal, so plants and creatures near a rift respond through `found-in` without a zone being drawn.
- **Echo planes** show their parent's geography and store only what differs.
- Seven phases, C0 to C6. The first slice is C0 to C2: portals on the map, and the board.
- **C0 fixed a bug**: 25 of Avasar's links to planes, 16 from gods and 9 from metals, were treated as plain mentions, so boards left them out ([§3](#3-what-has-to-be-fixed-first)). It is built ([PHASEC0.md](PHASEC0.md)).

---

## 1. Goals and non-goals

### 1.1 Goals

- **K1. A plane is useful with nothing drawn.** Most planes will never have a map. They still have gods, metals, portals and a place on the board.
- **K2. A portal is one note with two ends.** It is written once, and shows up at both.
- **K3. One language for "when".** Portals use the conditions in [ALMANAC.md §4.5](ALMANAC.md#45-conditions), and anything added for them helps festivals too.
- **K4. Say what isn't known.** "It opens at random" and "you need the command word" are answers. The app shows them and never guesses a date.
- **K5. The lore wins.** Anything worked out (bleed, echoed geography, links between planes) can be replaced by hand.
- **K6. Work in any world.** Planes, a spirit realm, parallel Earths, or a network of teleport circles on one map. A world without them sees nothing new.
- **K7. Secrets hold.** A hidden plane or portal can't be worked out from what players are given.

### 1.2 Non-goals

- **Full travel times.** Route finding over terrain is phase 7d in [GEOGRAPHY.md §11](GEOGRAPHY.md), which isn't built. Portals join it when it is.
- **Different time in other planes.** One calendar and one cursor for everything. "An hour there is a day here" is text for now. The author wants it later ([answer 9](#121-answered)).
- **Hours.** Dates in the app are whole days, so "open for an hour after moonrise" is a day plus a note.
- **Spell rules**, such as who can open what at which level.
- **Importing `Planetary Map.canvas`.** The board covers the same ground from the notes ([§2.3](#23-the-canvas-and-the-notes-disagree)).
- **3D or orbital views.**

---

## 2. What the Avasar vault shows

Measured on `worlds/AvasarVault-Worldbuilder` on 2026-12-23 with the app's own engine and throwaway scripts. Nothing in the vault was changed.

### 2.1 What is there

| Finding | Numbers | What it decided |
|---|---|---|
| Plane notes | 22: 17 inner, 3 material, 2 transitive. The lore also defines bubble, outer and minor planes, but no such notes exist | The type needs more kinds. The board can start today |
| What planes link to | 20 name a `celestial_body`, 16 an `attuned_god`, 1 a `planar_metal` | Enough for full cards |
| Metals | 9 planar metals name their plane, so the link is mostly written from the metal's side | Read it from both sides. Don't ask for it twice |
| Celestial bodies | None has a note. All 20 links go to headings of one note, `Cosmology Overview` | As cards on a board they would collapse into one. They are shown as text on the plane's card |
| Echo planes | Shadow Plane and Vibrant Plane have "the same general geography" as the Material Plane | Echo spaces ([§4.5](#45-echo-planes)) |
| Portals | No notes. One permanent rift is described in detail: the **Fractured Abyss** under Odverg, discovered 1315, leading to Tenebris | The main example here, and the test case |
| Rifts have an extent | The Abyss is a blending of two planes over an area, with tunnels, elevators and an outpost on the far side | A portal can have a shape as well as a point |
| Portals within one plane | A permanent teleportation circle links the Transportation Building to the capital | `leads-to` may be a place, not only a plane |
| Bleed | A `planar-bleed` type and two attributes exist. One zone uses them, and one species (Samsier) looks for them | Keep both attributes and add to them |

One plane note was mistyped: `Voidsail` is a kind of vessel for crossing planes ([answer 3](#121-answered)). So there are 21 planes, 1 of them transitive.

### 2.2 How portals open in the lore

From `Planes Overview`. Each was tried against the condition language as it is now.

| In the lore | Can it be written today? |
|---|---|
| At the full moon | Yes: `phase Junon = full` gives 24 Sahr 1378 |
| For three days after the full moon | Yes: `phase Junon = full or within 3 days after (phase Junon = full)` gives 24 to 27 Sahr |
| When stars or moons are in position | Yes, with `eclipse`, `planet` and `phase` |
| Every ten days | **No.** There is no such term. Added in C0 |
| For only an hour | The day, yes. The hour is text |
| On a clear night, in the rain | No. Weather isn't simulated. Text |
| With a command word, a key, or a spell cast nearby | No. It depends on people, not dates. Text |
| At random, and to random planes ("planar flux") | No, on purpose. It gets a state of its own |

So a portal has two separate questions: **when** it can open (a condition) and **what it takes** (text). The design keeps them apart ([§4.2](#42-when-it-is-open)).

### 2.3 The canvas and the notes disagree

`Planetary Map.canvas` has 21 cards and 20 lines, grouping planes by planet. It is all text, so nothing keeps it in step with the notes. Three planes already differ. The author has settled it: the headings of `Cosmology Overview` are right.

| Plane | Canvas | The plane's note | Heading in `Cosmology Overview` |
|---|---|---|---|
| The Dark Beyond | Logomon | Yomi | Yomi |
| Shadow Plane | Brudash | Sahti | Brudash |
| Vibrant Plane | Junon | Aurius | Junon |

A board drawn from the notes can't drift like this. It will show the notes' version, so the Shadow Plane and Vibrant Plane notes have been corrected ([answer 2](#121-answered)). The canvas is still wrong about The Dark Beyond.

### 2.4 Can a board show it?

| Tried | Result |
|---|---|
| Planes and gods as cards | 31 cards and 16 lines, every one "attuned to": separate pairs with nothing joining them. **Not a cosmology** |
| Planes only, with god, body and metal as card lines | 22 cards, all lines right, no overlap. But the layout means nothing |
| The same, in rings by kind | Material in the middle, inner planes round it, transitive outside. No overlaps. **This is the design** |
| Order within a ring by the position of the linked heading | All 20 bodies are found, and moons land beside their planet: Gnosis (Epistos), then Eatrev, Aurora Ortus, Sutya and Vertae, its four moons |

The last row matters. The order of headings in `Cosmology Overview` already holds the planet system, so nobody has to enter it again.

### 2.5 Does bleed work?

A 5 km circle was put at Odverg as an ordinary `planar-bleed` zone from 1315:

| Asked | Answer |
|---|---|
| Locality at Odverg in 1300 | Nothing |
| Locality at Odverg in 1320 | Tenebris, strength 7 |
| Where `planar-bleed is tenebris` holds | 75.9 km², worked out exactly |
| Where `planar-strength >= 5` holds | 75.9 km², sampled |

So everything after the zone works already. What is missing is making the zone from the portal, and knowing which attribute value belongs to a plane: 8 of the 10 values match a plane by name, `shadow` and `vibrant` don't, and 12 of the 22 plane notes have no value at all.

---

## 3. What has to be fixed first

Fixes 1 to 3 are built, except where a key doesn't exist yet ([PHASEC0.md](PHASEC0.md)). "Today" is how it was before.

| # | Today | Consequence | Fix |
|---|---|---|---|
| 1 | An automatic relation kind is named after its property, and the **first note read** decides what it is (`relations/graph.ts`). In Avasar a note whose type doesn't define `plane` is read before the gods and metals, whose types do ("attuned to", "found on") | All 29 `plane` links count as plain links, and boards drop those. 16 are gods' links and 9 are metals' | A type's definition always beats an undefined property, whatever the order. Two types that define the same key differently each keep their own label. A property the type doesn't define stays a plain link |
| 2 | Player files pass on settings the redactor doesn't know, and only `occurs` is checked for hidden names inside a condition | `opens: on [[Secret Rite]]` would reach players as a broken condition, dated `opens@…` too. A space with `plane: "[[Secret Plane]]"` would **name the secret plane** | Redaction ships in the same change as each key ([§7](#7-secrets)) |
| 3 | Conditions have no "every N days" | The lore's own example can't be written | A new term ([§4.2](#42-when-it-is-open)) |
| 4 | A journey's stops in another space are dropped and the rest joined with a straight line (`drawHistory` in `MapView.tsx`) | A trip through a portal looks like a walk across country | Break the line where the journey leaves the space. Fixed in C6 |

Fix 1 is worth doing whatever happens to the rest.

**A trap to avoid.** Ranges on the map are cached between dated changes only. The almanac met this with seasons. A bleed that switched on and off with its portal's condition would show old ranges, so in this design it doesn't ([D-C7](#10-decisions)).

---

## 4. Data model

### 4.1 Portals, as notes

A new starter type. It extends `place`, so coordinates, `at`, icons, layers, labels and secrets work as they do now.

```yaml
# _worldbuilder/types/portal.yaml
name: Portal
extends: place
icon: gate
color: "#7b2cbf"
dates: { start: Opened, end: Closed }
fields:
  kind: { type: enum, values: [ rift, gate, circle, crossing, flux ] }
  leads-to: { type: links, target: [ plane, place ], relation: "leads to" }
  exit: { type: coords }
  one-way: { type: bool }
  opens: { type: text, temporal: step }
  needs: { type: text, temporal: step }
  bleed-radius: { type: number }
  bleed-strength: { type: number }
expected:
  fields: [ leads-to ]
```

The starter type has no `exit` or bleed fields yet. They come with C3 and C4, which read them. `opens` isn't expected, because leaving it out means always.

The Fractured Abyss would be:

```yaml
# Fractured Abyss.md
type: portal
kind: rift
at: "[[Odverg, City of Metal]]"
leads-to: "[[Tenebris]]"
opens: always
bleed-radius: 5
bleed-strength: 9
```

It has no date, because the rift is older than 1315. That year is when it was found, which has its own event note. Strength 9 is close to the top of the scale: people pass through it all the time, at no cost.

| Key | Meaning |
|---|---|
| `coords` or `at` | The near end. `at` puts it where another place is. A `shape` makes it an area |
| `leads-to` | A plane, or a place on any plane. Several mean it varies: one of these, not known which |
| `exit` | Where it comes out, as coordinates in the plane's own space. Only used with a single plane that has a map. If `leads-to` is a place, that place is the exit |
| `one-way` | You can't come back through it |
| `opens`, `needs` | See below |
| `bleed-radius`, `bleed-strength` | See [§4.6](#46-planar-bleed) |

Every key can be dated, as elsewhere: `leads-to@1350: "[[Kaos]]"` is a portal that shifted.

### 4.2 When it is open

```yaml
opens: always                                    # the default
opens: never                                     # sealed, but still there
opens: unpredictable                             # opens, and nobody knows when
opens: phase Junon = full                        # any condition
opens: every 10 days from "1378-01-01"           # new term
opens@1322: always                               # from that year on
needs: A key of Targath, held by the Riftwardens
```

**A date range** needs nothing new. `fc-date` and `fc-end` say when the portal exists, and dated `opens@…` lines say when it was sealed or freed. "Sealed 1330 to 1345" is `opens@1330: never` and `opens@1345: always`.

**With dated lines**, the plain `opens` is the present value, as for every dated property. Only the dated lines say what held when, and before the first of them the portal is open. So a moon gate that was sealed for a while needs its condition on the first dated line too. The app warns when the plain line holds on no day.

The state on a day:

| State | When | On the map |
|---|---|---|
| **Open** | It exists, the condition holds, nothing is needed | Bright ring |
| **Open if…** | The same, but `needs` has text | Bright broken ring, with the text in the tooltip |
| **Unpredictable** | `opens: unpredictable` | Dotted ring |
| **Closed** | It exists and the condition doesn't hold | Hollow, dimmed |
| **Not there** | Before it opened for the first time, or after its end | Not drawn, like any place |
| **Unknown** | The condition has an error | Hollow, with a warning. Never shown as open |

**With no date set (Timeless)**, `always` is open and `never` is closed. A condition shows as "opens at times", with its words.

**The new term** is `every N days`, optionally `from "<date>"`. Without a date it counts from day 0 of the calendar. It works before the start date too, so the answer never depends on where you search from. It can jump straight to the next hit, so "When is the next…?" stays fast.

`opens` is a key of its own rather than `occurs`, for two reasons. `occurs` is ignored once a note has a date, and most portals have one. And an event that isn't taking place leaves the map, while a closed portal stays.

### 4.3 Planes

The existing notes stay as they are. The type gains:

```yaml
fields:
  kind: { type: enum, values: [ material, inner, transitive, outer, bubble, minor ] }
  attuned_god: { type: link, target: [ deity ], relation: "attuned to", kind: attuned }
  echoes: { type: link, target: [ plane ], relation: "echoes" }
  encompasses: { type: links, target: [ plane ], relation: "encompasses" }
  inside: { type: link, target: [ plane ], relation: "a pocket of" }
  touches: { type: links, target: [ plane ], relation: "touches" }
  bleeds-as: { type: text }
```

- `attuned` is a symmetric relation kind shared with the god's `plane` key and defined in `relations.yaml`, so a pair written on both notes is one line. Tested on Avasar: 16 pairs, and both notes agree every time.
- `inside` is for bubble planes that hang off another plane.
- `touches` is for closeness in the lore, such as the Plane of Dreams' ties to The Dark Beyond. Portals aren't listed there. Those links are worked out.

There is no starter `plane` type today. One is added, and Avasar's own type is only changed with the author's agreement.

### 4.4 Planes with maps

A plane gets a map by getting a space. A space without a parent works today.

```yaml
# _worldbuilder/config.yaml
spaces:
  world: { units: km, plane: "[[Material Plane]]" }
  tenebris: { units: km, plane: "[[Tenebris]]" }
```

The size is on the map note, as `bounds`.

- `plane` goes on a space with no parent. A city's space takes it from the world it is in.
- **Which plane a place is on:** its space's plane. A place with no position can say so with a `plane` link. On other notes `plane` keeps the meaning it has, such as a metal's origin.
- Several spaces may belong to one plane, for example two regions nobody has connected.
- "Create a map for this plane" on a plane's page writes the space and a map note for it, with the size and units it asks for. The app has no general way to make a map today (only battle maps are made for you), so this small form is new, and it can serve any space.

### 4.5 Echo planes

```yaml
spaces:
  shadow:
    plane: "[[Shadow Plane]]"
    echo-of: world
    echo-keeps: [ landmass, island, water-body, river, biome, geology, climate-zone, landmark ]
```

The echo has the parent's units, extent and coordinates, and shows the parent's notes of the listed types. The list above is the default: land and water, but no towns or borders. Nothing is copied, so a coast corrected in the world is corrected in the echo.

What differs is a note in the echo's own space:

| To… | Write |
|---|---|
| Add something | An ordinary note with `space: shadow` |
| Change something | A note with `space: shadow` and `replaces: "[[The Long River]]"` |
| Remove something | The same, without coordinates or a shape |

Dates work as usual, so a forest can vanish from the echo in a given year.

An echo of an echo isn't allowed, and neither is one with a parent. Both give an error in Checks.

### 4.6 Planar bleed

A portal with a `bleed-radius` acts as a zone: a circle round its point, or its shape grown by the radius. The radius is in the units of its space.

- It provides `planar-bleed`, with the plane's value, and `planar-strength`, with `bleed-strength`. These are the attributes the vault has.
- **The plane's value** is `bleeds-as` if set. Otherwise it is the vocabulary value that matches the plane's name, an alias, or the first word of its name, or what follows "Plane of".
- **Strength is the same throughout.** A fade towards the edge would be an invented number. For two steps, draw a zone by hand.
- **It lasts as long as the portal exists**, open or closed. The lore describes bleed as something that soaks in, and plants don't move every full moon. When a sealed portal stops bleeding, that is `bleed-strength@1330: 0`.
- With several planes in `leads-to`, it provides all their values.
- If the portal leads to a place, the plane is the one that place is on. A portal within one plane doesn't bleed.
- Zones drawn by hand keep working. Where they overlap, planes add up and the higher strength counts, as the vocabulary says today.
- If the plane has a map and the portal has an `exit`, the far side bleeds too, with the near side's plane, unless the portal is `one-way`.

---

## 5. Core

New files, in `packages/core/src/planes/`. No UI, like the rest of core.

```ts
// portals.ts
export type PortalState = "open" | "needs" | "unpredictable" | "closed" | "sometimes" | "unknown";
export interface PortalEnd { space: string; at: Pt; note?: VaultPath }
export interface Portal {
  note: VaultPath;
  near?: PortalEnd;                 // undefined: not placed yet
  far?: PortalEnd;                  // undefined: no map there
  to: VaultPath[];                  // what leads-to names
  planes: VaultPath[];              // the planes those are, or are on
  fromPlane?: VaultPath;
  oneWay: boolean;
  needs?: string;
  opens: { kind: "always" | "never" | "unpredictable" } | { kind: "when"; src: string; q: WhenQuery };
}
export function portalAt(vault: Vault, n: NoteRecord, t: Cursor): Portal | undefined;
export function portalsAt(vault: Vault, t: Cursor): Portal[];
export function portalState(vault: Vault, p: Portal, t: Cursor): PortalState;
export function portalOpenings(vault: Vault, n: NoteRecord, from: number, to: number): Occurrence[];
export function nextOpening(vault: Vault, n: NoteRecord, day: number, dir?: 1 | -1): Occurrence | null;
export function portalIssues(vault: Vault, n: NoteRecord): { key: string; message: string }[];

// planes.ts
export function planeOfSpace(vault: Vault, space: string): VaultPath | undefined;
export function planeOf(vault: Vault, path: VaultPath, t: Cursor): VaultPath | undefined;
export function spacesOfPlane(vault: Vault, plane: VaultPath): string[];
export function bleedValue(vault: Vault, plane: VaultPath): string | undefined;
export function planeLinks(vault: Vault, t: Cursor): { a: VaultPath; b: VaultPath; portals: VaultPath[]; state: PortalState }[];

// bleed.ts
export function bleedZones(vault: Vault, space: string, t: Cursor): ZoneEntry[];

// echo.ts
export function echoOf(vault: Vault, space: string): { of: string; keeps: Set<string> } | undefined;
export function echoed(vault: Vault, space: string, t: Cursor): NoteRecord[];   // after replacing and removing

// ways.ts
export function waysToGet(vault: Vault, material: NoteRecord, t: Cursor): { plane: VaultPath; home: boolean; ways: { portal: VaultPath; place?: { how: "at" | "in" | "to"; note: VaultPath }; state: PortalState }[] }[];

// journeys.ts
export function journeyPath(vault: Vault, journey: NoteRecord, t: Cursor): { pieces: JourneyPiece[]; crossings: Crossing[] };
```

`nextOpening` and `portalOpenings` cross `opens@…` dates: each stretch is searched with the line that applied then, and cut to the time the portal exists.

A note is a portal if its type is `portal` or extends it. A vault can have its own `rift` type.

### 5.1 Changed files

| File | Change |
|---|---|
| `relations/graph.ts` | Fix 1. Derived plane-to-plane relations from `planeLinks`, with the portals in `via`, as siblings do it today |
| `almanac/when.ts` | The `every N days` term, with a `jump`. Portals among `whenChoices` |
| `schema.ts` | Starter types `portal` and `plane` |
| `world.ts` | `plane`, `echo-of` and `echo-keeps` in `SpaceDef` and `parseConfig` |
| `edit/spacelink.ts` | Writing those in place, as `writeSpaceExtent` does |
| `vault.ts` | Hints and Checks for portals. `placedAt` and `shapesIn` include echoed notes |
| `locality.ts` | `buildIndex` adds `bleedZones`. `ZoneEntry` gains optional `values`, read before the note's own keys. Locality lists portals nearby |
| `where.ts` | Nothing new if the bleed is a zone in the index. Its start, end and dated keys must be among the moments `bucket` splits on. A test proves it |
| `relations/layout.ts`, `relations/board.ts` | The `rings` layout and its settings |
| `secrets.ts` | [§7](#7-secrets) |
| `population/trade.ts` | A `portal` mode (C6) |

### 5.2 The rings layout

General, like the other layouts. Nothing in it knows about planes.

```yaml
# board settings for the cosmology
type: board
scope: type = plane
isolated: true
layout: rings
ring-by: kind
ring-order: [ material, inner, transitive, outer, bubble, minor ]
ring-sort: celestial_body
ring-beside: [ inside, plane ]
card-fields: [ celestial_body, attuned_god, "<-material.plane" ]
```

- `ring-by` is any property. The first value in `ring-order` is the middle. Values not listed go outside those that are, and cards without a value outermost, with a label.
- `ring-sort` orders cards round each ring by a property. For links to headings in one note, the order is the order of the headings. For anything else, it is by number, then by name.
- Each ring is wide enough for its cards, and spread evenly. The start angle is turned to shorten the lines between rings.
- Cards moved by hand stay where they were put, as in every layout.
- `ring-beside` names link properties. A card that links to another with one sits just outside it, not in a ring.

The metal line has to come from the metals ([§2.1](#21-what-is-there)). `card-fields` gains the form `<-type.property`, "notes of this type that link here with this property": `<-material.plane` lists a plane's metals. The arrow is the one `anchor` uses in type files. This is general too: `<-character.home` would list who lives in a place.

---

## 6. User interface

### 6.1 Portals on the map

```
┌ World ▾ ─ Planes ▾ ─────────────────────────────────────┐
│                                                         │
│          ◉ Odverg                                       │
│         ((◎)) Fractured Abyss → Tenebris                │
│          ~~~ bleed ~~~                                  │
│                              ◌ Moon Gate (closed)       │
│    ◎╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌◎  circle to the capital        │
│                                                         │
└─────────────── ◄ 24 Sahr 1378 ► ────────────────────────┘
```

| Part | Behaviour |
|---|---|
| Near end | An ordinary marker with a ring for its state. It is the note's own marker, so selecting, moving, labels and layers work as they do |
| Far end | Drawn by a separate overlay (`PortalLayer`), since the map keeps one marker per note. On the plane's own map, clicking it selects the same portal |
| Same space | A dashed line between the two ends, shown for the selected portal or with the layer's "Show links" on |
| Tooltip | Where it leads, its state, and the next change: "Closed. Opens 24 Sahr 1378, for 4 days" |
| **Go through** | In the tooltip and on the page. Opens the plane's map at the exit, or the plane's page if it has no map |
| Placing one | Right-clicking the map already creates a note there. With type Portal, that form also asks where it leads and when it opens |

State has a shape as well as a colour: full ring, broken, dotted, hollow. It can be read without telling colours apart.

### 6.2 A portal's and a plane's page

A portal's page has a line under the title with the state and the next opening, and buttons for *Previous* and *Next* that move the cursor. The `opens` field reuses the almanac's condition search, with quick choices for always, never and unpredictable.

A plane's page gains a **Portals** list: name, where, state now, next opening. Below it are the plane's maps, or "Create a map".

### 6.3 The cosmology board

```
                    ┌ Plane of Dreams ─────────┐
                    ┆  (encompasses the inner) ┆
          Gnosis ── Eatrev ── Aurora Ortus ── Sutya
        ╱                                          ╲
   Feralia        ┌ Shadow ┐      ┌ Vibrant ┐       Vertae
      │           └───╌╌╌──┤      ├──╌╌╌────┘          │
   Kalament          echoes└ Material ┘           The Dark Beyond
        ╲                      ║ Fractured Abyss   ╱
          Vylmat ── Luminaria ── Tenebris ── Stratosia
```

The outer lines in the sketch only show the ring. They aren't relations.

- A **Cosmology** preset in the board panel fills in the settings of [§5.2](#52-the-rings-layout). *Save as board* then keeps it as a note, as it does now. The preset is offered when the vault has notes of type `plane`.
- Lines are `echoes`, `touches`, `inside`, and one per pair of planes joined by portals. The last has the state's line style at the cursor, a count if there are several, and opens a list of the portals.
- `encompasses` is a soft band around the planes it names, drawn with the hulls boards already use for groups. As lines, the Plane of Dreams alone would add 17.
- Gods can be added as cards by widening the scope. They then sit beside their plane, not in a ring.

### 6.4 Elsewhere

| Where | What |
|---|---|
| Map bar | The map picker groups by plane once there are two or more with maps |
| Layers | Portals, with "Only open ones", and "Portal links" |
| Locality | "Portals nearby", with distance and state. Bleed names the portal it comes from |
| Almanac | Days on which a conditional portal opens get a mark. "When is the next…?" offers portals by name |
| Filters | `open` for portals open at the cursor, and `on-plane = [[Tenebris]]`. `leads-to = [[Tenebris]]` needs nothing new |
| Influences | `on: type = portal` works already. The portal's page lists them, as other pages do |
| Checks | A condition that has an error or never holds. `leads-to` missing or not a plane or place. An `exit` with no map to be on. Several destinations with one `exit`. A bleed whose plane has no value. An echo that points at nothing |
| Workbench | Portals without a destination, and planes without a kind, through `expected` |
| Import | A canvas or prose suggestion that finds "portal to X" can propose a portal. Later, not in these phases |

---

## 7. Secrets

Players get a vault built from redacted files, and everything here is worked out again from those. So most of it is right by construction. The keys that need work:

| What | Rule |
|---|---|
| A secret portal | Gone, as any secret note. Its bleed goes with it, since it is worked out from the players' copy |
| A known portal to a secret plane | `leads-to` is removed as it is today. It shows as "leads somewhere unknown". With no plane there is no bleed |
| `opens`, and every `opens@…` | Dropped if the condition names a hidden note. Without a line the portal would count as always open, so the redactor writes `opens: unpredictable` in its place |
| `needs` | Links to hidden notes are replaced, as in other text. Marked with the secret syntax, the whole text goes |
| `exit` | Dropped with `leads-to`: coordinates on an unknown map still say something |
| `plane` on a space | Dropped if the plane is hidden. If the space has no other public use, meaning no public map or note in it, the space is dropped too, since its **name** (`tenebris`) gives it away |
| `echo-of` | Dropped with the space |
| Derived plane links | Built from the players' notes, so a secret portal draws no line |
| Future openings | The state on the cursor's day is shown. "Next opening" is GM-only at first, as the Almanac is |
| `bleeds-as` and the vocabulary | A vocabulary value such as `kaos` names a plane, and vocabularies go to players today. Values whose plane is hidden are dropped from the players' copy, unless something public uses them |

The leak scan gains a vault with a secret plane, linked from a portal, a space, a metal, a condition and a vocabulary, and fails if the plane's name appears anywhere in the players' files.

---

## 8. Implementation plan

| Phase | Delivers | Size | Needs |
|---|---|---|---|
| **C0** | Fixes, and `every N days` | S | — |
| **C1** | Portals: type, state, map, page | L | C0 |
| **C2** | The cosmology board | M | C0. Portal lines need C1 |
| **C3** | Planes with maps, far ends, going through | M | C1 |
| **C4** | Planar bleed | S–M | C1 |
| **C5** | Echo planes | M–L | C3 |
| **C6** | Journeys, sources and trade | M | C1. Better with C3 |

**The first slice is C0 to C2.** After C1, the phases C2, C3 and C4 don't depend on each other. If only one follows the slice, C4 gives Avasar the most: the Tenebris rift, its metals and Samsier are all written already.

### C0. Fixes

*Status: built* (2026-12-23, see [PHASEC0.md](PHASEC0.md)).

1. Relation kinds: a type's definition wins, whatever order notes are read in.
2. `every N days [from "<date>"]` in conditions, with its `jump`, errors and a choice in the search box.
3. The redactor checks a **list** of condition keys rather than the one name `occurs`, dated versions included. `opens` is on the list from the start.

*Done when:* a board of Avasar's gods and planes keeps its 16 lines with `attuned_god` removed from every plane note in a test copy; reversing the order of the files gives the same graph; and `every 10 days` finds the same days searching forwards and backwards.

### C1. Portals

*Status: built* (2026-12-23, see [PHASEC1.md](PHASEC1.md)). The Fractured Abyss note was agreed and added to Avasar.

1. Starter types `portal` and `plane`, with the `gate` icon that exists.
2. `portals.ts`: reading, state, openings across dated changes.
3. The near end's ring, the tooltip, the layer options and the line for portals within one space.
4. The portal's page and the `opens` field. The Portals list on a plane's page.
5. Filters, Checks, nearby portals in Locality, marks in the Almanac.
6. Redaction of all portal keys, and the leak scan.
7. Erathis gets a plane and two portals: one always open, one at the full moon. Its Ember Ley notes are a natural home for them.
8. Propose the Fractured Abyss note for Avasar. It is shown and agreed before the vault is edited.

*Done when:* in Erathis, moving the cursor over a full moon opens and closes the moon gate on the right days; a portal sealed by `opens@…` stays closed through a full moon; Timeless shows it as "opens at times"; and the players' vault passes the leak scan.

### C2. The cosmology board

*Status: built* (2026-12-23, see [PHASEC2.md](PHASEC2.md)). The Avasar board and its type changes were agreed and added.

1. The `rings` layout, `ring-by`, `ring-order` and `ring-sort`, with heading order.
2. `<-type.property` in `card-fields`.
3. Kinds for `echoes`, `encompasses`, `inside` and `touches`, and the band for `encompasses`.
4. Derived lines for portals, styled by state.
5. The Cosmology preset in the board panel.
6. Propose the board and the changes to `plane.yaml` for Avasar, whose plane notes are already corrected.

*Done when:* on a copy of Avasar the board shows 21 planes with no overlaps, Material in the middle and Epistos' four moons beside Gnosis; Targath appears on Tenebris's card though only the metal's note says so; and a portal's line changes when the cursor passes an opening.

### C3. Planes with maps

*Status: built* (2026-12-23, see [PHASEC3.md](PHASEC3.md)). The Tenebris map was agreed and added.

1. `plane` on spaces: reading, writing in place, redacting.
2. `planeOf`, `on-plane`, and the map picker by plane.
3. `exit`, the far end in `PortalLayer`, and "Go through".
4. "Create a map for this plane": the form, the space and the map note. Tenebris is the trial, with Udverg as a note, shown and agreed before the vault is edited.
5. Checks for exits and for spaces with both a parent and a plane.

*Done when:* a portal can be followed from the world to its exit on a plane's map and back, on the same date; and a plane without a map opens its page instead.

### C4. Planar bleed

*Status: built* (2026-12-23, see [PHASEC4.md](PHASEC4.md)). The values for Avasar were agreed and added.

1. `bleedValue` and `bleeds-as`.
2. `bleedZones` in the zone index, with `values` on `ZoneEntry`.
3. The faint area on the map, and "from the Fractured Abyss" in Locality.
4. The far side, where C3 is done.
5. Tests for the range cache: before the portal, after it, after its strength changes, and **back again**.
6. Propose the missing values for Avasar's vocabulary ([answer 4](#121-answered)).

*Done when:* a species with `found-in: planar-bleed is tenebris` has a range around a rift from the year it opened and none before, going in either direction; and a circle's area is within 1% of π r².

### C5. Echo planes

*Status: built* (2026-12-23, see [PHASEC5.md](PHASEC5.md)). Two maps for Avasar were agreed and added.

1. `echo-of` and `echo-keeps`: reading, checking, redacting.
2. `echoed`, used in `placedAt`, `shapesIn` and `buildIndex`, cached by vault version.
3. `replaces`: changed and removed things.
4. On an echo's map, echoed things are slightly faded and can't be dragged. "Change it here" makes the replacing note.
5. The map's background art is the parent's, with a tint.
6. Speed: opening an echo of the stress vault's world takes no more than 1.5 times as long as opening the world.

*Done when:* an echo with no notes shows the parent's land and rivers but no towns; moving a coast in the parent moves it in the echo; and a removed river is gone from the echo, its locality and its ranges, and still there in the parent.

### C6. Journeys, sources and trade

*Status: built* (2026-12-23, see [PHASEC6.md](PHASEC6.md)), except step 4, which waits for 7d.

1. Journeys break where they leave a space, and pass through a portal if one joins the two stops' spaces or places. A crossing on a day the portal is closed is a warning in Checks, not an error.
2. **How to get it** on a metal or other material with a `plane`: its plane, the portals that lead there, the places that hold them, and their state now. Avasar: Targath → Tenebris → Fractured Abyss → Odverg.
3. A `portal` edge in the grain network, between the settlement nearest each end, when both are within a day's haul and the portal is open that year. Off unless the author turns it on for the world or the portal ([answer 8](#121-answered)).
4. When 7d is built, portals become edges in route finding, with the wait for the next opening as their cost.

*Done when:* a journey from a city through the rift to an outpost and back draws two broken pieces with a portal between them, and Targath's page names Odverg.

Step 3 is the last to build. Trade covers only grain today, and planar metals move through feature 7 (goods and trade), which can use the same edge.

---

## 9. Testing

| Area | Approach |
|---|---|
| Relation kinds | Every order of three files gives the same graph. Two types with the same key |
| Conditions | `every N days`: N of 1 and 1,000, before the start date, combined with `and` and `within`. Forwards and backwards agree |
| State | A table of `opens`, `needs`, dates and cursor, with the expected state. Timeless. Errors never show as open |
| Openings | Property test: a day is in `portalOpenings` exactly when the state is not closed that day |
| Rings | No overlaps for 1, 22 and 200 cards. Cards without a value. The same result each time. Hand-placed cards stay |
| Bleed | Exact area. Overlaps with drawn zones. Cache tests as in C4 |
| Echoes | Replace, remove and add, each dated. Errors for loops |
| Secrets | The scan in [§7](#7-secrets), for each phase that adds a key |
| Speed | `scripts/bench-index.ts` gains 200 portals with conditions, and an echo of the stress world. Playback must not slow with portals on the map |
| By hand | The web build on Erathis and a copy of Avasar. Each state is checked in light and dark, and without colour |

`worlds/` isn't in this repository, so automated tests use small made-up vaults. Files are `phaseC0.test.ts` onwards, and each phase ends with a report, `PHASEC0.md` onwards.

---

## 10. Decisions

| # | Decision | Chosen | Alternatives | Reason |
|---|---|---|---|---|
| D-C1 | What a portal is | One note with two ends | Two linked notes; a property on places | Two notes drift apart. A portal has a history and guardians, so it earns a page |
| D-C2 | What a plane is | A note, with a space only if it has a map | Every plane a space | 22 empty maps help nobody |
| D-C3 | Opening | `opens`, a key of its own | `occurs`; an events list | `occurs` is ignored on dated notes, and hides them when it doesn't hold |
| D-C4 | What it takes | Free text in `needs` | A list of rules | Keys, words and spells can't be checked against a date. "Open if…" is honest |
| D-C5 | Random portals | A state, `unpredictable` | Dates from a seed | An invented date would look like a fact |
| D-C6 | Bleed | Worked out from the portal | Creating a zone note | A created note goes stale when the portal moves |
| D-C7 | Bleed and openings | Lasts while the portal exists | Follows each opening | Matches the lore, ranges don't flicker, and the range cache stays right |
| D-C8 | Cosmology | A board with a general `rings` layout | A view of its own | Notes, filters, export, secrets and the time cursor come with it |
| D-C9 | Celestial bodies | Lines on cards | Cards | They are headings of one note, so they would be one card |
| D-C10 | Links between planes from portals | Derived | Written on planes | Nobody has to keep them in step, and they follow the cursor |
| D-C11 | Echoes | Read through to the parent | Copying notes | A copy is out of date at the next edit |
| D-C12 | What echoes keep | Land and water | Everything | The lore says "general geography". Towns would be wrong more often than right |
| D-C13 | Generic or Avasar | Generic, with Avasar as the test | Avasar's terms built in | Answers [question 6](FEATURE-SUGGESTIONS.md#8-questions-to-settle) for this feature. Kinds and names live in the vault's own types |

---

## 11. Risks

| Risk | Answer |
|---|---|
| Two bleeds overlap, and one strength is shown for both | The attributes can't say "Tenebris 7, Feralia 2", only "both, up to 7". Locality lists each source with its own strength, but `planar-bleed is feralia and planar-strength >= 5` can be true where Feralia is weak. The same is true of drawn zones today. If it matters, strengths per plane need a new attribute kind |
| Echo reads touch code used by everything | It comes late (C5), at three named places, and a vault without echoes takes the old path. The full test suite runs with an empty echo added |
| Many conditional portals slow playback | State is one test per portal per day. The next opening is looked up only for the selected portal and tooltips |
| The board shows the lore's contradictions | That is useful, but it must be clear they come from the notes. The three known ones are in [§2.3](#23-the-canvas-and-the-notes-disagree) |
| The relation fix changes existing boards | More lines appear where a type defines them. The C0 report lists what changed on Avasar and Erathis |
| `portal` or `plane` already exists in a vault | Starter types are only offered when missing. Without the new fields nothing breaks, and Checks say what is absent |
| Planes tempt the app into cosmology simulation | Nothing here moves or interacts. The sky stays in the almanac |

---

## 12. Questions

### 12.1 Answered

By the author on 2026-12-23. None are open.

| # | Question | Answer |
|---|---|---|
| 1 | Does the Fractured Abyss date from 1315? | It is older. 1315 is when it was discovered, so the portal gets no start date |
| 2 | Which celestial bodies are right? | Those in `Cosmology Overview`: Shadow Plane → Brudash, Vibrant Plane → Junon, The Dark Beyond → Yomi. The two plane notes were corrected on 2026-12-23 |
| 3 | Is `Voidsail` a plane? | No. It is a type of vessel used to traverse planes. Moved to `Cosmology/Vessels` as an `item` on 2026-12-23 |
| 4 | Do the plane notes without a bleed value get one? | Yes, and `bleeds-as` for Shadow and Vibrant. Not Voidsail |
| 5 | How far does Odverg's bleed reach, and how strong is it? | 5 km and **9**. It is almost the strongest type of portal there is, allowing continuous travel without any costs |
| 6 | Do echo planes keep landmarks and biomes? | Yes |
| 7 | May players see when a portal opens next? | Not at first |
| 8 | Should grain move through portals? | Only if the author wants it, so it is a setting that is off |
| 9 | Does time run differently on any plane? | Yes, it should be possible. A future addition, not needed now |
| 10 | Should Tenebris get a map, with Udverg as a note? | Yes |

### 12.2 Resolved by the numbers

| Question | Answer |
|---|---|
| Can planes use spaces as they are? | Yes. A space without a parent loads and is treated as unrelated to the others |
| Can the almanac's conditions describe the lore's portals? | Yes for the moon and sky. "Every ten days" needs one new term. The rest is text |
| Does the zone engine handle bleed? | Yes, exactly for the plane and by sampling for the strength |
| Do gods and planes make a cosmology by themselves? | No. They make 16 separate pairs. Rings by kind give it a shape |
| Does the planet system have to be entered? | No. The headings hold it, and 20 of 20 links resolve |
