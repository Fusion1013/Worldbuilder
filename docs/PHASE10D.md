# Phase 10d report: time, events and migration

Date: 2026-12-21. Scope (from [POPULATION.md §15](POPULATION.md#15-phasing)): exponential, logistic and component models; fitting between dated values with hints; event effects from history notes and `affects`; flat and urban-graveyard migration; the Timeline tab and chart; Apply with preview.

*Done when:* Greyford's curve passes through its four dated values, the 1036–1039 fall is linked to the battle that explains it, and a plague note over Aldor shows its dip and recovery in every Aldor settlement.

**All pass.**
- **Core tests:** all three are checked in one core test on the sample world.
- **Web build:** all three were checked at 1600×1000.
- **Not run:** the native window.
- **The cause of the fall:** the burning, not the battle, best explains Greyford's fall. The **Burning of Greyford** (a sack, 1038-11-20, `at: [[Greyford]]`) ranks first among the candidates and the **Battle of Greyford** (5 km away) second. Either can be linked.
- **Sample world:** it gains a `plague` type and **The Grey Pox** (1041-03 to 1042-10, `affects: "within [[Aldor]]"`, `pop-mortality: 0.15`).

## What was built

### Settings (`population.yaml`)

`growth:` sets:

| Key | Meaning |
|---|---|
| `model` | `exponential`, `logistic` (the default) or `components`. |
| `fit` | `rate` or `migration`. |
| `rate` | Natural increase with room to grow (0.5 %/yr). |
| `birth` | The birth rate that splits natural increase into births and deaths for the components view. |
| `urban-graveyard` and `urban-above` | Above 10,000 people, deaths outrun births by 0.5 %/yr, and migrants from the countryside make up the difference. |
| `capacity-km` | The radius of land that K is the capacity of. |
| `horizon-years` | How far past the last date the curve runs. |
| `plausible-rate` | The rate above which a long span gets an "incomers" hint. |
| `event-radius-km` | How near an event must be to affect a settlement without naming it. |

`event-effects:` maps an event kind to its effects:

| Effect | Meaning |
|---|---|
| `instant` | The share lost at once. |
| `mortality` | Extra deaths a year, for some years. |
| `birth` | A rebound after the event. |
| `yield` | A harvest multiplier, which lowers K. |
| `imports` | Imports, which a siege cuts to 0. |
| `words` | Title words that mark the kind. |

Each timed effect is `[amount, years]`, or `[amount, duration]` for the event's own length. There are ten kinds: plague, famine, siege, sack, battle, war, fire, flood, storm and harvest.

### Core (`population/simulate.ts`)

- **`eventsFor`:** history notes reach a settlement in three ways, and each says how it got there:
  - by an `at` link to it;
  - by lying within `event-radius-km` of it;
  - by an `affects` where-query that matches the settlement's locality on the event's day.

  The kind comes from `pop-kind`, then a title word, then the note's type or one of its ancestors. A note can override any effect with `pop-instant`, `pop-mortality`, `pop-mortality-years` and the rest.
- **`simulate`:** steps of about a year, cut at every event boundary, with one exponential sub-step per step, so a big rate never overshoots.
  - **K** is `capacityOf` a circle of `capacity-km` at that year's coefficients, times event yields. It is cached by year and by its inputs. A note's own `capacity` overrides it.
  - **Each span between dated values is fitted by bisection**, on the rate or on migration, so the curve meets every value exactly. A span that ends above K grows without the ceiling and gets a hint saying so.
  - **`population-cause@<date>: "[[Event]]"`** links a span's fall to an event. The span then keeps the usual rate, and the event's loss is solved, so the drop lands on the event's day.
  - **After the last value**, the curve runs at the usual rate. If the last value is above K, that value becomes the ceiling, as with Varn's 84,000 on land that feeds about 39,000.
  - **`migration`** can be people a year (`40`) or a share (`+0.2%`). `growth-model`, `growth-fit` and `growth-rate` on a note override the profile.
- **Hints:**
  - the rate of each span;
  - "high for a pre-industrial town over N years", with the incomers a year it needs;
  - a fall with candidate events, or with none;
  - above K;
  - a cause that is not in its span, or that cannot explain the fall.
- **`applyPlan`:** the keys Apply would write, either every N years or the fewest yearly keys that keep straight lines within a tolerance. Your own values are kept unless *replace my own values* is ticked, and each kept value is listed with the reason.

Greyford takes about 30 ms cold and about 6 ms warm. A 1,000-year run takes under 50 ms (tested).

### The Timeline tab (`calc/PopulationTimeline.tsx`)

- **Model and fit switches,** with *Save to {note}* to write `growth-model` and `growth-fit`.
- **An SVG chart:**
  - the population, K dashed, your dated values as dots;
  - event markers coloured by kind, which open the event when clicked;
  - a label on each span with its rate, migrants a year, or "Burning of Greyford: −29 %";
  - the time cursor, with a click on the chart setting the map's cursor.
- ***Births, deaths, migration*** shows the components, with instant losses as bars.
- **A card for each span** with its hints and *Link the fall to: X* buttons. A button writes `population-cause@date`; *Unlink* deletes it. Both are undoable.
- **An event list**, with each event's route and effects in words.
- ***Apply to the note…*** previews every key as new, kept or replacing, and *Apply N values* writes them in one undo step.

## Checked in the web build

- **Greyford's spans:**
  - 0640→0800: 2 %/yr, "needs about 28 incomers a year".
  - 0800→1036: 0.93 %/yr.
  - 1036→1039: falls 29 %, with the burning and the battle offered as links.
- **Linking the burning:** the hint became "took about 6,897 people (29 %), with growth at the usual 0.5 %/yr around it". The curve now drops on 1038-11-20, then dips again in the Grey Pox and recovers.
- **Apply:** the preview showed 16 rows: 12 new and 4 kept. Apply wrote the 12 keys, and two Undos left `Greyford.md` byte for byte as it was (`git diff` was empty).
- **Varn:** the 0700→0900 and 0900→1030 spans are marked "(above K)", and the curve is held at 84,000 after 1030.
- **Other checks:** the components view draws, and there were no console errors.

## Tests

`test/phase10d.test.ts` has 10 tests:
- the settings parse, with their errors;
- the order in which an event's kind is found;
- the three ways an event reaches a settlement, and an event outside the radius that doesn't;
- a fast-check property: the curve meets every dated value under every model and fit;
- candidates without a link, and the drop placed at the event with one;
- a plague's dip and recovery;
- the urban graveyard, and flat migration;
- Apply by interval and by tolerance, without overwriting your own values;
- a 1,000-year run in under 50 ms;
- the done-when on the sample world.

There are 201 core tests, and `tsc` is clean for both packages.

## Left for later

- **Migration between settlements** is not built yet. It is in 10e (Q5: within a region first). Migration here is the note's own, or fitted.
- **A dated value inside a year with an instant loss** can't draw the cliff, because keys are yearly. Apply puts a key on each side of it instead.
