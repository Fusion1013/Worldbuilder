# Phase R4 report: relations on the map

Date: 2026-12-22. Scope (from [RELATIONS.md §14](RELATIONS.md#14-roadmap)):
- anchor rules and the Unplaced tray;
- aggregation and stacks;
- arcs and bundling;
- territories tinted by relation (choropleth);
- a Relations layer on maps;
- editing on the map.

*Done when:* relations are visible on the world map at any date.

**Met.** Two parts of the design were not built (roll-up and routing around labels): see [Left for later](#left-for-later).
- **Core test:** the done-when is checked on the sample world (`sample world: relations on the world map at any date`).
- **Web build:** checked at 1500×950. The production build also succeeds.
- **Not run:** the native window.

## How to use it
- **On a map:** tick **Relations** in the map's toolbar. Its menu picks all relations or the selected note's, a scope query, kinds, labels, tint and bundling.
- **From a board:** press **Map**. The board's scope, kinds and date carry over, and places that aren't on the board are dimmed. `Boards/Powers of Erathis.md` is an example.
- **Add a relation:** press **+ Relation**, then drag from one place to another.

## What was built

### Anchors (`core/src/relations/anchor.ts`)
A type's `anchor:` says where its notes go on a map. Steps are tried in order, at the time cursor:

| Step | Meaning |
| --- | --- |
| `coords` | its own place (or the place its `at` names) |
| `shape` | the middle of its own area |
| `home` | a link property: that note's anchor, followed the same way |
| `house.seat` | a property of the note another property links to |
| `<-ruler` | the places whose `ruler` is this note, biggest settlement first |

- Characters use `coords, at, home, <-ruler, faction`. Factions use `coords, seat, leader, <-ruler`.
- Types that extend another inherit its rule. Types without one use a general default.
- A place that doesn't exist at the date is skipped.

### Stacks and lines (`core/src/relations/mapboard.ts`)
- **Stacks:** notes at one place share a badge with their count. ⟲ counts relations between them, and "+N off-map" counts relations to notes that aren't on this map.
- **Lines:** one per kind between two places, wider when it holds more relations, with arrowheads for directed kinds. Lines between the same two places fan out.
- **City maps:** someone who lives inside Varn stands at Varn on the world map. Zoom in until the city map's footprint shows, and the stack splits to the places inside it.
- **Bundling:** from 12 lines up, lines that run the same way are drawn as trunks. It runs in the worker. 2,000 lines took about 460 ms on this machine (target: 500 ms).
- **Tint:** select a person, faction or place, and each territory is coloured by how its rulers stand to it: its own, allied, friendly, no relation, rival, at war, or no ruler. War outweighs an alliance.

### Adding from the map (`core/src/relations/relate.ts`)
- The dialog offers the place, and the factions and people there, for each end. It lists only kinds that fit the two notes.
- It says what it will write before you press Add:
  - a property, when the note's type has one for that kind;
  - a note in `Relations/`, when there is a start date or reasons, or when the property is already dated or full.
- It refuses a relation that is already there.
- **Unplaced tray:** drag a note onto a place to set its `home` or `seat`, or onto empty map to give it its own marker.
- Each of these is one undo step. All of it is off in player preview.

### Drawing (`apps/desktop/src/relations/`)
`MapRelations.tsx` draws over any map. `RelationsLayer.tsx` is the Map panel's layer, and `BoardMap.tsx` is the board's Map mode. When the date changes, relations that start or end pulse once. While the layer is on, the older Links layer leaves out property links, so they aren't drawn twice.

## Changes to the sample world and starter types
- City `allies` now has `kind: ally`. Before, allied cities counted as plain links.
- Factions gain `seat`. House Aldor's is Varn and the Silver Concord's is Thessa. **I chose these** from where their leaders live.
- `board` gains `map`, `tint` and `bundle`.
- **Fix to R3:** House Dorofei's first head never applied, because a plain value is ignored once there are dated ones. Rodion is now `leader@1269`, his birth year. That date is a placeholder: the canvas doesn't say when he took over.

## Also fixed
Reloading with the Map tab behind another tab gave the whole page a scrollbar. This was there before R4.

## Checked in the web build
- **Dates:** 1030 shows 7 lines, with the Aldor–Concord rivalry. 1040 shows 4, with the war instead. Lines pulsed at the change.
- **Tint from House Aldor in 1040:** Aldor its own, Thessan Isles at war, The Marches no ruler.
- **Adding:** Brannock allied with Thessa by dragging, then undone.
- **Tray:** House Dorofei dropped on Thessa took Unplaced from 38 to 7, since its members follow it. Then undone. The drop was scripted, not a real mouse drag.
- **Player preview:** Old Hesk and the Smuggling Ring (GM-only) disappear, and so does + Relation.
- **Board:** Map to Auto and back; zooming in on Varn split its stack in three.
- **Console:** the only errors came from hot reloads while I was editing.

## Tests
`packages/core/test/phaseR4.test.ts`, 18 tests: anchors (rules, loops, dates), stacks and links, focus, arcs and bundling, adding relations (every kind offered between six pairs of notes is added and read back), tray drops, and the sample world.

- **All tests:** 271 core and 15 desktop pass.
- **Type checks:** both packages pass.

## Left for later
- **Roll-up** from people to houses to nations ([RELATIONS.md §10.4](RELATIONS.md#104-roll-up-from-people-to-houses-to-nations)): the map shows what the scope selects.
- **Lines don't route around place labels.** They run under them.
- **Trade relations don't follow route shapes** (optional in the design).
- **Preia has no places yet,** so its houses and people are all in the Unplaced tray. Giving each house a seat would place most of them.
- **Matrix and Timeline modes** are still disabled (R7).
