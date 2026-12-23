# Phase C5 report: echo planes

Date: 2026-12-23. Scope (from [PLANES.md §8](PLANES.md#c5-echo-planes)): a map that shows another map's land without a copy of it, and stores only what differs.

**Built.** Two maps for Avasar were agreed and [added](#added-to-avasar).
- **Checked by hand** in the web build, on a copy of Erathis: the echo's map, "Change it here", Locality, painting being refused, the form on a plane's page, and the player preview.
- **Not checked by hand:** "Take it away here" and creating a map from the form (tests cover what both write), an exported echo map, the minimap, the native window, and the player window.

## What it does

- **`echo-of: world`** on a space in `config.yaml` makes it show that map's land and water, with the same units, size and coordinates. Towns, borders and portals stay out. `echo-keeps` lists other types.
- **Nothing is copied.** A coast moved in the world moves in the echo. Locality, `found-in` and ranges follow.
- **What differs** is a note with the echo's `space`:
  - an ordinary note adds something;
  - `replaces: "[[The Grey]]"` stands in for it, and without coordinates or a shape takes it away;
  - dates work, on the note or as `replaces@1200`.
- **On the map** what shows through is fainter, says where it is from, and can't be dragged or painted. The picture is the parent's, tinted, until the echo has art of its own.
- **On a note's page**, while the echo is in view: "Change it here" and "Take it away here" make the replacing note.
- **On a plane's page**, "Create a map" can show the land of another map. It suggests the one the plane `echoes`.

## What Checks and the settings banner say

- An echo of itself, of another echo, or inside another map. It then shows nothing.
- An `echo-of` that points at nothing, and `echo-keeps` with an unknown type or portals.
- Units or bounds of its own, which are ignored.
- A `replaces` that isn't on an echo, or names something the echo doesn't show.

## What players get

An echo is worked out from their copy. A secret change isn't told: they see the parent's land. If the parent's map is hidden, the echo loses its link to it and has no land. "Change it here" on a secret plane makes a secret note, since its name says the plane's.

## Speed

On 10,000 notes, with all 6,667 places showing through, opening the echo takes 1.2 to 1.3 times as long as the world (0.9 ms against 0.8). The limit was 1.5. `scripts/bench-index.ts` measures it.

## Good to know

- A place in the echo that `replaces` another isn't found under the old name. `within 5 of [[The Grey]]` gives nothing in the echo, also when something stands in for the river.
- Without a time cursor, a dated replacement counts as in force.
- Painting on the echo's art panel makes the echo its own copy of the art, which no longer follows the parent's.
- Changing the original note's properties changes both maps. Its page says so.

## Differences from the design

- The two maps lie exactly over each other, so panes side by side can move together.
- The second button, the choice on a plane's page, and `replaces` with a date weren't in the design.

## Erathis

*The Pale Mirror* has a map that echoes Erathis. *The Grey* doesn't run there, and *The Still Tower* stands only there.

## Added to Avasar

*Shadow Plane* and *Vibrant Plane* now say `echoes: "[[Material Plane]]"`, so each has an echo of the world map. Checked by loading the vault, not in the app: no errors, and Checks (0) and hints (17) are as before.

1. `_worldbuilder/config.yaml`, two more spaces:

```yaml
  shadow-plane:
    plane: "[[Shadow Plane]]"
    echo-of: world
  vibrant-plane:
    plane: "[[Vibrant Plane]]"
    echo-of: world
```

2. Two map notes, `Maps/Shadow Plane - Map.md` and `Maps/Vibrant Plane - Map.md`.

Both show the painted map of Elisus and Separi, tinted, with one feature: the island Tanuera. The other 28 things on the world map are cities, a town, nations, a route and a portal, which an echo leaves out. More shows through as you draw land, rivers and biomes on the world map.

## Tests

13 new tests in `packages/core/test/phaseC5.test.ts`. All 15 desktop tests and both type checks pass.

Of 530 core tests, 529 passed in the last full run. The other is the speed test named in [PHASEC0.md](PHASEC0.md), which depends on how busy the computer is. It passes when its file runs alone.
