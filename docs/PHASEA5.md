# Phase A5 report: influences

Date: 2026-12-22. Scope (from [ALMANAC.md §8](ALMANAC.md#a5-influences)): what the sky does to the world, hidden from players by default.

**Built.**
- **Checked by hand** in the web build on Erathis: influences on a day and on a note, the `influenced` filter, adding, editing, saving and undoing an influence, mistakes in a condition and a filter, and the player preview.
- **Checked with a script:** the influences listed below, on a copy of Avasar's vault in memory.
- **Not checked by hand:** Avasar in the app itself, the separate player window, and the native window.

## What it does

An influence has a name, a condition on the day (`when`), a filter for the notes it reaches (`on`), and its effect in words. They are kept in `_worldbuilder/sky.yaml`.

- **Calendars → The sky → Influences** is the editor. It shows the next date each condition holds, how many notes the filter finds, and any mistake.
- **The Almanac** lists the chosen day's influences, strongest first, with the notes they reach. **Show** can switch them off.
- **A note's panel** lists the influences that reach it: "now", or the date it next happens.
- **`influenced`** in the filter bar finds the notes under an influence on the time cursor's date. With no date set it finds nothing.
- Mistakes in `sky.yaml` show in the banner for time settings.

## Players

- Players get only influences marked **players may see it** (`known: true`). The file is written anew for them, so comments and unknown keys stay behind.
- A known influence is still left out if its condition or filter names a hidden note, an eclipse that only a hidden note places, or a GM-only property. Links to hidden notes in its effect are replaced.
- The same check now covers `occurs` on notes. In A4 it only looked for links, so the name of a secret eclipse could have reached players.
- In the player's view a note says what reaches it and whether it holds now. It gives no future dates, until [question 5](ALMANAC.md#121-open) is decided.

## Choices made while building

- An influence without `on` is about the world at large. It shows on the day, but on no note.
- The filter is tested at the date, so a dated value such as `kind@1200` counts from then.
- An influence's filter can't use `influenced`.
- The editor keeps entries it can't read, and refuses to save over a file it can't read at all.
- When an event with its own eclipse name has only a year, its list of days now separates full moons (lunar) from new moons (solar).

## Added to Avasar

From *Planes, Gods & Lunar Phases*, as `_worldbuilder/sky.yaml`. Added on 2026-12-22, with the author's agreement. None is marked for players. The first eight reach the 17 inner planes and the 16 deities. The last two reach every plane.

```yaml
influences:
  - name: Gibbous Junon
    when: "phase Junon in (waxing-gibbous, waning-gibbous)"
    on: "(type = plane and kind = inner) or type = deity"
    effect: "The barrier to the negative aspects of the gods is thinner."
    strength: 1
  - name: Crescent Junon
    when: "phase Junon in (waxing-crescent, waning-crescent)"
    on: "(type = plane and kind = inner) or type = deity"
    effect: "The barrier to the positive aspects of the gods is thinner."
    strength: 1
  - name: Full Junon
    when: "phase Junon = full"
    on: "(type = plane and kind = inner) or type = deity"
    effect: "The negative aspects of the gods are at their strongest. Orders hold rituals."
    strength: 2
  - name: New Junon
    when: "phase Junon = new"
    on: "(type = plane and kind = inner) or type = deity"
    effect: "The positive aspects of the gods are at their strongest. Orders hold rituals."
    strength: 2
  - name: Partial lunar eclipse
    when: "eclipse = partial-lunar"
    on: "(type = plane and kind = inner) or type = deity"
    effect: "Mildly more powerful than a full moon."
    strength: 3
  - name: Partial solar eclipse
    when: "eclipse = partial-solar"
    on: "(type = plane and kind = inner) or type = deity"
    effect: "Mildly more powerful than a new moon."
    strength: 3
  - name: Total lunar eclipse
    when: "eclipse = total-lunar"
    on: "(type = plane and kind = inner) or type = deity"
    effect: "Junon shines a deep red. More powerful than a partial eclipse."
    strength: 4
  - name: Total solar eclipse
    when: "eclipse = total-solar"
    on: "(type = plane and kind = inner) or type = deity"
    effect: "Junon blocks out the sun. More powerful than a partial eclipse."
    strength: 4
  - name: Sovereign Eclipse
    when: 'eclipse = "Sovereign Eclipse"'
    on: "type = plane or type = deity"
    effect: "The barrier to the [[Plane of Dreams]] is very thin, and the positive aspects of the gods can affect the Material Plane."
    strength: 5
  - name: Shattered Eclipse
    when: 'eclipse = "Shattered Eclipse"'
    on: "type = plane or type = deity"
    effect: "Darkness covers the whole planet, and the negative aspects of the gods can reach the Material Plane."
    strength: 5
```

## Tests

4 new tests in `packages/core/test/phaseA5.test.ts`: the influences of a day and the notes they reach, mistakes, editing without losing anything, and what players get, with a search for every hidden name.

All 453 core tests and all 15 desktop tests pass, with both type checks. The old speed test passed in this run, but its limit is still tight (see [PHASEA2.md](PHASEA2.md#tests)).
