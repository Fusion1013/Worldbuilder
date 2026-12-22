---
title: Worldbuilder — Calculators: Population
status: draft
version: 0.1
date: 2026-12-21
tags: [design, worldbuilder, calculators, population]
---

# Worldbuilder — Calculators: Population

> **Companion to [DESIGN.md](DESIGN.md) and [GEOGRAPHY.md](GEOGRAPHY.md).** This document designs a proposed Phase 10: **calculation tools** that help a worldbuilder check and invent numbers. The first, and the one that sets the pattern for the rest, is the **population calculator**. It has four headline features:
> 1. **Population ↔ land.** Give a population and get the farmland, pasture, woodland and labor it needs. Give an area and get the population it can feed. Crop yields take modifiers, including magic.
> 2. **A ring overlay on the map**: concentric bands around the settlement that show how much land each use needs and how far out it reaches, with an option to follow the real terrain instead of perfect circles.
> 3. **Services**: how many blacksmiths, inns, temples, guards and magic shops a settlement of that size supports, from an editable table.
> 4. **Population over time**: growth, war, plague, famine, trade and migration, simulated between and beyond the dated `population@…` values a note already has.
>
> [§3](#3-research-what-sets-a-settlements-population) collects the research behind the model. [§10](#10-further-parameters-and-visual-aids) lists further parameters and visual aids. [§14](#14-open-questions) has the questions that need an answer before work starts.

---

## 1. Goals and principles

### 1.1 Goals

- **P1. Plausible numbers in seconds.** A GM who types "17,000" on a city note can see at once whether the land around it could feed that many people, and what it would take if it can't.
- **P2. Every number explains itself.** Hovering any result shows the formula, the inputs and where each input came from ("yield 650 kg/ha, from the *High medieval* preset; ×1.5 from *Circle of Ash*"). No black boxes.
- **P3. Deep when wanted, simple by default.** The basic view has five inputs. The advanced view exposes every coefficient: diets, crops, rotations, losses, labor, transport, demography, service tables, event effects. Presets set them all at once.
- **P4. The world is the input.** Terrain, coast, rivers, climate and the secret `magic` attribute come from the environment model (GEOGRAPHY.md). Wars, plagues and famines come from history notes. Trade comes from route notes. The user doesn't retype what the vault already knows.
- **P5. Fantasy is a first-class case.** Magic yields, food-creating spells, healing that lowers mortality, long-lived species, monster-haunted frontiers and undead labor are all modifiers in the same system, not special cases bolted on.
- **P6. A calculator, not an oracle.** Results are suggestions. The user's `population` value always wins; the calculator says how far it is from plausible and why.

### 1.2 Principles carried over

| Principle | What it means here |
|---|---|
| The vault is the database (DESIGN.md §1) | Calculator inputs that belong to a settlement live in its note as flat properties. World-wide coefficients live in `_worldbuilder/calc/population.yaml`. Results are computed and cached, **never written** unless the user presses *Apply* ([D-P2](#13-decisions-and-alternatives)). |
| Flat, Obsidian-editable properties (D3) | Per-note overrides are plain keys (`crop: rye`, `yield-mod: 1.2`). Anything nested goes in the world profile, not the note. |
| Time is a dimension (G6) | Every input can be dated (`yield-mod@1020: 0.6`), so the calculator runs at the time cursor like everything else. |
| Every value has a source (GEOGRAPHY.md L4) | Each input shows whether it came from a preset, the world profile, the note, the locality, a modifier note or an event. |
| Secrets stay secret (G7) | Modifiers from secret notes or secret attributes are GM-only. The player view shows no calculator, or a player-safe one with those modifiers left out. |
| Advisory, not blocking | "Greyford needs 868 km² but only 410 km² of usable land lies within a day's walk" is a Consistency hint, never an error. |

### 1.3 Non-goals

- A full economic or agent-based simulation of a world. The time model is a few coupled equations per settlement, solved in milliseconds, not a strategy game.
- Exact history. The defaults are sensible, sourced starting points; the research disagrees on many of them, and the design makes them editable rather than pretending to precision.
- Procedural placement of every village in a region. The calculator can *suggest* satellite villages ([§5.5](#55-satellite-villages)), but it never creates notes on its own.

---

## 2. Concepts and glossary

| Term | Meaning |
|---|---|
| **Calculator** | A tool that takes inputs, runs a model and shows results with explanations. Population is the first; the framework ([§11](#11-the-calculator-framework)) is shared by later ones. |
| **Profile** | A named, complete set of coefficients: diets, crops, rotations, tech tiers, service tables, event effects. A world has one or more in `_worldbuilder/calc/population.yaml`. |
| **Preset** | A named partial profile applied on top, such as *Early medieval*, *Classical Mediterranean*, *Rice terraces*, *Magitech*. |
| **Hinterland** | The land a settlement draws its food, fuel and fodder from. The ring overlay draws it. |
| **Carrying capacity (K)** | The largest population a piece of land can feed with given yields, diet and trade. |
| **Net yield** | Food per hectare per year that reaches people: gross harvest minus seed, losses and fallow. |
| **Supporting population** | The farmers (and their families) needed to work the land that feeds a settlement. They eat too, so they need land of their own ([§4.5](#45-the-farmers-eat-too)). |
| **Support value (SV)** | The number of people needed to keep one business of a kind open (one shoemaker per 150 people). |
| **Served population** | The people a service draws customers from: the settlement alone, its hinterland, or its region. |
| **Modifier** | A named change to one or more coefficients, with a scope (a note, a region, a where-query, a date range). Magic, technology, events and culture are all modifiers. |
| **Event** | Something dated that changes population or its inputs: a battle, war, siege, plague, famine, blight, migration wave, festival of fertility. Usually a history note. |

---

## 3. Research: what sets a settlement's population

Pre-industrial population was set by food above all: how much land, how good the yields, how much of the harvest reached mouths, and whether food could be brought in from elsewhere. Disease, war and migration moved the numbers around that ceiling. This section lists the factors the model uses, with representative values. All values become editable defaults.

### 3.1 Food demand

- **Energy.** A mixed population of adults and children averages about **2,000–2,500 kcal per person per day**; hard field labor pushes adults above 3,000.
- **Grain share.** In most agrarian societies grain gave **60–85 %** of calories. The rest came from pulses, dairy, meat, fish, fruit and vegetables, ale.
- **Grain per person.** At about 3,300 kcal/kg and a 15 % milling loss, a diet with 80 % of 2,300 kcal from grain needs roughly **240 kg of grain per person per year**. This is the single most important constant in the model, and it changes with diet.

### 3.2 Yields

- **Seed ratios.** Manorial accounts give yields as grain harvested per grain sown, because acres and bushels varied from manor to manor. Medieval English wheat ran at about **3:1 to 5:1**, barley and oats lower ([Campbell, Medieval Crop Yields Database](https://www.bahs.org.uk/crop-yields-database/the-data/)). Irrigated Egypt and Mesopotamia reached 10:1 and more.
- **Gross yields** for medieval wheat of roughly **500–700 kg/ha** (around 8–10 bushels an acre) are typical; early modern Low Countries farming doubled that.
- **Seed is a fixed cost per hectare.** About 150–200 kg/ha of grain had to be kept for sowing whatever the harvest. This makes the system very sensitive to yield: a 50 % better harvest can cut the land needed by two thirds ([Appendix A](#appendix-a-greyford-worked-through)). It is the reason magic yield bonuses are so powerful, and the model keeps seed separate from yield for that reason.
- **Losses.** Storage, pests, rot and spillage took **5–20 %**.
- **Rotations.** Two-field farming leaves half the arable fallow each year; three-field leaves a third; convertible husbandry and four-course rotations with legumes and turnips leave almost none and feed livestock too. Rice paddies can take two or three crops a year where water and warmth allow, supporting far denser populations.
- **Other crops.** Rye and barley tolerate poor soils and cold; maize and potatoes give far more calories per hectare than wheat; rice gives the most of all under irrigation.

### 3.3 The land beyond the fields

A settlement needs more than arable land:

- **Pasture and meadow** for draft oxen, horses, sheep and dairy animals, and hay for winter. In mixed farming this is often **0.3–1×** the arable area.
- **Woodland** for fuel and timber. Cities burned enormous amounts of wood and charcoal; a few tenths of a hectare of managed woodland per person is a reasonable order of magnitude.
- **Gardens and orchards** near the houses, and the **built-up area** itself: medieval towns packed **100–250 people per hectare** inside their walls.

### 3.4 Distance: von Thünen's rings

Von Thünen's model of the "isolated state" (1826) arranges land use in **concentric rings** around a market by transport cost: perishable and heavy goods near the town (market gardens and dairy, then firewood), grain further out, grazing furthest, and wilderness beyond ([Wikipedia](https://en.wikipedia.org/wiki/Johann_Heinrich_von_Th%C3%BCnen); [SJSU](https://www.sjsu.edu/faculty/watkins/thunen.htm)). A navigable river stretches the rings along the water. This is the theory behind the ring overlay ([§5](#5-the-ring-overlay)).

Practical limits: a farmer walks to his fields and back each day, so arable land rarely lies more than about **4–5 km** from where its farmers live. A city whose arable ring is wider than that needs villages in its hinterland ([§5.5](#55-satellite-villages)).

### 3.5 Transport and trade

- **Water is far cheaper than land.** Diocletian's Price Edict set river freight at about five times the sea rate, and land carriage was dearer still by an order of magnitude or more; carting wheat 100 Roman miles could cost over half its value, while shipping it cost about 1 % ([Watkins on Rome](https://sjsu.edu/faculty/watkins/rome.htm); [Scheidel, ORBIS](https://www.ancientportsantiques.com/wp-content/uploads/Documents/ETUDESarchivees/MedNavigationRoutes/ORBISprices-Scheidel2013.pdf)). Estimates vary widely; a late-Roman Britain study found much flatter ratios ([Cambridge](https://www.cambridge.org/core/journals/journal-of-roman-archaeology/article/shape-of-the-roman-world-modelling-imperial-connectivity/E61006878912791FDEE7CFAD95530770)).
- **Consequence.** Very large cities were coastal or on navigable rivers. Rome's million were fed with shipped grain from Egypt, Sicily and Africa. An inland city on a road alone is held close to what its own hinterland can grow.
- **Exports** do the reverse: a grain-exporting region feeds fewer people of its own per hectare than it could.

### 3.6 Urbanization limits

The share of people who can live in towns is capped by the farm surplus. Bairoch and others tie large urban populations to highly productive farmland and cheap transport ([Koyama, *Medieval Cities*](https://markkoyama.github.io/Papers/Medieval_cities.pdf); [Acemoglu, Johnson & Robinson](https://users.nber.org/~confer/2001/si2001/acemoglu.txt)). Medieval Europe was perhaps **5–10 %** urban; Italy peaked around 15 %; the Dutch Republic, eating Baltic grain, reached well over 30 % in the 1600s.

### 3.7 Settlement sizes and services

S. John Ross's *Medieval Demographics Made Easy* is the best-known gaming source. It gives **support values**: one shoemaker per 150 people, one blacksmith per 1,500, one magic shop per 2,800 (a fantasy addition), and so on, plus size bands (towns of 1,000–8,000, typically around 2,500) ([PDF](https://www.martinralya.com/wp-content/uploads/2021/05/Medieval-Demographics-Made-Easy.pdf)). Critics point out that the trade list comes from one truncated source, the 1292 Paris tax roll, and leaves out potters and most maritime trades ([discussion](https://mythlands-erce.blogspot.com/2024/06/medieval-demographics-re-visited.html)). The design therefore ships its own editable table and adds three ideas from urban geography:

- **Thresholds and range** (Christaller's central place theory): a service needs a minimum population before even one can exist, and draws customers from a range around it, so a market town's smiths serve the surrounding villages.
- **Scaling with size**: in real cities, many economic quantities grow faster than population (an exponent around 1.1–1.2 for specialized trades), and infrastructure grows slower (around 0.85). A flat "one per N" is the special case of exponent 1.
- **Requirements**: a shipwright needs a coast, a magic shop needs magic, a mine needs ore.

### 3.8 Growth, death and migration

- **Vital rates.** Pre-industrial crude birth rates of about **35–45 per 1,000** a year were nearly matched by death rates, so normal long-run growth was a fraction of a percent a year, with long stagnations.
- **Malthusian checks.** Growth slows as population nears what the land can feed: food prices rise, marriage is delayed, famine and disease bite. A logistic curve toward a carrying capacity is the standard simple model.
- **The urban graveyard.** In many pre-modern European cities deaths outnumbered births, so they kept their size only by drawing migrants from the countryside ([Cambridge Group](https://www.campop.geog.cam.ac.uk/research/projects/migrationmortalitymedicalisation/); [Leiden, *The Urban Graveyard*](https://www.universiteitleiden.nl/en/research/research-output/archaeology/the-urban-graveyard)). The "healthy migrant" view disputes how universal this was, so the model makes it a parameter, not a rule.
- **Shocks.** The Black Death killed roughly a third to a half of Europe in 1347–51, and populations took a century or more to recover. The Great Famine of 1315–17 killed perhaps a tenth. Wars killed more through famine, disease and flight than through battle; a sacked city could lose most of its people in a day.
- **Migration** follows push (hunger, war, persecution, overcrowding) and pull (wages, land, safety, opportunity). The gravity model, in which flows grow with the populations of both places and fall with the distance between them, is the standard simple form.

### 3.9 Location

Where a settlement sits changes almost every term above:

| Setting | Effects in the model |
|---|---|
| **Plains, river valleys** | High share of usable arable land; good yields; cheap river transport if navigable. |
| **Coastal** | Fishing adds food per km of coast; sea trade lifts the import cap; exposure to raids and storms. |
| **Hills** | Less arable land, more pasture; terracing raises it at a labor cost. |
| **Mountains** | Little arable; pastoral economy; mining and pass towns that import food. |
| **Desert** | Almost all food from irrigated oases or a river; very high yields on very little land. |
| **Forest, marsh** | Land must be cleared or drained first; forest adds fuel and game. |
| **Cold climates** | Shorter growing season, one harvest, rye and barley over wheat, higher fuel need. |
| **Tropical, monsoon** | Multiple harvests, rice; disease load raises mortality. |

---

## 4. The model

The model is a chain of small, pure functions in `packages/core/src/population/`. Each stage takes the previous stage's output and a resolved set of coefficients, and returns its numbers plus an explanation tree.

```mermaid
flowchart LR
    I["Inputs: note, profile, presets, locality, modifiers, events at T"] --> R["Resolve coefficients (with sources)"]
    R --> D["Demand: people × diet → kcal and kg per food group"]
    D --> T["Trade: imports and exports, capped by transport"]
    T --> S["Supply per hectare per land use (yields, seed, losses, rotation, magic)"]
    S --> L["Land: hectares per use, incl. supporting farmers (fixed point)"]
    L --> W["Labor and urban share check"]
    L --> G["Ring geometry (circles or terrain-aware)"]
    W --> V["Services"]
    L & W & V --> X["Results + explanation tree + hints"]
```

### 4.1 Two directions

- **Population → land** (the default): the settlement's `population` at the time cursor is the input; the land, labor and services are the output.
- **Land → population** (carrying capacity): an area is the input, given by a radius, a drawn lasso, a region note's shape, or "the usable land within N hours' walk"; the largest population it can feed is the output. On a region note this is the natural direction: "how many people can Aldor hold?"

Both run the same stages; the second solves for the population that exactly uses the area.

### 4.2 Demand

Demand is computed per **food group** from a **diet**. Diets are per day, and a year has as many days as the world's **default calendar** says (its average, leap days included), so a 653-day year needs 653 days of grain from the same harvests. Months of `storage` are the calendar's months too. Harvests, yields and growth rates are per calendar year: worlds with a very long or short year may want to change `harvests`, `gross` and `growth.rate`.

```yaml
diets:
  northern-peasant:
    kcal: 2300                  # per person per day, population average
    groups: { grain: 0.75, pulses: 0.05, dairy: 0.08, meat: 0.04, fish: 0.02, garden: 0.04, ale: 0.02 }
  coastal:
    extends: northern-peasant
    groups: { grain: 0.6, fish: 0.2 }
```

- Each group maps to a land use (grain → arable, dairy and meat → pasture, garden → gardens) or to a non-land source (fish → coast and rivers, magic → spells).
- A settlement can mix diets by class (nobles eat more meat) through `diet-mix: { northern-peasant: 0.9, noble: 0.1 }`.
- Species can have their own diet and kcal ([§10.1](#101-further-parameters)).

### 4.3 Supply

Each land use has a **net yield per hectare**:

```
net = (gross × Π multipliers + Σ additions − seed) × (1 − losses) × cropped share × harvests per year
```

- `gross`, `seed`, `losses` come from the **crop** (`wheat`, `rye`, `barley`, `oats`, `rice`, `maize`, `potato`, plus user crops like `sunwheat` or `glowcap`).
- `cropped share` comes from the **rotation** (`two-field` 0.5, `three-field` 0.67, `four-course` 1.0 with a fodder bonus, `paddy` 1.0).
- `harvests per year` comes from climate and crop (1 by default, 2–3 for paddy rice in warm climates).
- **Multipliers and additions** are the modifier stack: soil fertility, climate, technology, magic, events. They stack in a defined order ([§7.3](#73-how-modifiers-combine)) and every step shows in the explanation.
- A settlement can grow several crops: `crops: { wheat: 0.5, rye: 0.3, barley: 0.2 }`.

Non-land food sources:

- **Fish**: kcal per km of coast or river within the hinterland, from a fishery coefficient by water type.
- **Magic**: spells or devices that create food directly (`create-food: 12 casters × 15 people each`). They feed people with no land at all, and the calculator shows how much land they replace.
- **Hunting and foraging**: a small yield per hectare of forest or wilderness, in the outer ring.

### 4.4 Trade

- **Imports** cover a share of demand per food group (`imports: { grain: 0.3 }`) or a fixed amount (`imports-t: { grain: 2000 }`).
- The **import cap** depends on access: by default 5 % of demand for a road-only town, 30 % on a navigable river, 60 % on a coast with a harbour, and higher for a port with an empire's grain fleet behind it. These come from the settlement's locality (`coast`, `river`, `road`, harbour note nearby) and can be overridden.
- **Exports** add to demand (`exports: { grain: 0.15 }`): the land must grow more than the settlement eats.
- With route notes (DESIGN.md §9.7) and terrain travel costs (GEOGRAPHY.md §9.9), an advanced mode traces **where** imports come from: the cheapest sources by cost distance, and how much each sends. Blockades and lost routes then have a clear effect ([§6.4](#64-events)).

### 4.5 The farmers eat too

A city's hinterland must feed the farmers who work it, and their land must feed them as well. The model solves this as a fixed point:

```
surplus per farm family = farm area × net yield − family size × need
farm families needed     = town demand ÷ surplus per family
total fed                = town + farm families × family size
land                     = total fed × need ÷ net yield
```

Two modes, switchable in the panel:

- **Town only**: the land that feeds the settlement's own population. Simple, and what most rules of thumb mean.
- **With its farmers** (default for towns and cities): the town plus the rural population needed to feed it. This gives the realistic hinterland, the rural population of the satellite villages, and the **urbanization rate**. If the surplus per family is zero or negative, the calculator says so plainly: "these farms can't feed anyone but themselves; raise yields, farm area or imports".

For villages and hamlets, where nearly everyone farms, the two modes agree.

### 4.6 Labor and urbanization check

- **Farm area per family** (by tech tier and draft animals; around 5–15 ha) sets how many people the fields need.
- The resulting **urban share** is compared with the profile's plausible band (default 5–20 %, wider with trade). Outside the band, the panel shows a hint and the parameters that would bring it back.
- Magic and technology that save labor (golems, undead, ploughing spells, heavy ploughs) raise farm area per family without changing yields, and the explanation keeps the two effects apart.

### 4.7 Land use totals

The land stage returns hectares per use: built-up area, gardens, arable (cropped and fallow shown apart), pasture, meadow, woodland, wilderness margin. Each is a ring in the overlay. A profile can add uses (`vineyards`, `orchards`, `mana-groves`) with their own yields and ring position.

---

## 5. The ring overlay

### 5.1 What it shows

Selecting a settlement with the calculator open draws concentric bands around its marker:

| Ring (default order) | Content | Style |
|---|---|---|
| 0 Core | Built-up area at the density setting | Solid, settlement color |
| 1 Gardens | Gardens, orchards, dairy | Dense hatch |
| 2 Arable | Cropped fields; fallow as a lighter inner stripe | Field-stripe pattern |
| 3 Pasture and meadow | Grazing and hay | Light green |
| 4 Woodland | Fuel and timber | Tree texture |
| 5 Margin | Hunting, foraging, wilderness the settlement uses lightly | Dotted outline |

- Each ring is labelled with its area and outer radius ("Arable 434 km², to 11.8 km").
- The **order** is a profile setting. Von Thünen put firewood second; many medieval landscapes put woodland at the edges. Both are one line of config.
- A **density mode** shades the same rings by people per km² instead of by use, from the dense core to the thinly settled margin, which is the "rings of density" view.
- **Walking limit** rings can be added: the distance a farmer walks to the fields in an hour, and a half day's market trip by cart. Arable land outside the walking ring is marked, since it needs villages of its own.

### 5.2 Circles: the quick mode

In circle mode each ring's outer radius is

```
r_k = sqrt( (A_0 + A_1 + … + A_k) / π )
```

in the space's units. It's instant, matches the theory and suits early worldbuilding. Its flaw is that it ignores the sea, mountains and neighbours.

### 5.3 Terrain-aware: the realistic mode

The rings grow outward **over usable land only**, in order of travel cost rather than straight distance:

1. Build a cost grid from the terrain movement costs (GEOGRAPHY.md §9.9), with rivers and roads cheaper.
2. Each grid cell gets a **usability factor** per land use from the locality: water 0 for everything, mountains 0.05 arable but 0.4 pasture, marsh 0 arable until drained, forest 0 arable unless cleared.
3. Starting at the settlement, fill cells in order of cost distance (Dijkstra), adding each cell's usable hectares to the current ring until its area is reached, then move on to the next ring.

The result hugs coasts, runs up valleys and along rivers, stops at mountains, and shows plainly when there isn't enough land: the last ring turns red and the panel says "1,940 km² short within 20 km; needs imports or better yields". Contours are traced from the filled grid and drawn as smooth bands. Grid resolution adapts to the hinterland size and runs in a worker; target under 150 ms for a city.

### 5.4 Neighbours

Several settlements' hinterlands overlap in a populated region. Options in the overlay menu:

- **Ignore** (default for a single settlement): each settlement as if alone.
- **Show contention**: hatched where two hinterlands claim the same land, with the amount double-counted.
- **Share**: allocate land between settlements in order of cost distance (a weighted Voronoi diagram on the cost grid), then recompute each one. A settlement squeezed by its neighbours shows a shortfall. This is the base for regional carrying capacity ([§9](#9-regions-and-settlement-systems)).

### 5.5 Satellite villages

When the arable ring reaches beyond the walking limit, the calculator can suggest **satellite villages**: ghost markers spaced at about twice the walking radius across the farm rings, each with a suggested population that adds up to the supporting population. The user can drag them, delete them or keep them. Keeping one opens the New note dialog with type `village`, coordinates and population filled in. Nothing is created without that step.

### 5.6 Other overlays

- **Import sources**: arrows from the places imports come from, scaled by tonnes.
- **Shortfall heat**: in a region, red where land is over-claimed, green where it lies unused.
- **Snapshot compare**: the rings at two dates or two parameter sets, one as an outline over the other (reusing the Compare dates overlay from MAP-EDITOR.md).

---

## 6. Population over time

### 6.1 What it does

The **Timeline** tab of the calculator draws the settlement's population from its founding to the end of the timeline. It shows:

- the user's own dated values (`population@0640: 300`, `population@1036: 24000`) as fixed points;
- the simulated curve between and beyond them;
- the carrying capacity K over time, as its own line;
- events as markers, with their effect;
- a stacked view of the components: births, deaths, net migration, event losses.

### 6.2 Growth models

Chosen per settlement or by profile, from simple to detailed:

| Model | Equation (per year) | When to use |
|---|---|---|
| **Exponential** | `ΔP = r·P` | Short spans, quick checks. |
| **Logistic** (default) | `ΔP = r·P·(1 − P/K(t))` | Most settlements. K comes from the land model at each year, so a magic yield boom or a lost province moves the ceiling. |
| **Components** | `ΔP = (b − d)·P + M + E` | When births, deaths, migration (M) and events (E) should be shown and tuned apart. b and d respond to food per head. |
| **Cohort** | Age bands (0–4, 5–14, 15–39, 40–59, 60+), each with fertility and mortality, moved forward each year | Advanced. Gives a population pyramid, the echo of a plague in later generations, and how many fighting-age people a war can draw on. |

Each model runs at yearly steps (monthly for the cohort model if a calendar has months) and finishes a 1,000-year run in well under 50 ms.

### 6.3 Fitting to the user's values

The user's dated values are kept exactly. Between two of them, the calculator **solves** for the growth rate (or the migration rate, the user chooses) that joins them, and shows it: "0800 → 1036: 0.59 %/yr, high for a medieval town; needs about 60 incomers a year, or richer harvests". This turns the dated values in the sample world into a check on themselves.

When a span is implausible, the hint names the likely cause: a growth rate above about 1 %/yr sustained for a century, a population above K with no imports, a fall with no event to explain it.

### 6.4 Events

Events come from history notes the vault already has (battles, sieges, wars, plagues, journeys of migration) and from dated properties on the settlement. A history note affects a settlement when it is linked to it, happens within it, or matches a where-query.

Each event **kind** has default effects in the profile, and a note can override any of them:

```yaml
event-effects:
  plague:
    instant: 0                  # share killed at once
    mortality: [+0.15, 3y]      # extra deaths per year, for 3 years
    birth-rebound: [+0.01, 10y] # post-plague baby boom
    migration-pull: +0.5        # land and wages draw incomers afterwards
  siege:
    instant: 0.05
    yield: [0.3, 1y]            # fields burned or unharvested
    imports: [0, duration]      # cut off while it lasts
  sack:
    instant: 0.4
    migration-push: +2.0
  famine:
    yield: [0.5, 1y]
  war:
    conscription: 0.05          # share of 15–39 cohort drawn away
    imports: [0.5, duration]
```

```yaml
# History/The Grey Pox.md
type: plague
fc-date: "1037"
fc-end: "1039"
affects: "within [[Aldor]]"
pop-mortality: 0.25
```

- Effects are **shares, multipliers and durations**, applied in the component equation, so they combine with growth instead of being painted on top.
- A **one-off loss** can also be a dated value: `population@1039: 17000` already says Greyford lost 7,000 by 1039. The calculator offers to link that drop to the battle or plague that explains it.
- **Recovery** follows from the model: after a loss, P is far below K, so logistic growth is fast and migration pulls people in, as happened after the Black Death.

### 6.5 Migration

Three layers, each optional:

1. **A flat rate** per settlement (`migration: +40/yr` or `+0.2 %/yr`).
2. **The urban graveyard**: cities get a natural increase below zero (default −0.5 %/yr above 10,000 people, a profile setting) and draw the difference from their hinterland. The countryside's growth feeds the towns.
3. **Gravity flows across the vault**: each year, people move between settlements in proportion to `P_from × P_to × attractiveness / cost-distance²`. **Attractiveness** combines food per head (K − P), wages (services per head), safety (recent war), religion and culture match, and any `attract` modifier. **Push** comes from events (war, famine, persecution). Refugee waves from a sacked city spread to its neighbours and show as arrows on the map at the time cursor.

Layer 3 runs over a whole region at once ([§9](#9-regions-and-settlement-systems)).

### 6.6 Applying results

*Apply* writes simulated values back as dated properties: at chosen years, at a fixed interval, or only where the simulated curve departs from the linear interpolation by more than a tolerance (the fewest keys that keep the curve's shape). It shows a preview of the keys and is one undo step. The user's own values are never overwritten unless they tick that option.

---

## 7. Modifiers

### 7.1 What a modifier is

A modifier changes one or more coefficients, for a scope, at a time. Everything that isn't a base coefficient is a modifier: technology, magic, culture, soil, climate, events.

```yaml
# _worldbuilder/calc/population.yaml
modifiers:
  druidic-blessing:
    label: Druidic blessing
    yield: ×1.5
    variance: ×0.5                 # also halves year-to-year swings
  plant-growth-spell:
    yield: ×2
    cost: { casters-per-km2: 0.2 }   # shown as a requirement, not enforced
  golem-ploughs:
    farm-area: ×3                  # labor, not yield
  create-food:
    food-kcal-per-caster: 34500    # 15 people a day
  heavy-plough:
    farm-area: ×1.4
    yield: ×1.1
  blight:
    yield: ×0.4
```

### 7.2 Where modifiers come from

| Source | Example | Scope |
|---|---|---|
| The settlement note | `modifiers: [druidic-blessing]`, `yield-mod: 1.2` | That settlement |
| A **modifier note** | *Circle of Ash.md* with `provides-modifier: druidic-blessing` and `affects: "within 30 of [[Greyford]]"` | Every settlement the where-query matches, during the note's dates |
| The locality | `magic: 7` → `yield ×(1 + 0.05 × magic)`; `biome is wetland` → arable 0 | Rules in the profile, like GEOGRAPHY.md §4.6 |
| A tech tier | *High medieval* sets the plough, rotation, seed rate | The profile or settlement |
| An event | A blight note | By its `affects` and dates |

Modifier notes are the important case: a druid circle, a fertility temple, an irrigation project or a cursed battlefield is a note with lore, dates and secrets, and its effect on every settlement around it follows from where it is, exactly as zones provide environment attributes.

### 7.3 How modifiers combine

Per coefficient, in a fixed and visible order: base value → additions (`+`) → multipliers (`×`, multiplied together) → caps (`max`, `min`) → overrides (`=`). Each modifier can set `stack: max` to take only the strongest of its kind (two fertility blessings don't compound unless allowed). The explanation lists every step with its source; secret modifiers are tagged GM-only.

### 7.4 Variance

Yields aren't constant. Each crop has a year-to-year **variance** (a coefficient of variation around 20–30 % for medieval grain), climate adds to it, and storage buffers it. Two outputs use it:

- **Food security**: the chance in any year of a shortfall worse than 10 % and 30 %, given the settlement's storage and import slack.
- **Monte Carlo runs** of the time model ([§10.2](#102-further-visual-aids)), which show a band instead of a single curve. Weather magic that reduces variance becomes visible as a narrower band and fewer famines, even if average yields don't change.

---

## 8. Services

### 8.1 The service table

Services live in the profile as a table the user can edit like a spreadsheet:

```yaml
services:
  blacksmith:   { sv: 1500, category: trade,   served: catchment, min: 300 }
  shoemaker:    { sv: 150,  category: trade }
  inn:          { sv: 2000, category: hospitality, served: region, requires: "road or river" }
  tavern:       { sv: 400,  category: hospitality }
  temple:       { sv: 1200, category: religion, scale: 0.9 }
  magic-shop:   { sv: 2800, category: magic, requires: "magic >= 3", modifiers: [magic-prevalence] }
  alchemist:    { sv: 4000, category: magic, min: 2000 }
  shipwright:   { sv: 3000, category: maritime, requires: "coast", min: 1000 }
  guard:        { per: 150, category: military, unit: people }
  clergy:       { per: 40,  category: religion, unit: people }
  noble-house:  { per: 200, category: government, unit: households }
  university:   { sv: 40000, min: 25000, category: learning, scale: 1.2 }
```

| Field | Meaning |
|---|---|
| `sv` | People per business. |
| `per` + `unit` | For counts of people or households rather than businesses (guards, clergy, nobles). |
| `served` | Population base: `local` (the settlement), `catchment` (plus its share of the hinterland's rural population), `region`. |
| `min` | Threshold: none below this population, however the division comes out. |
| `scale` | Scaling exponent: `count = (served / sv)^scale`. 1 is Ross's flat rule; above 1 for specialist trades that cluster in big cities; below 1 for basic services. |
| `requires` | A where-query against the settlement's locality (`coast`, `magic >= 3`, `within 20 of any mine`). |
| `modifiers` | Named modifiers that scale this service (world magic prevalence, a culture's piety). |

The shipped table draws on several sources, Ross among them, and fills gaps the critics noted (potters, fishermen, sailors, ropewalks, millers). Profiles can add fantasy services freely: enchanters, scribes of scrolls, griffon stables, healers' houses, adventurers' guilds.

### 8.2 Counting

- The expected count can be fractional: 17,000 people at 1 per 2,800 gives 6.07 magic shops.
- **Rounding** is deterministic per settlement: the fraction becomes a probability, decided by a hash of the note's path and the service name, so Greyford always has the same answer until its population changes. Village-sized fractions show as "0.4 (40 % chance; likely served from [[Greyford]])".
- **Served from elsewhere**: a village without a smith is linked to the nearest settlement that has one, by cost distance, which gives the market-town structure of central place theory.

### 8.3 Output

- A **grouped table** by category with counts, the formula on hover, and toggles to hide categories.
- A **"Who lives here"** breakdown: farmers, craftspeople, clergy, nobles, soldiers, servants, the poor, from the same table with `unit: people`.
- **Create notes**: select rows and create stub notes from a template (*The Anvil, blacksmith in [[Greyford]]*), with names from a name list if the world has one. Always through the New note dialog's preview, never silently.
- **Copy as Markdown table** for a city guide.

---

## 9. Regions and settlement systems

The same model runs over a **region note** (or a lasso) and every settlement inside it:

- **Regional carrying capacity**: usable land from the environment, yields from the profile and modifiers, minus what neighbours outside claim.
- **Sum check**: the region's settlement populations against its capacity, with the rural population they imply.
- **Rank-size check**: real settlement systems roughly follow Zipf's rule (the second city about half the first, the third a third). The panel plots the region's settlements on a log-log chart against that line and flags outliers. A hint, not a rule: primate cities are common.
- **Spacing**: market towns tend to sit about a day's round trip apart. The panel can highlight gaps where a market town is "missing" and overlaps where two compete.
- **Region-wide simulation**: the time model with gravity migration and shared land, so a war in one province pushes refugees into the next.

---

## 10. Further parameters and visual aids

### 10.1 Further parameters

Beyond those already named:

| Group | Parameter | Effect |
|---|---|---|
| **Demography** | Household size (default 4.5–5) | Converts families and houses to people. |
| | Age structure, sex ratio | Labor, fighting strength, fertility (cohort model). |
| | Life expectancy, infant mortality | Death rate; healing magic and sanitation lower them. |
| **Species** | Per species: lifespan, fertility, maturity age, diet, kcal | A mixed city of humans, elves and halflings, each with its own curve. Elves grow slowly and recover from war over centuries; halflings eat more. |
| **Health** | Sanitation, water supply, disease load by climate | Urban mortality penalty; the urban graveyard strength. |
| | Healing magic: healers per 1,000 people | Lowers mortality and plague effect. |
| | Resurrection availability | Lowers deaths among those who can pay; changes nobles' numbers more than peasants'. |
| **Danger** | Frontier danger (monsters, raiders) per ring | Lowers usable land in outer rings, raises mortality; a walled town with a dangerous margin draws its rings in. |
| **Economy** | Rent and tithe share | Moves surplus to landlords and church; feeds the clergy and nobles in the services count. |
| | Livestock feed (oats for horses, grain for brewing) | Extra arable demand that doesn't feed people. |
| | Storage capacity (months of grain) | Buffers bad years in the food-security output. |
| **Technology** | Tech tier presets: Bronze Age, Classical, Early medieval, High medieval, Renaissance, Early industrial, Magitech | Set plough, rotation, seed rate, farm area, transport costs, sanitation at once. |
| **Magic** | Magic prevalence (world, region, settlement) | Scales magic services and the availability of magic modifiers. |
| | Undead or construct labor | Raises farm area per family; adds a population that eats nothing. |
| | Food conjuring, decanters, mana crops | Food with no land, or land with exotic yields. |
| **Settlement** | Built-up density, walls (forces density up) | Core ring size; walled cities spill into suburbs past a density limit. |
| | Seasonal population (fairs, pilgrims, armies wintering) | A temporary demand bump. |

### 10.2 Further visual aids

- **Food flow (Sankey)**: from fields, pasture, fish, imports and magic, through seed, losses, fallow and exports, to the people who eat it, split by class or species. The clearest single picture of why a city is the size it is.
- **Sensitivity (tornado chart)**: which inputs move the result most when each is varied by ±20 %. Usually yield and grain share; it tells the user what's worth deciding carefully.
- **What-if sliders** with a ghost of the previous result on the chart and the rings, so a change can be seen as a difference.
- **Benchmark ladder**: the settlement placed on a scale of real and sample settlements (a manor village, a market town, medieval Paris, Rome under Augustus, the world's largest city in the vault).
- **Population pyramid** from the cohort model, animated with the time cursor.
- **Timeline chart** with the stacked components and event markers ([§6.1](#61-what-it-does)), a Monte Carlo band, and K.
- **Density heat layer** for a whole map: every settlement's rings in density mode, summed. It shows where the people are.
- **Services treemap**: the settlement's businesses as blocks sized by count, grouped by category.
- **Food security gauge** and a **famine calendar** across a simulated century.
- **Settlement card**: a compact summary of the key numbers, embeddable in a note with a `wb-population` code block (plain code in Obsidian, like `wb-range`).

---

## 11. The calculator framework

Population is the first of several calculators (travel and supply for armies, trade route profit, tax yield, army size a region can raise, mana budgets). They share:

- **A Calculators view**: a main-area view like the Map and Text views, with a list of calculators on the left, inputs in the middle and results on the right. It can be pinned beside the map in multi-map layouts.
- **A note section**: on settlement notes, a folded **Population** section in the note panel with the key numbers and a button to open the full calculator on that note.
- **A map tool**: in the Map view, a *Population* tool that shows rings for the selected settlement and for any point clicked (a "what if a town were here?" probe).
- **Inputs from three places**: the profile, the note, the locality and modifiers, each tagged with its source and overridable in place ("override for this note" writes the flat key; "reset" removes it).
- **Explanation trees**: every result is a node with a formula, its inputs and their sources; any number in the UI opens its node.
- **Pure core functions** in `packages/core`, deterministic and testable, run in a worker for grid and region work.
- **Basic and advanced modes**: basic shows population, crop, tech tier, location and one magic slider; advanced shows everything, grouped in collapsible sections with search.

---

## 12. Data model

### 12.1 Files

| File | Contents |
|---|---|
| `_worldbuilder/calc/population.yaml` | Profiles, presets, diets, crops, rotations, tech tiers, land uses and ring order, services, event effects, modifier definitions, locality rules. A starter file is created on first use; without one the built-in defaults apply. |
| Settlement notes | Flat overrides at any date: `crop`, `crops`, `diet`, `rotation`, `tech`, `yield-mod`, `imports`, `exports`, `modifiers`, `migration`, `growth-model`. |
| Modifier and history notes | `provides-modifier`, `affects`, and `pop-*` effect overrides. |
| Cache | Results and grids, keyed by inputs, in the app cache; never in the vault. |

### 12.2 Schema additions

- A `calc` block in type schemas says which calculators apply and how they read the note: `calc: { population: { input: population, kind: settlement } }` on City, Town and Village; `kind: region` on Region.
- Starter types for `modifier` (with `provides-modifier` and `affects`) and the `pop-*` fields on history types.
- The `requires` and `affects` fields use the existing where-query parser.

### 12.3 Core interfaces (sketch)

```ts
interface PopulationInputs { population?: number; area?: AreaSpec; at: WorldDate; note?: NotePath; overrides?: Partial<Coefficients>; }
interface Explained<T> { value: T; formula: string; inputs: Record<string, Explained<unknown>>; source?: SourceRef; secret?: boolean; }
interface LandResult { uses: Record<LandUse, Explained<number>>; supporting: Explained<number>; urbanShare: Explained<number>; }
interface RingResult { mode: "circle" | "terrain"; rings: { use: LandUse; area: number; radius?: number; contour?: Polygon[] ; shortfall?: number }[]; }
interface ServiceResult { rows: { id: string; expected: number; count: number; servedFrom?: NotePath; why: Explained<number> }[]; }
interface Simulation { years: WorldDate[]; population: number[]; capacity: number[]; components: Record<"births"|"deaths"|"migration"|"events", number[]>; band?: [number[], number[]]; }

function resolveCoefficients(world, inputs): Explained<Coefficients>;
function landNeeded(coeffs, population, mode: "town" | "with-farmers"): LandResult;
function capacityOf(coeffs, area): Explained<number>;
function rings(land, space, origin, mode, options): RingResult;   // worker for terrain mode
function services(coeffs, population, locality, region?): ServiceResult;
function simulate(world, note | region, from, to, model): Simulation;
```

---

## 13. Decisions and alternatives

| # | Decision | Chosen | Alternatives considered | Reason |
|---|---|---|---|---|
| D-P1 | Core unit of the model | Food energy (kcal), converted to kg per crop | Land per person rules of thumb; tonnes of grain only | One unit lets fish, magic food, imports and different crops add up, and diets change cleanly. Rules of thumb become presets. |
| D-P2 | Writing results | Only through *Apply*, with a preview | Write automatically; never write | The vault is the database, and the user's number wins (P6). Apply keeps the convenience without silent edits. |
| D-P3 | Where coefficients live | World profile YAML, flat overrides in notes | Everything in notes; a hidden app database | Same split as `environment.yaml`: one place for the big tables, plain keys where a note differs. |
| D-P4 | How magic is modelled | As ordinary modifiers, optionally provided by notes with `affects` queries | A special "magic" field on settlements | Magic then works like everything else: it has a scope, dates, secrets and lore, and stacking is explicit. |
| D-P5 | Default ring mode | Circles, with terrain-aware one click away | Terrain-aware by default | Circles are instant and work in worlds with no zones; terrain mode needs a reasonably filled environment. (See question 1.) |
| D-P6 | Farmers in the hinterland | "With its farmers" by default for towns and cities | Town only | It gives the realistic answer and the urbanization check; the simpler mode stays one toggle away. |
| D-P7 | Growth model default | Logistic with K from the land model | Exponential; cohort | Captures the Malthusian ceiling with two parameters; cohort detail is opt-in. |
| D-P8 | Service rounding | Deterministic, seeded by note and service | Always round down; random each time | Stable answers that still give villages a fair chance of a fractional service. |
| D-P9 | Events | History notes with default effects per kind, overridable per note | A separate events list inside the calculator | Wars and plagues are already notes with dates and places; duplicating them would drift. |

---

## 14. Open questions

| # | Question | Options | Leaning |
|---|---|---|---|
| 1 | Should terrain-aware rings be the default once a world has enough zones? | Always circles by default; switch automatically when the hinterland is ≥ 80 % covered by zones; always terrain | Automatic switch, with the mode shown in the legend. | Use suggested.
| 2 | Where does the calculator live first? | Its own main-area view; a note panel section only; a map tool only | All three, built in that order across phases. | Use suggested.
| 3 | How many species should the model support? | One population; per-species sub-populations with their own rates | Per-species, since mixed cities are common in fantasy settings, but phased late (10e). | Use suggested.
| 4 | Should *Apply* also set `size` (hamlet, village, town…) from population bands? | Yes, with bands in the profile; no | Yes, as an optional tick box. | Use suggested.
| 5 | How far should migration across the vault go? | Flat rates only; gravity flows within a region; across the whole world | Region first; world-wide as an opt-in run, since it touches every settlement. | Use suggested.
| 6 | Is a player-safe calculator wanted (e.g. players planning a colony)? | No calculator in player view; player-safe one without secret modifiers | Ask. | No, the players do not need one
| 7 | Should the service table be per culture? | One table with culture modifiers; separate tables per culture note | One table plus modifiers; a culture note can provide service modifiers through `affects`. | Use suggested.

---

## 15. Phasing

```mermaid
gantt
    dateFormat YYYY-MM-DD
    axisFormat %b %y
    section Phase 10
    10a Core model and panel        :p10a, 2027-01-04, 3w
    10b Ring overlay                :p10b, after p10a, 3w
    10c Services                    :p10c, after p10b, 2w
    10d Time, events and migration  :p10d, after p10c, 4w
    10e Trade, regions and extras   :p10e, after p10d, 4w
```

**10a. Core model and panel.** `population.yaml` with starter profile, presets, diets, crops, rotations and tech tiers; coefficient resolution with sources; demand, supply, land and the farmers fixed point; land → population; explanation trees; the Calculators view with basic and advanced inputs; the note section; modifiers from the note and the profile.
*Done when:* opening Greyford (17,000) with the *High medieval* preset shows the land figures of [Appendix A](#appendix-a-greyford-worked-through) within 1 %, every number opens its formula, and adding `modifiers: [druidic-blessing]` to the note updates them at once.
*Status: built* (2026-12-21, see [PHASE10A.md](PHASE10A.md)). Modifier notes with `affects` and `stack: max` were left for later; a region's whole shape counts as usable land until 10b.

**10b. Ring overlay.** Circle rings with labels and walking limits; density mode; terrain-aware rings over the cost grid in a worker; shortfall display; neighbour contention; satellite village suggestions; the Population map tool and the "town here?" probe.
*Done when:* Greyford's rings draw in circle mode instantly and in terrain mode in under 150 ms, terrain rings stop at the sea and the Grey's banks stretch them, and keeping a suggested village opens the New note dialog filled in.

*Status: built* (2026-12-21, see [PHASE10B.md](PHASE10B.md)). The cost grid runs on the main thread (about 30–45 ms), so no worker; contention uses circles.

**10c. Services.** The service table and its editor; thresholds, scaling, `requires` queries, served populations; deterministic rounding; served-from links; who-lives-here; Create notes; Copy as Markdown.
*Done when:* Greyford lists its services with stable counts, a magic shop appears only where `magic >= 3`, and a village without a smith names Greyford as where it goes.

*Status: built* (2026-12-21, see [PHASE10C.md](PHASE10C.md)). `served: region` waits for settlement systems (§9); culture modifiers come from a `culture` link.

**10d. Time, events and migration.** *(Built: [PHASE10D.md](PHASE10D.md).)* Exponential, logistic and component models; fitting between dated values with hints; event effects from history notes and `affects`; flat and urban-graveyard migration; the Timeline tab and chart; Apply with preview.
*Done when:* Greyford's curve passes through its four dated values, the 1036–1039 fall is linked to the battle that explains it, and a plague note over Aldor shows its dip and recovery in every Aldor settlement.

**10e. Trade, regions and extras.** *(Built: [PHASE10E.md](PHASE10E.md).)* Import caps from locality, traced import sources over routes; modifier notes with `affects`; regional capacity, rank-size and spacing checks; gravity migration within a region; variance, food security and Monte Carlo; cohort model and species; Sankey, tornado, benchmark, pyramid and `wb-population` blocks.
*Done when:* Aldor's region view shows its capacity, a blockade of Port Salen visibly starves the inland towns that depend on it, and the Monte Carlo band narrows when a weather-magic modifier is added.

---

## 16. Testing

- **Core unit tests** for each stage against hand-worked numbers (Appendix A is a test), including the fixed point's edge cases (zero surplus, negative surplus, imports covering everything).
- **Property tests**: more yield never needs more land; more population never needs less; land → population → land returns the same area.
- **Determinism**: service counts and simulations are identical across runs and machines.
- **Explanation coverage**: every displayed number has an explanation node with a source.
- **Secrets**: the player view never receives a secret modifier, its name or its effect (extends the Phase 6 leak scan).
- **Performance**: land and services under 5 ms; terrain rings under 150 ms; a 1,000-year logistic run under 50 ms; a region of 200 settlements with migration under 1 s in a worker.

---

## Appendix A: Greyford, worked through

> This example uses a 365-day year. The sample world's Imperial Reckoning has 335 days, so the app shows less: about 220 kg of grain per person and 338 km² of arable.

Greyford has `population: 17000` in 1040 in the sample world. *High medieval* preset: 2,300 kcal a day, 80 % from grain, so **240 kg of grain per person per year**; wheat at 650 kg/ha gross, 160 kg/ha seed, 10 % losses, three-field rotation (two thirds cropped); farm families of 5 working 6 ha of arable each; pasture and meadow 0.5× arable; woodland 0.4 ha per person; built-up density 150 per ha; gardens 0.02 ha per town dweller.

**Net yield per hectare of arable:** (650 − 160) × 0.9 × 2/3 = **294 kg**.

**Town only:** 17,000 × 240 kg = 4,080 t of grain → 13,880 ha (**139 km²**) of arable.

**With its farmers:**

| Step | Value |
|---|---|
| Farm family harvest | 6 ha × 294 = 1,764 kg |
| Family's own need | 5 × 240 = 1,200 kg |
| Surplus per family | 564 kg, enough for 2.35 town dwellers |
| Farm families needed | 17,000 ÷ 2.35 ≈ 7,230 (about 36,200 people) |
| Total fed | about 53,200 |
| Urban share | 32 %: high for the period, so the panel hints that Greyford probably imports grain or that its farms are larger than 6 ha |

| Ring | Area | Outer radius (circles) |
|---|---|---|
| Core and gardens | 1.1 + 3.4 = 4.5 km² | 1.2 km |
| Arable | 434 km² | 11.8 km |
| Pasture and meadow | 217 km² | 14.4 km |
| Woodland | 213 km² | 16.6 km |

The arable ring reaches well past a 4–5 km walk, so the calculator suggests about a dozen satellite villages of 2,000–3,000 people.

**With a druidic blessing (yield ×1.5):** gross 975 kg/ha, seed still 160, so net per arable hectare is (975 − 160) × 0.9 × 2/3 = **489 kg**, 66 % more from a 50 % better harvest. Surplus per family rises to 1,734 kg (7.2 town dwellers), farm families fall to about 2,350, total fed to about 28,800, and the urban share rises to 59 %. Arable drops from 434 to **141 km²**, and the whole hinterland shrinks from a 16.6 km radius to **10.3 km**. The blessing doesn't just feed more people; it lets most of them leave the land, which is the kind of consequence the calculator should make easy to see.

## Appendix B: Property cheat sheet

```yaml
# On a settlement (all optional; any can be dated with @date)
population: 17000
crop: wheat                     # or crops: { wheat: 0.5, rye: 0.3, barley: 0.2 }
rotation: three-field
diet: northern-peasant          # or diet-mix: { northern-peasant: 0.9, noble: 0.1 }
tech: high-medieval
yield-mod: 1.2
modifiers: [druidic-blessing, heavy-plough]
imports: { grain: 0.2 }
exports: { wool: 0.3 }
migration: +40/yr
growth-model: logistic

# On a modifier note
type: modifier
provides-modifier: druidic-blessing
affects: "within 30 of [[Greyford]]"
fc-date: "0950"

# On a history note
type: plague
affects: "within [[Aldor]]"
pop-mortality: 0.25
pop-instant: 0
pop-migration-push: 1.0
```
