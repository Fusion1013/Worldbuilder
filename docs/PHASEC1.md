# Phase C1 report: portals

Date: 2026-12-23. Scope (from [PLANES.md §8](PLANES.md#c1-portals)): portal and plane types, when a portal is open, and showing it on the map, on pages, in Locality, in the Almanac and in Checks.

**Built.** The Fractured Abyss note was agreed and added to Avasar, with the `portal` type.
- **Checked by hand** in the web build, on a temporary copy of Erathis with extra portals in each state: the map, tooltips, a portal's and a plane's page, Previous and Next, Timeless, the layer option for open ones, Inspect, the Almanac, Checks, creating a portal, "Go through", and the player preview.
- **Not checked by hand:** the native window, the separate player window, and the layer option for lines (the line of a selected portal was checked).

## What it does

- **`type: portal`** has a place, a `leads-to`, and `opens`: always (also when left out), never, unpredictable, or any condition the Almanac knows.
- **On the map** a ring shows the state: full for open, broken for "open if", dotted for unpredictable, hollow for closed, and orange when the condition can't be read. The tooltip says where it leads and what happens next, like "Closed. Opens 25 Rainmoon 1040 AE, for 1 day".
- **Layers** has two options when a map has portals: only open ones, and lines to the other end. The selected portal always shows its line, if both ends are on the map.
- **On its page**: the state, where it leads, "Go through", and Previous and Next, which move the date to an opening. `opens` has a list of ready choices. A plane's page lists the portals that lead there.
- **New note** with type `portal` asks where it leads and when it opens.
- **Elsewhere:** Inspect gives the state of nearby portals. The Almanac marks days on which a condition opens one, and "When is the next…?" offers them. The filter `open` finds them. `open [[Moon Gate]]` works in any condition.
- **Checks** lists conditions that are wrong or never hold.

## What players get

They see the state on the day in view, and no dates or conditions on the portal's line. A secret portal is gone. A portal to a secret plane "leads somewhere unknown" and loses its `exit`. A condition that names something hidden becomes `unpredictable`.

The player's copy of the note still holds `opens` when nothing in it is hidden. The page doesn't show it, but the state on other days can be found by moving the date.

## Differences from the design

- With dated `opens@…` lines, the plain `opens` is the present value and doesn't cover the time before them ([§4.2](PLANES.md#42-when-it-is-open)). Every other dated property works this way.
- The type leaves out `exit` and the bleed fields until C3 and C4 use them. The check for several destinations with one `exit` waits for C3 too.
- "Go through" shows the other end on its map if it has a place there. Otherwise it opens the page.
- The line is drawn by the map itself, not a separate layer. C3 can move it when it adds far ends on other maps.

## Erathis

*The Emberdeep* is a plane. *Caldera Rift*, by Mount Ember, is always open. *The Moon Gate*, near Thessa, opens at Selune's full moon and was sealed during the Salt War. `scripts/make-sample-vault.mjs` writes all three.

## Added to Avasar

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

It is in the Saxum Sovereignty's `Landmarks` folder. The starter `portal` type was added with it. The two bleed lines do nothing until C4.

## Tests

11 new tests in `packages/core/test/phaseC1.test.ts`. One goes through 90 days of the Moon Gate and every day of its seal. All 15 desktop tests and both type checks pass.

Of 482 core tests, 481 pass when the whole suite runs. The other is the speed test named in [PHASEC0.md](PHASEC0.md), which failed the same way before.
