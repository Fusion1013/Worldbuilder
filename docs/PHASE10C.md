# Phase 10c report: services

Date: 2026-12-21. Scope (from [POPULATION.md §15](POPULATION.md#15-phasing)): the service table and its editor; thresholds, scaling, `requires` queries, served populations; deterministic rounding; served-from links; who-lives-here; Create notes; Copy as Markdown.

*Done when:* Greyford lists its services with stable counts, a magic shop appears only where `magic >= 3`, and a village without a smith names Greyford as where it goes.

**All pass.**
- **Core tests:** all three are core tests on the sample world.
- **Web build:** all three were checked at 1600×1000.
- **Not run:** the native window.
- **Sample world:** it gains **Millbrook**, a village of 240 people 23 km up the Grey from Greyford. No existing village was near a town and had a population.

## What was built

### The service table (`population.yaml`)

`services:` has 45 rows in ten categories: trade, food, hospitality, religion, health, learning, government, maritime and magic. Each row is a one-line flow map:

| Field | Meaning |
|---|---|
| `sv` | People per business. |
| `per` | People per one, for `unit: people` (guards, clergy, sailors) or `unit: households` (noble houses). |
| `category` | Groups the table and lets a modifier change a whole category. |
| `served` | `local`: the settlement. `catchment`: also its farm families and the villages that come here. |
| `min` | None below this many served people. |
| `scale` | count = (served / per) ^ scale. |
| `requires` | A where-query against the settlement's locality: `coast`, `river or coast or lake`, `magic >= 3`. |
| `modifiers` | Profile modifiers that always apply to this service. |
| `range-km` | How far people go for it. The default is `services-range-km: 30`. |
| `type` | The note type Create notes suggests (`tavern`, `temple`, `market`). |

- **Sources:** the support values follow the Ross-style rules of thumb, with the gaps the critics noted filled in: potters, millers, fishers, sailors and ropemakers.
- **Modifiers:** they gain a `services:` map keyed by service or category, for example `pious: { services: { religion: ×1.5 } }`. The starter has `pious`, `high-magic`, `mage-ban` (`magic: "=0"`) and `seafaring`.
- **Culture (open question 7):** a settlement's `culture` property links to notes whose own `modifiers` apply to it. The source shows as "culture: Name" in every explanation.
- **`served: region`:** it is refused with a message for now. It needs the settlement systems of §9.

### Core (`packages/core/src/population/services.ts`)

| Function | Does |
|---|---|
| `countServices` | Counts one settlement. It applies the threshold, then `requires`, then the scale, then modifiers in the usual order (add, mul, max, min, set). Each row carries an `Explained` with the served people, the support value and the modifier steps. |
| `serviceChance` | FNV-1a of the note's path and the service id gives a stable number in [0, 1). The fraction of the count is the chance of one more. The same settlement always gets the same answer, and more people never gives fewer. |
| `serviceNetwork` | Counts every placed settlement in a space. Each place without a service is sent to the nearest settlement that has one within range. Catchment services at that hub are counted again with the visitors. The result is cached per vault version, space and time. |
| `servicesFor` | One settlement, from the network. With what-if overrides it is counted on its own, but it keeps the network's visitors and served-from links. |
| `whoLivesHere` | Breaks down the population: farm families (in farming mode), the households of the businesses (count × family size), the people and household rows, and everyone else. It adds up to the population, with a hint if the table claims more people than live there. |
| `servicesMarkdown` | Copy as Markdown: grouped rows, with "from [[Greyford]]" for missing ones. Rows changed by a secret modifier are left out. |
| `editServiceTable` | The editor's save. It changes one-line rows in place, so every other line keeps its comments, alignment and CRLF. A table in block style goes through the YAML document instead. It handles renames in place, deletes and additions. |

### Desktop

- **Calculator tabs:** the results side has **Land**, **Services** and **Service table**.
  - **Services:**
    - **Header:** the total businesses, plus the farm folk that catchment services also count.
    - **Category chips:** each one hides or shows its category.
    - **Show the ones it hasn't:** lists missing services, each with "from Greyford · 23 km", its % chance, "too few people" or "needs magic >= 3".
    - **Counts:** each count opens its explanation in the Why? panel.
    - **Who lives here:** a breakdown with bars.
    - **Create notes:** tick rows, then one New note dialog per row, one after another. Each is filled in with type, folder `Places/<Settlement>`, name, `settlement: [[…]]` and `service`.
    - **Copy as Markdown.**
  - **Service table:** every row as inputs. Errors such as a duplicate name or a bad `requires` query (checked with the where-query parser) block Save. Rows can be deleted and restored, a service added, and the table filtered. Save writes `population.yaml`, or creates it.
- **Note's Population section:** it lists the five largest services and "Goes to Greyford for carpenter, mason, weaver, potter and 25 more", with a link.
- **Fixes along the way:**
  - The New note dialog now runs `onDone` after it closes on Cancel, too.
  - The dialog is keyed per request, so a dialog right after another starts clean.
  - Copy falls back to `execCommand("copy")` where the clipboard API is refused (as in the browser pane).

## Checks in the web build (sample world, cursor 2 Deepwinter 1010 AE)

- **Greyford (22,017 people, 46,491 farm folk):** 1,094 businesses (146 shoemakers, 46 blacksmiths "also for Millbrook", 550 clergy). Magic shop 0, "needs magic >= 3". Counts were the same after a reload.
- **Coral Reach (in the Ember Ley, magic 9):** 2 magic shops and 6 hedge wizards.
- **Millbrook (240 people, farming):** blacksmith 0, "from Greyford · 23 km". Its explanation reads "none: fewer than 300 people served". Who lives here: 163 farm folk, 30 business households, 6 clergy, 2 guards, 5 noble, 34 others. The note panel says "Goes to Greyford for …", and the link opens Greyford.
- **Create notes:** a shoemaker and a baker opened two dialogs in turn (1 of 2, 2 of 2), each with its own name. Creating the baker wrote `type: place`, `settlement: "[[Millbrook]]"` and `service: baker` in `Places/Millbrook/`. Undo removed it.
- **Table editor:**
  - **Error:** `requires: coast and` blocked Save with "and needs something after it".
  - **Save:** blacksmith sv 1500 → 1200 saved, and only that line changed in the file. Greyford's smiths went from 46 to 57.
  - **Undo:** it put the file back as it was.
- **Copy as Markdown:** copied, with the status shown.
- **Console:** no errors.

## Tests

`test/phase10c.test.ts` has 7 tests, for 191 core tests in all, all passing:
- **Parsing:** with errors for bad rows.
- **Counts:** support values, scaling, thresholds, requires, and catchment against local.
- **Rounding:** the same seed gives the same counts; a 40 % chance comes up about 40 % of the time across 2,000 villages; more people never gives fewer (fast-check).
- **Modifiers:** by service and by category, and a ban.
- **Culture:** a culture note's modifiers apply.
- **Sample world:** Greyford is stable across fresh loads and its breakdown adds up; only Coral Reach has a magic shop; Millbrook goes to Greyford and Greyford counts it; a what-if takes under 5 ms.
- **Editor:** only the edited lines change; CRLF is kept; block style works.

## Left for later

- **`served: region`:** with settlement systems (§9).
- **Served-from distance:** it uses straight distance, not the terrain cost grid.
- **Create notes names:** they are plain ("Millbrook Baker"). Names from a name list can come when the world has one.
