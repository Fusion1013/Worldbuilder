# Phase C4 report: planar bleed

Date: 2026-12-23. Scope (from [PLANES.md §8](PLANES.md#c4-planar-bleed)): a portal with a `bleed-radius` works as a zone, on both sides, without one being drawn.

**Built.** The changes for Avasar were agreed and [added](#added-to-avasar).
- **Checked by hand** in the web build, on a copy of Erathis: the area on both maps, none before a portal's date, Locality with its source and the outline on hover, a plant's range, and the switch in Layers.
- **Not checked by hand:** the native window, the player preview and window (tests cover what players get), and the area on an exported map.

## What it does

- **`bleed-radius`** on a portal makes a circle round it, or its drawn shape grown by that much. Inside, `planar-bleed` is the plane it leads to and `planar-strength` is its `bleed-strength`. Everything that reads zones follows: Locality, `found-in`, ranges and filters.
- **Which value a plane has** is worked out from its name, an alias, its first word, or what it is the "Plane of". `bleeds-as` on the plane's note says otherwise.
- **The far side** bleeds too, with the near side's plane, when the plane has a map and the portal isn't one way. The radius is converted to that map's units.
- **It lasts as long as the portal exists**, open or closed. `bleed-strength@1330: 0` ends it in 1330, and before that the plain `bleed-strength` holds.
- **On the map** it is a faint area with a dotted edge. "Portals: where other planes bleed through" in Layers hides it. Exported maps draw it too.
- **A portal's page and Locality** say what comes through, how strong, and how far.

## What Checks says

- A plane with no value, or `bleeds-as` with one the vocabulary doesn't have.
- A radius below 0, a strength outside the attribute's range, or a strength without a radius.
- A portal that stays on one plane, or a world without the `planar-bleed` attribute.

## What players get

- Bleed is worked out from their copy, so a secret portal has none, and neither has a known portal to a hidden plane.
- A value that only a hidden plane stands for is taken out of their vocabulary, unless something they know uses it. The comments in that file then go too.
- If the attributes are secret, the portal's own numbers and `bleeds-as` are as well.

## The range cache

Ranges are kept between dated changes only, so bleed never changes on any other day. Its numbers don't slide from one date to the next, and openings don't touch it. A test compares each day around six changes with a freshly loaded world, in mixed order.

## Differences from the design

- "Plane of Dreams" finds the value `dreams`, which the design didn't have. Avasar needs no `bleeds-as` because of it.
- A dated strength or radius before its first date uses the plain one. Other properties are unknown then.

## Also fixed

Menus in the bar above the map, such as Layers, were cut off by the bar and couldn't be seen. They now open over the map, inside their panel.

## Erathis

*Caldera Rift* bleeds 60 km around with strength 6, and *Cinderbell* is a new plant that grows there. The vocabulary has a value for each plane.

## Added to Avasar

The Fractured Abyss already has `bleed-radius: 5` and `bleed-strength: 9`, so Odverg gets Tenebris at strength 9 over 78.5 km² without any change. These fill in the rest. Checked by loading the vault, not in the app: all 21 planes have a value, and Checks (0) and hints (17) are as before C4.

1. `_worldbuilder/environment.yaml`, 11 more values for `planar-bleed`:

```yaml
    values: [feralia, vylmat, tenebris, luminaria, kaos, eatrev, gnosis, shadow, vibrant, kalament, material, aurora-ortus, chaos, orthosia, madness, stratosia, sutya, terozin, dark-beyond, vertae, dreams]
```

2. `_worldbuilder/types/portal.yaml`, under `needs`:

```yaml
  bleed-radius: { type: number, temporal: step }
  bleed-strength: { type: number, temporal: step }
```

3. `_worldbuilder/types/plane.yaml`, under `touches`:

```yaml
  bleeds-as: { type: text }
```

No plane note changes.

## Tests

11 new tests in `packages/core/test/phaseC4.test.ts`. All 15 desktop tests and both type checks pass.

Of 517 core tests, 516 passed in the last full run. The other is the speed test named in [PHASEC0.md](PHASEC0.md), which depends on how busy the computer is. It passes when its file runs alone.
