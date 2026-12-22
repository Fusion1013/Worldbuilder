# Phase C0 report: fixes before portals

Date: 2026-12-23. Scope (from [PLANES.md §8](PLANES.md#c0-fixes)): links to planes that boards left out, a condition for "every N days", and conditions kept from players.

**Built.**
- **Checked by hand** in the web build, on a temporary copy of Avasar: a board of planes, gods and metals, and the Almanac's search with a right and a wrong `every` condition. The Avasar vault itself was not changed.
- **Not checked by hand:** the player window and the native window. Tests cover what players get.

## What it does

- **A link means what its note's type says**, whatever note is read first. "Attuned to" on a god and "found on" on a metal are both relations, though both are called `plane`. If a note's type doesn't define the property, the link is a plain mention.
- **`every 10 days`** works in every condition: `occurs`, influences and the Almanac's search. `every 10 days from 1378-01-01` counts from that day, before it as well as after. Without a date it counts from the calendar's first day.
- **Players never get a condition that names something hidden**, now in every dated version too (`occurs@1330`). This also covers `opens`, which portals will use. A portal's `opens` is replaced by `unpredictable`, because a portal without one counts as always open.

## What changed in the example vaults

| Vault | Relations | Change |
|---|---|---|
| Avasar | 454 links | 25 became relations: 16 gods "attuned to" a plane, 9 metals "found on" one. 1 became a plain mention |
| Erathis | 631 links | None |

The one that went the other way is a `meta-links` on a note whose type doesn't define that property. It was shown as "part of" only because another type says so. It still shows on boards with mentions on.

A board of Avasar's planes and gods without any `attuned_god` had no lines before. It has 16 now.

## Limits

- Boards list relations by property, so "attuned to (plane)" in the board's list covers the metals' "found on" as well. The lines have their own words. A type can set `kind:` to tell them apart.
- `every` counts whole days. "Every month" is `day = 1`.
- `opens` does nothing yet. Only its redaction is in place.

## Tests

7 new tests in `packages/core/test/phaseC0.test.ts`. The relation test tries every order of three notes. All 15 desktop tests and both type checks pass.

Of 471 core tests, 470 pass when the whole suite runs. The other is the speed test named in [PHASEA0.md](PHASEA0.md), "a 1,000-year run takes under 50 ms" (`phase10d.test.ts`). It failed the same way before this phase, and passes when run on its own.
