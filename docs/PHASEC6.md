# Phase C6 report: journeys, sources and trade

Date: 2026-12-23. Scope (from [PLANES.md §8](PLANES.md#c6-journeys-sources-and-trade)): what portals mean for travelers, for materials from other planes, and for grain.

**Built,** except step 4 (portals in route finding), which waits for phase 7d. Nothing in Avasar was changed.
- **Checked by hand** in the web build, on a copy of Erathis: a journey on both of its maps, the sections on a journey's and a material's page, grain through a portal in the Trade tab, and the party's route on one map.
- **Not checked by hand:** the warnings in Checks and what players see (tests cover both), the party's route when it leaves a map, the native window, and the player window.

## What it does

- **A journey is cut where it leaves a map.** Each map draws its own stretches, and the travelers' marker is only on the map they are on. Before, stops on another map were skipped and the rest joined.
- **It passes through a portal** if one joins the two stops: the line runs to it, and on from its other end. With several, it takes the one named as a stop, else one that was open on the way, else the least walking. Without one, the line is only cut.
- **The day of passing** is reckoned from the distances. If the portal is closed that day but opens before the next stop, the travelers wait for it.
- **A journey's page** lists the crossings, under "Between maps".
- **The party's route** across sessions is cut in the same way.
- **Checks** warns when a portal was closed, or not there, on every day between the two stops. Unpredictable portals give no warning.
- **"How to get it"** on the page of a resource, material, plant or item with a `plane`: the plane, each portal that leads there, where that is, and its state at the time cursor. The starter `resource` type now has `plane`.
- **Grain through portals** is off. `portals: true` under `trade` in `population.yaml` turns it on for the world, and `trade: true` or `false` on a portal decides for that one. It joins the settlement nearest each end, within `portal-km` (30), in the years the portal opens. One-way portals carry it one way.

## Limits

- "How to get it" looks one portal deep. It doesn't chain portals through a plane between.
- A journey written as a scenario isn't cut. It is played on one map.
- What a portal `needs` is not weighed, for travelers or for grain.

## In the sample world

- *The Glass Road*, a journey from Varn through Caldera Rift to Cinderhold and back.
- *Emberglass*, a resource found on The Emberdeep.

## In Avasar

Read only: *Targath*'s section names the Fractured Abyss, at Odverg, open. The other eight planar metals name a plane that no portal note leads to yet, and say so.

## Tests

10 new tests in `packages/core/test/phaseC6.test.ts`. All 15 desktop tests and both type checks pass.

Of 540 core tests, 539 passed in the last full run. The other is the speed test named in [PHASEC0.md](PHASEC0.md), which depends on how busy the computer is. It passes when its file runs alone.
