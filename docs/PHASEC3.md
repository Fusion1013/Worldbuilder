# Phase C3 report: planes with maps

Date: 2026-12-23. Scope (from [PLANES.md §8](PLANES.md#c3-planes-with-maps)): spaces that belong to a plane, the far end of a portal on a plane's map, "Go through", and making a map for a plane.

**Built.** The Tenebris map for Avasar was agreed and [added](#added-to-avasar).
- **Checked by hand** in the web build, on a copy of Erathis: through the Caldera Rift and back on the same date, dragging the far end, making a map for a plane, placing an exit on it, undoing both, a portal to a plane without a map, a portal that leads to a place, and the player preview with a secret portal.
- **Not checked by hand:** the native window, the player window, "or one you have…" on a plane's page, split map panes, and the map export dialog (its drawing was run by itself).

## What it does

- **A map belongs to a plane** when its space has `plane: "[[…]]"` in `config.yaml`. The spaces inside it are on that plane too. Once two planes have maps, the map pickers put the plane's name in front.
- **`exit`** on a portal is where it comes out on that map. The far end is drawn there with the portal's name and state, and can be dragged. A portal that leads to a place comes out at that place, and shows as a ring round it.
- **Go through** shows the far end on its map, and becomes **Go back** there. The date doesn't change. With a map but no exit it opens the map, and without a map it opens the plane's page.
- **Place its exit** puts the exit in the middle of the plane's map, to drag from there.
- **A plane's page lists its maps** and can make one: name, width, height and units. It writes the space and the map note in one step, so one undo takes both back. A map that is on no plane yet can be put on this one.
- **`on-plane = [[Tenebris]]`** works in every filter.
- **Exported maps** show the far ends.

## What Checks says

- An exit on a portal with several destinations, on one that leads to a place, for a plane without a map or with several, or outside the map.
- A space's `plane` that names no note, or a note that isn't a plane.
- A space with both a `parent` and a `plane`. The `plane` is ignored.

## What players get

- The space of a hidden plane is left out of their copy, with everything inside it. If they have a place on that map, the space stays, without the plane's name.
- An exit goes with its portal, and with a hidden destination.
- Comments in `config.yaml` no longer reach players. Before, they were copied as they were.

## Differences from the design

- With several maps for one plane, the exit is on the first one in `config.yaml`, and Checks says so.
- `plane` on a note counts as where it is only for places and portals. On a metal or a god it keeps its own meaning.
- The size of a plane's map is on the map note, as `bounds`. The design's example had it on the space.
- In the player window, "Go through" opens the page of the destination, not its map.

## Also fixed

Undoing the making of a map left the view on a space that no longer existed. It now goes back to the world's map.

## Erathis

New: *The Emberdeep - Map* and *Cinderhold*. *Caldera Rift* has an `exit`.

## Added to Avasar

Checked by loading the vault, not in the app: the Fractured Abyss comes out on the new map, and Checks (0) and hints (17) are as before.

1. `_worldbuilder/config.yaml`, under `spaces`:

```yaml
  tenebris:
    units: km
    plane: "[[Tenebris]]"
```

2. `Maps/Tenebris - Map.md`, a blank map of 40 × 30 km. The notes describe only the area round the rift, and at 400 km across, the rift and Udverg would be one dot. It can be made larger later.

```yaml
type: map
space: tenebris
map-kind: region
bounds: [[0, 0], [40, 30]]
```

3. `Cosmology/Inner Planes/Udverg.md`. The text stays in Odverg's note, as with the Fractured Abyss. The position is a guess: beside the rift, far enough to see both.

```yaml
type: town
space: tenebris
coords: [21, 14]
description: "A small mining outpost beneath the rift, on the Tenebris side. It is considered part of Odverg."
```

4. `Fractured Abyss.md`: `exit: [20, 15]`

5. `_worldbuilder/types/portal.yaml`, under `leads-to`:

```yaml
  exit: { type: coords, temporal: step }
```

## Tests

11 new tests in `packages/core/test/phaseC3.test.ts`. All 15 desktop tests and both type checks pass.

Of 506 core tests, 505 pass when the whole suite runs. The other is the speed test named in [PHASEC0.md](PHASEC0.md). It passes when its file runs alone.
