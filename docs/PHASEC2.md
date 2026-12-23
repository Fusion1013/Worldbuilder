# Phase C2 report: the cosmology board

Date: 2026-12-23. Scope (from [PLANES.md §8](PLANES.md#c2-the-cosmology-board)): a rings layout, card lines from other notes, relation kinds between planes, lines for portals, and a Cosmology preset.

**Built.** The board and type changes for Avasar were agreed and [added](#added-to-avasar).
- **Checked by hand** in the web build, on a temporary copy of Avasar with the proposed changes: the preset, 21 planes with no overlaps, the portal line and its list, saving as a board, and the players' export. For the check only, the Fractured Abyss opened at Junon's full moon, one plane echoed another, and the Plane of Dreams encompassed three.
- **Not checked by hand:** the native window, the player preview and window, dragging cards on a rings board, and gods on the board (a test covers them).

## What it does

- **The rings layout** puts cards in rings by any property. The best connected card of the first ring is the middle. The panel has four settings: which property, the order from the middle, the order round each ring, and which links put a card beside another.
- **The order round a ring** can follow the headings of a note. Avasar's planes follow the planets in *Cosmology Overview*, so Epistos's four moons come right after Gnosis.
- **Card lines from other notes:** `<-material.plane` lists the materials whose `plane` is this one. "On the cards" in the panel sets these on any board.
- **Portals** draw one line for each pair of planes, styled by the best state among them on the day in view: full for open, broken for "open if", dotted for unpredictable, and faint for closed. Clicking it lists the portals.
- **`encompasses`** is a soft band round the planes it names, with a gap for cards inside the band that it doesn't name.
- **Cosmology**, a link at the top of the board panel, fills in all of this from what the world's own plane notes say. *Save as board* keeps it.

## What players get

The board is worked out from their copy, so a secret portal, plane or metal leaves no line, card or name. "Seen by everyone" on the GM's board leaves them out too.

## Differences from the design

- A space's `plane` in `config.yaml` was planned for C3. A portal's line needs its near end, so reading it is built now. Without it, or a `plane` on the portal, no line is drawn.
- `ring-beside` is a new setting. The design had `inside` built in, but the layout isn't supposed to know about planes.
- `portals` and `attuned` are built-in kinds, so a world needs no `relations.yaml` for them.

## Also fixed

A board could keep the old zoom when its scope changed while the first layout was still running. It now fits the new picture.

## Erathis

New: *The Waking World*, *The Pale Mirror*, *The Stillwater*, *The Long Sleep*, and the board *Cosmology*. *The Moon Gate* now leads to The Stillwater, so its line opens and closes with the full moon.

## Added to Avasar

Checked by loading the vault: the board shows 21 planes with no overlaps and the Fractured Abyss as an open line, the 16 pairs of god and plane are one relation each, and Checks and hints are as before.

1. `_worldbuilder/config.yaml`, under `world`. Without it the Fractured Abyss draws no line:

```yaml
    plane: "[[Material Plane]]"
```

2. `_worldbuilder/types/plane.yaml`, the fields:

```yaml
  kind: { type: enum, values: [ material, inner, transitive, outer, bubble, minor ] }
  attuned_god: { type: link, target: [ deity ], kind: attuned }
  celestial_body: { type: link, relation: "reflected in" }
  echoes: { type: link, target: [ plane ], kind: echoes }
  encompasses: { type: links, target: [ plane ], kind: encompasses }
  inside: { type: link, target: [ plane ], kind: inside }
  touches: { type: links, target: [ plane ], kind: touches }
```

3. `_worldbuilder/types/deity.yaml`, so that a god and a plane that name each other share one line:

```yaml
  plane: { type: links, target: [ plane ], kind: attuned }
```

4. `Boards/Cosmology.md`:

```yaml
type: board
scope: type = plane
isolated: true
placeholders: false
card: card
layout: rings
ring-by: kind
ring-order: [ material, inner, transitive, outer, bubble, minor ]
ring-sort: celestial_body
ring-beside: [ inside, plane ]
card-fields: [ attuned_god, celestial_body, "<-material.plane" ]
```

No plane note changed. Which planes echo or encompass others is for you to fill in.

## Tests

13 new tests in `packages/core/test/phaseC2.test.ts`. All 15 desktop tests and both type checks pass.

Of 495 core tests, 494 pass when the whole suite runs. The other is the speed test named in [PHASEC0.md](PHASEC0.md). It passes when its file runs alone.
