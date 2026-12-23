---
title: Worldbuilder — Geography, Localities and Distributions
status: draft
version: 0.2
date: 2026-12-15
tags: [design, worldbuilder, geography]
---

# Worldbuilder — Geography, Localities and Distributions

> **Companion to [DESIGN.md](DESIGN.md).** This document designs a proposed Phase 7. It adds three linked things to the map system:
> 1. An **inspector tool**: click anywhere on a map and the sidebar fills with what is true *at that spot* (terrain, biome, climate, geology, water, the plants and wildlife found there, resources, who rules it, what happened there).
> 2. **Distribution queries**: a note says *where* its subject is found as a query in its frontmatter (`found-in: "island and biome is jungle and within [[Thessan Isles]]"`), instead of having its range drawn by hand.
> 3. The **environment model** both of them need: a small, declared vocabulary of environmental attributes, filled in from notes and optional data layers. Map art stays decoration and is never read as data.
>
> [§9](#9-further-features-in-the-same-scope) adds features that grow out of the same model: range and thematic map layers, area statistics, encounter tables, seasons, terrain-aware travel times, and more.

---

## 1. Goals and principles

### 1.1 Goals

- **L1. Ask the map "what is here?"** One click gives a full, sourced description of a point at the current time cursor, in under 50 ms.
- **L2. Say where things are found, not draw it.** Plants, animals, monsters, resources, cultures and diseases describe their range with a query over the environment. The range follows the world as it changes: redraw a jungle and every jungle species moves with it.
- **L3. One vocabulary.** Terrain, biome, climate, geology and the rest are declared once per world, so the inspector, the queries, the map layers and the Consistency panel all speak the same terms.
- **L4. Every value has a source.** The inspector never shows a value without being able to say where it came from ("biome: jungle, from *Emberwood*"). Nothing is guessed silently.
- **L5. Works with what the user already has.** A world with only region shapes still gets a useful inspector. Extra data (elevation, rainfall) makes it richer but is never required.

### 1.2 Principles carried over from DESIGN.md

- **The vault is the database** (D2). Environmental facts live in notes, sidecar files and `_worldbuilder/` config. Derived values (distance to coast, an island's size, a species' computed range) are **computed and cached, never written** into notes.
- **Flat, Obsidian-editable properties** (D3, D10). A distribution query is a plain string (or a list of strings) in frontmatter. Obsidian and Dataview see ordinary text.
- **Time is a dimension** (G6). Zones have `fc-date` / `fc-end` and dated shapes, so the environment at a point is resolved at the time cursor. A forest burned in 1020 stops being forest in 1020, and the species that need forest leave with it.
- **Secrets stay secret** (G7). Secret zones, attributes and species never reach the player view.
- **Advisory, not blocking.** Unknown attribute values, empty ranges and overlapping zones are Consistency-panel warnings, never errors that stop work.

### 1.3 Non-goals

- A climate or ecology **simulation**. Worldbuilder records and derives from what the user declares; it doesn't run weather or population models. Simple rule-based derivation ([§4.6](#46-derived-attributes-rules)) is as far as it goes.
- Procedural world generation (terrain from noise, rivers from erosion). That stays on the "later" list in DESIGN.md §7.9.
- Real-world GIS accuracy. Spaces are flat (`CRS.Simple`); "latitude" is an optional world setting, not a projection.

---

## 2. Concepts and glossary

| Term | Meaning |
|---|---|
| **Locality** | Everything Worldbuilder knows about one point in one space at one time: attributes, containing zones and regions, nearby notes, distributions that match, local history. The inspector shows a locality. |
| **Environmental attribute** | A named, typed quality of a place: `terrain`, `biome`, `climate`, `geology`, `elevation`, `rainfall`, `water`… Declared in `_worldbuilder/environment.yaml`. |
| **Taxonomy** | An is-a tree for an enum attribute: `tropical-jungle` is a `jungle`, which is a `forest`. Queries can match a whole branch (`biome is forest`). |
| **Zone** | A note with an area `shape` that **provides** attributes to the points inside it (a biome area, a geological formation, a climate band, a lake). Regions can be zones too. |
| **Field** | A gridded numeric layer over a space (elevation, rainfall, temperature), from an image or a painted sidecar file. Optional. |
| **Derived attribute** | A value computed from others: by geometry (distance to coast, island size), by a rule ("elevation over 3000 → alpine"), or by inheritance from a parent space. |
| **Source** | Where a locality value came from: a zone note, a field, a rule, a derived measurement, a parent space, or a world default. |
| **Where-query** | A query whose subject is a *point* (a locality), not a note. Written in the same syntax family as the filter language (DESIGN.md §7.6). |
| **Distribution** | A note's `found-in` where-query (or queries), plus optional abundance, seasons and an explicit drawn range. Says where the note's subject can be found. |
| **Range** | The area of a space where a distribution holds at a given time: computed from the query, drawn on maps as a layer. |
| **Inspector** | The map tool that resolves a locality where you click and shows it in the sidebar. |

---

## 3. Where environmental data comes from

The inspector is only as good as its inputs. Worldbuilder reads four kinds of source, from most to least explicit. A world can use any mix; none is required. **Map art is not one of them** ([§3.1](#31-map-art-is-not-a-source)).

| # | Source | What it gives | Example | Already exists? |
|---|---|---|---|---|
| S1 | **Zone notes** (area shapes with environmental properties) | Any enum or number attribute, exact borders, history via dates and dated shapes | `Emberwood.md`: `type: biome`, `biome: tropical-jungle`, `shape: [[emberwood.geojson]]` | Shapes yes (Phase 4); "provides" is new |
| S2 | **Region notes** (political areas) | Containment ("in Aldor › The Marches"), ruler at T; optionally climate or other attributes if the user adds them | `Aldor.md` with `climate: temperate` | Yes |
| S3 | **Fields** | Continuous numbers: elevation, rainfall, temperature, magic density… | A 16-bit grayscale heightmap calibrated to the world's bounds | New |
| S4 | **Derived** | Distance to coast, river, road or any note; lake or sea; island size; latitude band; rule-based attributes; values inherited from a parent space | "On an island of 340 km²", "alpine (elevation 3,400)" | New |

### 3.1 Map art is not a source

DESIGN.md §7.9 draws a hard line: *art is decoration; features are facts*. This design keeps that line strictly. Nothing in a `*.art.json` file feeds a locality: not the land and water polygons, not terrain textures, rivers, roads or stamps. A forest painted on the map is not forest to the inspector until a note says so.

This keeps the environment in one kind of place (notes and fields), and stops two maps of one space from disagreeing. It also means repainting a map for looks never moves a species' range.

Art still helps with **authoring**, as a one-off copy:
- **Create zone from art shape**: select an art terrain area, coastline or river and create a zone note (a Biome, a Landmass, a Water body, a River) that uses a **copy** of its outline as the note's `shape`. This works the same way a drawn river can be promoted today. From then on the note is the fact, and later edits to the art don't change it.
- While drawing a zone, art outlines are offered as snap targets.

### 3.2 Zones

A zone is any note with an area `shape` whose schema declares that some of its fields **provide** environmental attributes:

```yaml
# _worldbuilder/types/biome.yaml
name: Biome
extends: zone
icon: leaf
color: "#4c9a5d"
fields:
  biome:     { type: enum, attribute: biome, provides: true }
  climate:   { type: enum, attribute: climate, provides: true }
  canopy:    { type: enum, values: [open, broken, closed] }   # ordinary field, not an attribute
map:
  area: { fill: "by biome", opacity: 0.25, layer: environment }
```

```markdown
---
type: biome
space: world
shape: "[[emberwood.geojson]]"
biome: tropical-jungle
climate: tropical
canopy: closed
fc-date: "0200"
fc-end: 1020-07          # burned in the Ember Fires
---
# Emberwood

Dense jungle on the southern Thessan isles...
```

- `provides: true` means "points inside my shape have this attribute value". `attribute:` names the vocabulary entry when the field key differs from it.
- Any type can provide attributes, including `region` (a region with `climate: temperate` gives every point in it a climate unless something more specific says otherwise).
- **Ad-hoc provision** without a schema: a note with a shape and keys prefixed `env-` (`env-geology: basalt`) provides them. This keeps quick sketching possible; the schema editor offers to turn them into proper fields.
- Zones follow the usual time rules: they exist between `fc-date` and `fc-end`, their shapes switch at `shape@date`, and their provided values can be temporal (`biome@1020-07: scorched`).
- **Line zones.** A note with a line shape can provide attributes within a buffer (`buffer: 2` in space units): a river valley, a fault line, a road corridor.

**Land, water and islands are zones too.** Since map art isn't read, the user says where land and water are with three starter types:

| Type | Gives | Notes |
|---|---|---|
| `landmass` | `land`, `landmass`, the coastline for `coast` and `coast-distance` | A continent or large land area. Optional `island: true` marks it as an island. |
| `island` | Everything `landmass` gives, plus `island`, `island-name`, `island-size` | Extends `landmass`. This is how a point becomes "on an island": **only** because the user said so. |
| `water-body` | `water`, plus `water-kind: sea | lake | river | marsh` | Seas, lakes, wide rivers. |

```markdown
---
type: island
space: world
shape: "[[isle-of-merrow.geojson]]"
part-of: "[[Thessan Isles]]"        # the region or archipelago it belongs to
---
# Isle of Merrow
```

A chain of islands is a region (`Thessan Isles`) containing several `island` notes. A region with a shape doesn't make its land an island; only `island` notes (or `island: true`) do. The quickest way to make these notes is **Create zone from art shape** on the art's coastline ([§3.1](#31-map-art-is-not-a-source)), which copies the outline once.

### 3.3 Fields

A field is a grid of numbers over (part of) a space. Fields are notes, so they can be linked, dated, secret and documented:

```markdown
---
type: field
space: world
field: elevation                       # attribute it provides (must be numeric)
data: "[[erathis-elevation.png]]"      # 16-bit grayscale PNG...
range: [-2000, 6200]                   # ...black and white map to these values
bounds: [[0, 0], [4000, 3000]]         # where the image sits in the space
---
# Elevation

Heightmap traced from the 1032 survey of Aldor.
```

- **Image fields** are the easy import path: a heightmap exported from any tool. The documented format is **16-bit grayscale PNG** (65,536 levels: about 12 cm steps over an 8 km range). Values are sampled bilinearly.
- 8-bit images are still read, but give only 256 levels, which shows as visible terraces in elevation (about 30 m steps over 8 km). Importing one shows a warning, and the Consistency panel lists 8-bit fields.
- **Painted fields** use a sidecar `*.field.json` (format below) edited with new **field brushes** in the map editor: *raise*, *lower*, *set*, *smooth*, *noise*. This fits the vector-first stance of D13: the grid is data, not painting, and is drawn as a contour or color ramp overlay.
- A field can be **sparse**: only cells that were painted have values; elsewhere the attribute is unknown.
- Dated fields use temporal keys (`data@1100: "[[erathis-elevation-after-quake.png]]"`).

```json
{
  "format": "worldbuilder-field/1",
  "space": "world",
  "field": "rainfall",
  "origin": [0, 0],
  "cell": 25,
  "size": [160, 120],
  "nodata": null,
  "rows": [
    "AAAAAAAAAAAAAAAAAAAAAAAA…",
    "…"
  ],
  "encoding": "u16-base64",
  "range": [0, 4000]
}
```

One row per line keeps diffs readable (the same rule as DESIGN.md §4.8). The encoding is compact because a 160 × 120 grid as plain JSON numbers would be several hundred kilobytes.

### 3.4 Derived geometry

Computed from note shapes and fields (never from map art), cached per space and per "geometry version" (the set of shapes in force at T):

| Derived value | How |
|---|---|
| `land` / `water` | Land: inside a **landmass zone** (type `landmass`, or `island`, which extends it). Water: inside a **water-body zone** (`sea`, `lake`, `river` area). With an elevation field and `sea-level` set for the space, points with no zone fall back to elevation above or below sea level. Otherwise the space's `surface` default applies (`land`, `water` or unknown). |
| `coast-distance` | Distance to the nearest edge of a landmass zone. Negative offshore. |
| `island` | **Only when marked by the user**: the point is inside a note of type `island`, or a landmass note with `island: true`. Worldbuilder never decides from size or shape that land is an island. Gives `island-name`; `island-size` is that note's shape area. |
| `landmass` | The landmass or island note the point is in ("Mainland" is just a landmass note the user named so). |
| `lake` / `sea` | From the `water-kind` of the water-body zone (`sea`, `lake`, `river`, `marsh`). Not guessed from geometry. |
| `river-distance`, `road-distance` | Distance to the nearest note with a line or area shape of type `river` / `route` (or a type that extends them). Art rivers and roads don't count. |
| `distance to a note` | On demand, for `within N of [[X]]` queries: distance to X's point or shape at T. |
| `latitude` | Optional: with `equator: 1500` and `pole-distance: 2800` in the space's config, `latitude = (y − equator) / pole-distance × 90`. Gives a rough climate band for worlds that want one. |
| `cell` | The grid cell label (`0412`) when the map has a hex or square grid. |
| `parent locality` | For a nested space (Varn City), the locality of its anchor point in the parent space, for inherited attributes ([§4.5](#45-nested-spaces-inheritance)). |

---

## 4. The environment model

### 4.1 The vocabulary file

`_worldbuilder/environment.yaml` declares the attributes a world uses. A new world gets a starter file; worlds without one get the starter defaults in memory, so the feature works with no setup.

```yaml
# _worldbuilder/environment.yaml
attributes:
  terrain:
    type: enum
    values:
      flat: [plains, farmland, steppe]
      rough: [hills, badlands]
      mountains: [mountains, high-mountains]
      wet: [marsh, swamp, bog]
      ice: [glacier, tundra]
      sand: [desert, dunes]
    sources: [zones, rules]                   # order to try; default: zones, fields, rules
  biome:
    type: enum
    values:
      forest:
        jungle: [tropical-jungle, cloud-forest]
        temperate-forest: [broadleaf, mixed]
        taiga: []
      grassland: [savanna, prairie, steppe-grass]
      desert-biome: [hot-desert, cold-desert]
      wetland: [mangrove, fen]
      alpine: []
      ocean: [reef, kelp-forest, deep-sea]
  climate:
    type: enum
    values: [tropical, arid, temperate, continental, polar, highland]
    order: [tropical, arid, temperate, continental, polar]    # allows climate > temperate
  geology:
    type: enum
    values:
      igneous: [basalt, granite, obsidian]
      sedimentary: [limestone, sandstone, chalk, shale]
      metamorphic: [marble, slate]
    multi: true                                # a point can have several (bedrock + deposits)
  elevation:  { type: number, unit: m }
  rainfall:   { type: number, unit: mm/yr }
  magic:      { type: number, range: [0, 10], secret: true }   # GM-only attribute

combine-default: most-specific
coast-width: 5                                 # "coast" means within 5 km of the shoreline
abundance: [abundant, common, uncommon, rare, very-rare]
defaults:                                      # world-wide fallbacks, lowest priority
  climate: temperate
```

- **Taxonomies** are nested maps and lists. Every node is a valid value, so a zone can say `biome: jungle` when it doesn't want to be more precise, and `biome is forest` matches it.
- `order` makes an enum comparable (`climate >= temperate`).
- `multi: true` attributes collect every value from every source instead of picking one.
- `secret: true` attributes are GM-only everywhere.
- Unknown values written in notes are kept and shown, with a Consistency warning ("*bogg* isn't a known terrain; did you mean *bog*?").
- A **vocabulary editor** sits next to the schema editor: a tree editor for taxonomies, with counts of how many zones and queries use each value, and safe renames (renaming `marsh` → `fen` rewrites the zone notes and the where-queries that use it, as one undoable operation with a preview, DESIGN.md §13).

### 4.2 Resolving a locality

```mermaid
flowchart LR
    P["Point P in space S at time T"] --> Z["Zones containing P, alive at T (spatial index)"]
    P --> F["Fields sampled at P"]
    P --> G["Derived geometry (coast, distances, island size)"]
    P --> PS["Parent-space locality (nested spaces)"]
    Z & F & G & PS --> C["Combine per attribute (precedence + combine rule)"]
    C --> R["Rules fill in derived attributes"]
    R --> D["Defaults for anything still unknown"]
    D --> L["Locality: attributes + sources + zones + regions"]
    L --> Q["Distributions tested against L"]
    L --> N["Nearby notes, routes, local history"]
```

### 4.3 Precedence and combining

For each attribute, candidate values come from the sources in its `sources` order. Within the zone source, several zones may overlap. The attribute's **combine rule** decides:

| Combine rule | Behavior | Typical for |
|---|---|---|
| `most-specific` (default) | The **smallest** containing zone wins; ties broken by `priority`, then by the more specific taxonomy value, then by name. | biome, terrain, climate |
| `priority` | Highest `zone-priority` property wins. | Hand-tuned overlaps |
| `all` | Every value is kept (for `multi` attributes). | geology, hazards |
| `max` / `min` / `mean` | Numeric combination. | magic, danger level |
| `first-source` | The first source in `sources` that has any value wins outright. | elevation (painted field over imported heightmap) |

A zone note can override for itself with `zone-priority: 10`. The inspector shows the **winner and the losers** ("biome: tropical-jungle from *Emberwood*; also *Thessan Isles* says forest"), so overlaps are visible rather than hidden.

### 4.4 Sources on every value

Each resolved value carries its provenance:

```ts
interface AttrValue {
  value: string | number | string[];
  source:
    | { kind: "zone"; note: string; field: string }
    | { kind: "field"; note: string }
    | { kind: "rule"; rule: string; from: string[] }
    | { kind: "derived"; what: string }
    | { kind: "parent"; space: string }
    | { kind: "default" };
  others?: AttrValue[];        // overridden candidates, for the "also says" line
  secret?: boolean;
}
```

### 4.5 Nested spaces: inheritance

A click on the *Varn City* map (space `varn`, metres) should still know Varn's climate. Attributes marked `inherit: true` (the default for enums; `false` for distances and fields, which don't make sense across scales) take the parent space's locality at the child's **anchor point** when the child space has no value of its own. A district zone in the city can still override them (a walled garden with `biome: broadleaf`). Inheritance chains upward (drowned-lantern → varn → world).

### 4.6 Derived attributes: rules

Rules fill in attributes from others, using the where-query language ([§6](#6-the-where-query-language)). They run after the raw sources, in order, and only set an attribute that is still unknown unless `override: true`.

```yaml
# _worldbuilder/environment.yaml (continued)
rules:
  - name: Alpine above the treeline
    when: "elevation >= 3000"
    set: { biome: alpine, terrain: high-mountains }
    override: true
  - name: Hills by elevation
    when: "elevation >= 400 and elevation < 1500 and land"
    set: { terrain: hills }
  - name: Wet lowland
    when: "elevation < 50 and within 10 of river"
    set: { terrain: marsh }
  - name: Climate by latitude
    when: "abs(latitude) > 60"
    set: { climate: polar }
  - name: Whittaker biomes
    table:                                 # a lookup table instead of many rules
      x: rainfall                          # columns: ≤ 250, ≤ 1000, ≤ 2000, > 2000
      y: climate
      breaks: [250, 1000, 2000]
      cells:
        tropical:   [hot-desert, savanna, broadleaf, tropical-jungle]
        temperate:  [cold-desert, prairie, mixed, broadleaf]
        polar:      [cold-desert, steppe-grass, taiga, taiga]
      set: biome
```

- Rules make a world with only a heightmap and a rainfall field produce a full biome and terrain map, with no zones drawn at all.
- Rules may not depend on distributions, and cycles between rules are detected and reported (each rule can only read attributes set by sources or by earlier rules).
- The inspector names the rule that set a value; the rule list in the vocabulary editor shows how many points (by sampling) each rule fires on, which makes a dead rule easy to spot.

---

## 5. The inspector tool

### 5.1 Using it

- **Toolbar button** "Inspect" (icon: magnifier over a leaf) and shortcut **`I`**, alongside Measure (`M`). Like other tools, while it is active right-click no longer creates notes (`MapView` already has this rule for tools).
- **Click** a point: a pin drops there, and the right sidebar switches to the **Locality panel** for that point. The note that was open is one click away (a back arrow at the top of the panel).
- **Click again** elsewhere: the panel updates. **Shift-click** pins a second point and opens the **compare** view ([§9.4](#94-compare-two-points)).
- **Drag** (lasso or box): inspect an **area** instead of a point ([§9.3](#93-area-inspection-and-statistics)).
- **Hover preview** (setting, off by default): a small tooltip with the top line (terrain · biome · climate · region) follows the cursor, throttled to 30 Hz.
- **Time.** The locality is resolved at the map's time cursor and updates live while scrubbing, so the user can pin a point and watch it change through the centuries.
- **Esc** clears the pin; `I` again leaves the tool.
- **Clicking a marker** while the tool is active inspects the marker's location and shows the note's title at the top, with "Open note" (a note's own locality, see [§9.6](#96-locality-of-notes)).
- **Pinned localities**: the pin can be kept ("Keep pin") as a session-only list in the panel, or saved as a **sketch pin** (DESIGN.md §7.8) in the map note's `wb-pins` block, so a GM can bookmark "the camp site" without making a note.

### 5.2 The Locality panel

```text
┌──────────────────────────────────────────────┐
│ ◀ Varn     LOCALITY                 📌  ⋯     │
│ 3,281 · 1,342 km  · hex 6526                 │
│ 18 km SE of Thessa · 12 Frostmere 1040 AE    │
├──────────────────────────────────────────────┤
│ ▾ PLACE                                      │
│   Thessan Isles › Isle of Merrow (island)    │
│   Ruled by Doge Merrow (since 1039)          │
│   Island · 340 km² · 3 km from the coast     │
├──────────────────────────────────────────────┤
│ ▾ LAND                                       │
│   Terrain    hills          ⓘ rule: Hills    │
│   Biome      tropical-jungle ⓘ Emberwood     │
│              also: forest (Thessan Isles)    │
│   Climate    tropical       ⓘ Emberwood      │
│   Elevation  420 m          ⓘ Elevation      │
│   Rainfall   2,300 mm/yr    ⓘ Rainfall       │
│   Geology    basalt, limestone               │
│   Water      river 1.2 km · coast 3 km       │
├──────────────────────────────────────────────┤
│ ▾ LIFE (7)                     [Show ranges] │
│   Plants   🌿 Emberleaf          common      │
│            🌿 Ghost orchid       rare · wet  │
│   Animals  🐾 Isle macaque       common      │
│            🐾 Red-crested lory   uncommon    │
│   Monsters 🐉 Reef wyrm          rare · coast│
│   Fungi    🍄 Lantern cap        rare        │
├──────────────────────────────────────────────┤
│ ▸ RESOURCES (2)   ▸ HAZARDS (1)              │
│ ▸ NEARBY (5)      ▸ HISTORY HERE (4)         │
├──────────────────────────────────────────────┤
│ [New note here ▾] [Copy as query] [Encounter]│
└──────────────────────────────────────────────┘
```

Sections, each collapsible, with their open/closed state remembered per world:

| Section | Contents |
|---|---|
| **Header** | Coordinates in space units, grid cell, the nearest named place with distance and compass direction ("18 km SE of Thessa"), the date. |
| **Place** | The chain of containing regions (smallest first, linked), the ruler or owner at T (from the region's temporal `ruler`), landmass or island name and size, distance to the coast. |
| **Land** | Every attribute in the vocabulary that has a value, grouped as the vocabulary orders them. Each value has an ⓘ with its source; hovering it **outlines the contributing zone** on the map. Unknown attributes are hidden by default ("Show unknown" toggle lists them with "Add data here ▸" shortcuts). |
| **Life** | Notes whose distribution matches here ([§7](#7-distributions)), grouped by a category property (`kind: plant | animal | monster | fungus`, configurable), sorted by abundance. A small qualifier shows the clause that matched ("wet", "coast", "summer"). Clicking opens the note; "Show ranges" draws their ranges on the map. |
| **Resources** | Same, for resource-like types (ores, timber, salt, herbs as trade goods). |
| **Hazards** | Same, for hazard types, plus `multi` hazard attributes provided by zones (avalanche zone, volcanic). |
| **Nearby** | Placed notes within a radius (default: 5% of the visible map width, adjustable), with distance and direction; routes passing nearby ("The Salt Road, 2 km N"). |
| **History here** | History notes located at or near the point, battles whose site or battlefield extent contains it, and **ownership over time** at this exact point (sampled from the dated shapes of regions: "Aldor 0562–1039 → Thessan Isles 1039–"), each with a "go to date" link. |
| **Notes** | Optional free text: if a sketch pin exists here, its text. |

Actions at the bottom:

- **New note here ▾** — the usual "new note here", with template variables `{{biome}}`, `{{terrain}}`, `{{climate}}` and any other attribute filled from the locality ([§9.8](#98-templates-and-new-notes)).
- **Copy as query** — builds a where-query from this locality (`island and biome is jungle and within [[Thessan Isles]]`), with checkboxes for which attributes to include, ready to paste into a `found-in`. This is the fastest way to write a distribution.
- **Encounter** — rolls on the encounter tables that apply here ([§9.5](#95-encounter-tables)). GM only.
- **⋯** — Copy coordinates, Send to player view, Save as sketch pin, Inspect parent space (for nested maps).

### 5.3 Empty and partial worlds

A world with no zones or fields (only map art, say) still gets a useful panel: header, regions, nearby notes and local history. Each empty section shows one short line with an action ("No biome data here. **Draw a biome area** · **Create zone from art shape** · **Set up environment**"), never a wall of "unknown". Since the art isn't read, a painted forest with no zone shows "No biome data here", and the panel offers to turn the art area under the pin into a Biome note.

### 5.4 Player view and secrets

- In the player view and in "preview as player", the inspector drops secret zones (and the values they provide), secret attributes (`magic` above), secret fields, and secret distribution notes, then re-resolves. A value that was only known from a secret source becomes unknown, so nothing leaks by its absence pattern ("biome: (hidden)" is never shown).
- Values revealed by session (`revealed-in`) follow the usual rule.
- The GM can **send a locality** to the player window ("this is what you see around you"), which shows a player-safe card over their map.
- The Encounter action is never shown to players.

---

## 6. The where-query language

Where-queries reuse the filter language's parser, operators and look (DESIGN.md §7.6, `packages/core/src/query.ts`): `and`, `or`, `not`, parentheses, `in (…)`, comparisons, links in `[[…]]`. Only the **subject** changes: a filter query tests a note; a where-query tests a locality.

### 6.1 Terms

| Term | Meaning | Example |
|---|---|---|
| `attr = value`, `!=`, `in (…)` | Attribute equals a value (exact). | `climate = tropical` |
| `attr is value` | Attribute is the value **or below it** in the taxonomy. | `biome is forest` |
| `attr <, <=, >, >= n` | Numeric comparison, or ordered-enum comparison. | `elevation > 2000`, `climate >= temperate` |
| `has attr` | Attribute is known here. | `has rainfall` |
| `land`, `water`, `sea`, `lake`, `coast`, `island`, `mainland` | Flags from landmass, island and water-body zones ([§3.2](#32-zones)). `island` is true only inside a note the user marked as an island; `mainland` is land that isn't. `coast` uses `coast-width`. | `island and coast` |
| `everywhere` | The whole world the main map is in, with the maps inside it. Maps of other planes aren't part of it. | `everywhere` |
| `river`, `road` | Within the default corridor width of a river or route note. | `river` |
| `within [[X]]` | Inside X's shape at T (same meaning as in filters). | `within [[Thessan Isles]]` |
| `within N of [[X]]` | Within distance N (space units, or with a unit suffix `40km` checked against the space) of X's point or shape. | `within 40 of [[Mount Ember]]` |
| `within N of coast / river / road / water` | Distance to derived features. | `within 2 of river` |
| `within N of any <filter>` | Within N of any note matching a **note filter**, evaluated at T. | `within 30 of any (type = city and population > 5000)` |
| `on [[X]]` | On a line feature (within its width or `buffer`). | `on [[The Salt Road]]` |
| `island-size < n`, `landmass = [[X]]` | Area of the island note's shape; the landmass or island note the point is in. | `island-size < 500` |
| `space = id` | Only in this space (for distributions that span nested spaces). | `space = varn` |
| `cell in (0412, 0413)` | Grid cells. | |
| `season in (…)`, `month = …` | Time of year at T, from the calendar ([§9.7](#97-seasons-and-time-of-year)). | `season in (summer, autumn)` |
| `range [[Y]]` | Inside Y's distribution range (one species depends on another). | `range [[Isle macaque]] and within 10 of coast` |
| `ruled-by [[F]]` | The containing region's ruler at T is F (or links to F). | `ruled-by [[Kingdom of Aldor]]` |
| `"text"` | Not allowed: where-queries have no free-text search (it has no meaning for a point). Reported as an error. | |

Time terms from the filter language (`active`, `between`, `during`) don't apply to points and are errors; the whole query is evaluated **at the time cursor**, and changes over time come from the data (dated zones, temporal `found-in`).

### 6.2 Grammar notes

- Juxtaposition means `and`, as in filters: `island coast biome is jungle`.
- Values with spaces or odd characters are quoted: `geology = "red sandstone"`.
- Attribute names are checked against the vocabulary as the user types; unknown names are errors, unknown **values** are warnings (they may be planned).
- The parser is shared with `compileQuery`; the term table is supplied by the subject type, so the code adds a second term set rather than a second language.

### 6.3 Using where-queries in note filters

Two bridges let ordinary filters (map, explorer, table, timeline) use the environment:

- **`here(…)`** tests a where-query at a note's location (its coords, or its `at` target's coords; for area notes, its label point): `type = village and here(biome is wetland)` finds villages in wetlands.
- **`in-range [[Y]]`** finds notes located inside Y's range: `type = city and in-range [[Grey plague rat]]`.

Both are time-aware like the rest of the filter language.

---

## 7. Distributions

### 7.1 Writing a distribution

Any note can say where its subject is found with `found-in`:

```markdown
---
type: species
kind: plant
found-in: "island and biome is jungle and within [[Thessan Isles]]"
abundance: common
---
# Emberleaf

A broad red leaf that smoulders when crushed...
```

Several places, each with its own abundance, use a **list**; the optional bracketed prefix sets the abundance for that clause:

```yaml
found-in:
  - "island and biome is jungle and within [[Thessan Isles]]"
  - "[rare] biome = mangrove and climate = tropical"
  - "[very-rare] within 20 of [[Mount Ember]] and elevation > 800"
abundance: common            # for clauses without a prefix (default: common)
seasons: [spring, summer]    # optional: only found in these seasons
```

- Each list item is an independent clause; the note matches a locality if **any** clause matches. The best abundance among matching clauses is shown.
- `not-found-in` (string or list) removes areas from the range: `not-found-in: "within [[Aldor]]"`, which reads better than threading `and not` through every clause.
- **Temporal** like any property: `found-in@1100: "…"` (introduced to the mainland in 1100), `found-in@1300: ""` (extinct). The note's own `fc-date` / `fc-end` also apply: a species note with `fc-end: 1200` is found nowhere after 1200.
- **Explicit ranges still work.** If the note also has an area `shape` (or a `range` key linking a `.geojson`), that area is unioned with the query's range. Use it for the odd case a query can't express ("only in this valley"), or start with a drawn range and replace it with a query later.
- **Sightings.** A `seen-at` list of place links (or coords in a sidecar) adds point records shown as dots on the range layer; it doesn't widen the range. Useful for rare creatures.

The key `found-in` is configurable (like the other reserved keys in `config.yaml`). Schemas declare it with a new field type, **`where`**:

```yaml
# _worldbuilder/types/species.yaml
name: Species
icon: paw
fields:
  kind:      { type: enum, values: [plant, animal, monster, fungus, people] }
  found-in:  { type: where, multiple: true }
  not-found-in: { type: where, multiple: true }
  abundance: { type: enum, values-from: abundance }      # the vocabulary's abundance list
  seasons:   { type: enum, values-from: seasons, multiple: true }
locality:
  section: life                  # which inspector section lists this type
  group-by: kind                 # sub-groups inside the section
```

Any type can use a `where` field, so the same mechanism covers **resources** (iron ore found in metamorphic hills), **monsters**, **peoples and cultures** (where a language is spoken), **diseases**, **weather phenomena** (fog banks on cold coasts), **magic** (ley sites), and **encounter table entries** ([§9.5](#95-encounter-tables)).

### 7.2 Editing a distribution

- In the properties form, a `where` field is a **query editor**: syntax highlighting, completion for attribute names, taxonomy values and note links, inline errors, and a live **mini-map preview** of the range at the time cursor beside it.
- "**Pick from map**": switches to the inspector; each click adds a clause built from the clicked locality (the same as *Copy as query*), with checkboxes to keep only the attributes that matter.
- "**Show range**" opens the main map with the range layer for this note.
- The form shows the range's **size** and **which regions it touches** ("1,240 km² · Thessan Isles 92%, Coral Reach 8%"), which helps catch a query that is far too wide or empty.

### 7.3 Computing ranges

A range is the set of points where the distribution holds. Two evaluation modes share one compiled query:

**Point test** (inspector, `here(…)`): evaluate the predicate against a resolved locality. Cheap: a locality is resolved once and all distributions (hundreds) are tested against it. Distance terms are computed lazily and memoised per locality.

**Area compute** (range layer, previews, statistics): the query is compiled to a **geometry plan**:

| Query part | Becomes |
|---|---|
| `within [[X]]` | X's polygon at T |
| `attr = v` / `attr is v` where `attr` comes only from zones | Union of the zones providing matching values, minus higher-precedence zones that say otherwise |
| `within N of …` | Buffer of the target geometry |
| `island`, `coast`, `land`… | Precomputed derived polygons per space |
| `and` / `or` / `not` | Intersection / union / difference (from the space extent), with the existing `polygon-clipping` operations in `geometry.ts` |
| Anything depending on **fields or rules** | A **sampled** predicate |

When a plan has sampled parts, Worldbuilder samples them on a grid **only inside the bounding box of the exact parts** (a jungle-on-islands query never samples open ocean), then traces the result into polygons with marching squares and smooths it. The grid resolution follows the map zoom (coarse when zoomed out, refined when zoomed in), so a range is accurate where the user is looking.

**Caching.** Ranges change only when their inputs change: zone shapes switch at dated versions, fields at their dates. Each range is cached per (query hash, space, **time interval** between input change points, data revision). Scrubbing through years where nothing relevant changes costs nothing.

**Dependencies.** `range [[Y]]` and `within N of any …` create dependencies between distributions and notes. The dependency graph is tracked so editing one zone recomputes only the ranges that use it; cycles (`A` in range of `B` in range of `A`) are reported in the Consistency panel and evaluate as empty.

### 7.4 Distributions and spaces

A where-query is evaluated in whichever space it's asked about. A clause can pin itself to a space (`space = world and …`); clauses without one apply in every space where their terms make sense. Through inheritance ([§4.5](#45-nested-spaces-inheritance)) a jungle species is found in a city map whose anchor sits in jungle, unless the city defines its own zones.

---

## 8. Data model and core interfaces

### 8.1 New and changed files

| File | Owner | Contents |
|---|---|---|
| `_worldbuilder/environment.yaml` | world | Attribute vocabulary, taxonomies, combine rules, defaults, rules |
| `*.field.json` | a `field` note | Gridded numeric data (painted fields) |
| `*.png` (grayscale) | a `field` note | Image fields |
| `_worldbuilder/types/*.yaml` | world | New starter types: `zone`, `biome`, `geology`, `climate-zone`, `landmass`, `island`, `water-body`, `field`, `resource`, `hazard`, `encounter-table`; `species` gains `kind` and `found-in` |
| `config.yaml` | world | Per space: optional `surface` default, `sea-level`, `equator` / `pole-distance`; reserved key names for `found-in` / `not-found-in` |

### 8.2 Schema additions

- Field type **`where`** (a where-query string, or a list with `multiple: true`).
- Field options **`attribute`** and **`provides`** (the field feeds the vocabulary attribute).
- Field option **`values-from`** (enum values from a vocabulary list: an attribute's taxonomy, `abundance`, `seasons`).
- Schema block **`locality`**: which inspector section lists notes of this type, and how they are grouped.

### 8.3 Core interfaces (sketch)

```ts
interface EnvironmentVocabulary {
  attributes: Map<string, AttributeDef>;
  isA(attr: string, value: string, ancestor: string): boolean;
  compare(attr: string, a: string, b: string): number | undefined;   // ordered enums
  rules: Rule[];
}

interface Locality {
  space: string;
  at: Pt;
  time: number | null;                       // world day, null = timeless
  attrs: Map<string, AttrValue>;
  zones: { note: string; provides: string[] }[];
  regions: string[];                         // containing region notes, smallest first
  derived: DerivedLazy;                      // coast distance, island size, distances to notes (lazy)
  parent?: Locality;                         // anchor locality in the parent space
}

interface LocalityResolver {
  at(space: string, p: Pt, t: number | null, opts?: { player?: boolean }): Locality;
  area(space: string, poly: MultiPoly, t: number | null, opts?: { resolution?: number }): AreaStats;
}

type WhereQuery =
  | { ok: true; test(l: Locality): boolean; plan: GeometryPlan; deps: Deps; terms: string[] }
  | { ok: false; error: string; at: number };

function compileWhere(src: string, ctx: WhereContext): WhereQuery;

interface Distribution {
  note: string;
  clauses: { query: WhereQuery; abundance: string; src: string }[];
  exclude: WhereQuery[];
  seasons?: string[];
  explicit?: MultiPoly;                      // drawn range, if any
}

interface DistributionIndex {
  matching(l: Locality): { note: string; abundance: string; clause: string }[];
  range(note: string, space: string, t: number | null, zoom: number): Promise<MultiPoly>;
  invalidate(change: VaultChange): void;
}
```

`LocalityResolver.at` and `WhereQuery.test` are **pure** given the index state, like `Playback.stateAt` (DESIGN.md §11.3), so the same code serves the inspector, previews, exports and tests. Range computation runs in a **web worker** so the map stays responsive.

### 8.4 Indexes

- **Zone R-tree per space** over zone and region shape bounding boxes (the index already has place R-trees, DESIGN.md §5.2), filtered by existence at T.
- **Land and water**: the union of landmass zones and of water-body zones per space at T, precomputed when one of those notes changes, for fast `land`, `coast` and `coast-distance`. Map art is not indexed for this.
- **Field tiles**: fields decoded once into typed arrays.
- **Distribution index**: compiled queries grouped by the attributes they test, so a locality only runs queries that could possibly match (a locality with no `biome` skips every `biome is …` clause quickly).

### 8.5 Performance targets

| Measure | Target |
|---|---|
| Click → Locality panel filled (10,000 notes, 300 zones, 500 distributions) | < 50 ms |
| Hover preview update | < 8 ms |
| Range of one distribution, first compute, world map | < 300 ms (worker) |
| Range from cache when scrubbing | < 1 ms |
| Biodiversity (richness) layer for the visible area, 500 distributions | < 2 s, progressive |
| Re-resolve after editing one zone shape | < 100 ms for the open inspector |

---

## 9. Further features in the same scope

These grow out of the locality model and the where-query language. Each is sized so it can ship independently after the core ([§11](#11-phasing)).

### 9.1 Range layers

- A **Ranges** layer group on every map: pick one or more distribution notes and see their ranges as hatched or tinted areas, with sightings as dots. Colors per note, legend included.
- "Show ranges" from the inspector's Life section draws every species found at the pin.
- Ranges follow the time cursor: play the time bar and watch a species spread to the mainland after its `found-in@1100`, or vanish when its jungle burns.

### 9.2 Thematic map layers

Color any map **by an attribute**: a biome map, a climate map, a geology map, an elevation ramp with contour lines, a rainfall map. These are generated from the locality model (zones drawn directly, sampled attributes rendered as tiles), not drawn by hand, so they stay in sync with the data.

- Choose the attribute and palette in the layers panel; taxonomy branches can be collapsed (`forest` as one color, or every sub-biome separately).
- **Species richness** ("biodiversity") heat map: how many distributions of a type match at each point. Also "where are the most monsters" for a GM.
- **Data coverage** overlay: where an attribute is unknown, to show what still needs filling in.
- Exportable through the existing SVG/PNG map export, player-safe like every export.

### 9.3 Area inspection and statistics

Drag a lasso or box with the inspector, or choose "Inspect area" on any region or zone note:

- **Composition**: percentages by terrain, biome, climate ("Aldor: 41% farmland, 27% temperate forest, 18% hills, 9% marsh, 5% water").
- **Ranges**: which distributions occur in the area and over what share of it.
- **Numbers**: area, coastline length, min/mean/max elevation, mean rainfall.
- **Notes inside**: settlements, landmarks, with totals of numeric properties (total population of settlements in the area at T).

The same breakdown shows as an "Environment" section on region notes.

### 9.4 Compare two points

Shift-click a second point: the panel shows both localities side by side with differences highlighted, plus the straight-line distance and, if routes exist, travel time ([§9.9](#99-terrain-aware-travel)). Useful for "how different is the coast from the highlands two days' walk inland".

### 9.5 Encounter tables

An `encounter-table` note lists weighted entries, each with an optional where-query, time-of-day and season:

```markdown
---
type: encounter-table
applies: "within [[Thessan Isles]] and land"      # where the table is used
die: d100
---
# Thessan jungle encounters

| Weight | Encounter                 | Where                      | When      |
|-------:|---------------------------|----------------------------|-----------|
| 30     | [[Isle macaque]] troop    |                            | day       |
| 15     | [[Reef wyrm]] basking     | `coast`                    | day       |
| 10     | Smugglers from [[Smugglers' Cove]] | `within 30 of [[Smugglers' Cove]]` | night |
| 5      | [[Lantern cap]] glow      | `biome is jungle`          | night     |
```

- The table is a normal Markdown table in the body, so it reads fine in Obsidian; Worldbuilder parses tables in `encounter-table` notes.
- Entries can also come **automatically from distributions**: "Include local wildlife" adds every matching species weighted by abundance (common 10, uncommon 4, rare 1, configurable).
- The inspector's **Encounter** button picks the tables that apply at the pin, filters entries by their where-query, time of day and season at the cursor, and rolls. The result shows with a link to the entry and a "reroll". A roll log stays for the session (not written to the vault unless the GM clicks "Add to session note", which appends a line to the current session note).
- GM only; never shown in the player view.

### 9.6 Locality of notes

Every placed note gets an **Environment** section in its side panel: the locality at its location (for area notes, the area statistics of [§9.3](#93-area-inspection-and-statistics)). A city note shows what grows and lives around it, the terrain it sits on, and its resources. A **radius** setting per type ("for a city, look 20 km around") turns this into "what is within a day's reach", including resources that a settlement could plausibly trade.

### 9.7 Seasons and time of year

- Calendars gain optional **seasons** (`seasons:` in the calendar YAML: names with start month and day, optionally per hemisphere via `latitude`). Months can also carry a season directly.
- Where-queries can use `season` and `month`; distributions can list `seasons`. Migratory animals are a distribution per season:
  ```yaml
  found-in:
    - "season in (spring, summer) and biome is tundra"
    - "season in (autumn, winter) and climate = temperate and within 20 of coast"
  ```
- Zones can provide different values by season with a nested **`seasonal`** block (decided, [§13](#13-resolved-questions)). The `key@…` suffix can't be used for this, because it already means a date.
  ```yaml
  type: biome
  shape: "[[northmoor.geojson]]"
  biome: prairie
  terrain: plains
  seasonal:
    winter: { terrain: ice, biome: tundra }
    spring: { terrain: marsh }
  ```
  - Keys inside a season replace the zone's plain values while that season is in force at the time cursor; keys not listed keep their plain value.
  - Season names must match the calendar's seasons; unknown names are a Consistency warning.
  - Seasonal values combine with dated values: `seasonal` gives the yearly pattern, `key@date` changes the base value over the years. A dated `seasonal@1100` block replaces the whole pattern from 1100.
  - This is the one nested object in the design. Obsidian's Properties panel can't edit it (it shows it as raw JSON), so Worldbuilder's properties form gives it a small table editor (season × attribute), and Worldbuilder writes it in block style so it reads cleanly in Obsidian's source view.
- The inspector header shows the season at the cursor, and the Land section shows the **typical weather** for the season when the climate zone note has a `weather` table (a simple per-season text table in the zone's body or properties).

### 9.8 Templates and new notes

- New template variables: any vocabulary attribute (`{{biome}}`, `{{terrain}}`, `{{climate}}`, `{{elevation}}`), plus `{{landmass}}`, `{{nearest}}` (nearest named place), `{{direction-from-nearest}}`.
- "New note here" from the inspector pre-fills `region` from the smallest containing region (DESIGN.md §5.6 already does this for markers) and suggests a type from the locality (a peak in high mountains suggests *Landmark*).
- **Describe this place**: a generated, template-based paragraph from the locality ("A hilly, tropical jungle on the Isle of Merrow, 3 km from the coast, where Emberleaf grows and macaques are common."), inserted into a new note's body. Template text only, from a per-world Markdown template with variables, so it's predictable and editable. (An opt-in AI writer is on DESIGN.md's later list and could plug in here.)

### 9.9 Terrain-aware travel

The Measure tool (DESIGN.md §7.3) gains travel time **through terrain**:

- Each terrain or biome value can have a **movement cost** per travel mode in `environment.yaml` (`hills: { walk: 1.5, horse: 2 }`, `swamp: { walk: 3, horse: impassable }`, roads `0.5`).
- A measured path is sampled every few units; travel time sums cost × distance. The result shows a breakdown ("4 days: 1 on road, 2 in hills, 1 in swamp").
- **Suggest a route** between two points: a least-cost path over a cost grid (A* on the sampling grid), drawn as a temporary line the user can keep as a route note or a journey's stops.
- Journeys (DESIGN.md §9.7) can use the same costs to warn when a journey's dates are faster than the terrain allows (a Consistency hint).

### 9.10 Hex crawl support

On hex-gridded maps the inspector snaps to **cells**: a cell's locality is the area statistics of the hex (dominant terrain, biome mix). This feeds:

- A **hex key** export: a table of cells with terrain, biome, notable notes and local species, as Markdown or CSV for a hex-crawl handout (player-safe version available).
- "**Make a note for this hex**" (DESIGN.md §7.8 mentions hexes as notes): a `hex` note with `cell: 0412`, its locality filled in and the describe-this-place paragraph.
- Fog of war (DESIGN.md §10.3, later) can reveal by cell as the party moves.

### 9.11 Consistency checks

New entries for the Consistency panel, all dismissible warnings:

- A settlement or landmark placed in water (or a ship-only type on land).
- A note's property contradicts its locality: `terrain: mountains` on a city note at a point the environment calls plains (only for properties that share a name with an attribute).
- A distribution whose range is **empty** at the present (often a typo in a value), or covers **almost everything** (often a missing `and`).
- Unknown attribute values in zones or queries, with "did you mean".
- Two zones overlapping with the same specificity and priority that disagree on an attribute.
- Dependency cycles between distributions.
- A species listed in a battle or journey at a place outside its range (an elephant in the tundra), when the participant note has a distribution. A hint, since that may be the point of the story.

### 9.12 Queries everywhere

- **Search and the explorer** accept `here(…)` and `in-range` ([§6.3](#63-using-where-queries-in-note-filters)).
- **Table view** gains computed columns: any attribute at each note's location ("biome", "elevation"), sortable and filterable, read-only.
- **Dataview**: Obsidian can't evaluate where-queries, but Worldbuilder's Dataview renderer can expose `wb.here(row, "biome")` in its subset for DQL tables rendered *inside* Worldbuilder. In Obsidian the same block shows as a normal Dataview error or plain code, which is acceptable for a Worldbuilder-specific extension. (Decision D-G6 below.)
- A **`wb-range` code block** in any note body renders a mini-map of a distribution's range in Worldbuilder's reading view (`note: [[Emberleaf]]`, `map: [[Erathis]]`), and shows as a plain code block in Obsidian.

---

## 10. UI changes summary

| Where | Change |
|---|---|
| Map toolbar | **Inspect** tool (`I`); lasso/box area mode; hover preview toggle in its menu |
| Right sidebar | **Locality panel** (point, area, compare) with back navigation to the previous note |
| Layers panel | **Environment** group: zone layers by type, thematic layers, ranges, coverage overlay |
| Properties form | `where` field editor with completion and range preview; "Pick from map" |
| Settings | **Environment** page: vocabulary tree editor, rules, combine settings, movement costs, environment map per space |
| Map editor | **Field brushes** (raise, lower, set, smooth, noise) for painted fields; **Create zone from art shape** (a one-time copy of an art outline into a zone note) |
| Note side panel | **Environment** section for placed notes and areas |
| Consistency panel | Environment checks ([§9.11](#911-consistency-checks)) |
| Player window | Player-safe locality cards sent by the GM |

---

## 11. Phasing

The work splits into four slices. Each has a *done when*, in the style of DESIGN.md §15.

```mermaid
gantt
    dateFormat YYYY-MM-DD
    axisFormat %b %y
    section Phase 7
    7a Inspector and zones           :p7a, 2027-01-04, 4w
    7b Where-queries and ranges      :p7b, after p7a, 4w
    7c Fields, rules, thematic layers:p7c, after p7b, 4w
    7d Encounters, seasons, travel   :p7d, after p7c, 4w
```

**7a. Inspector and zones.** `environment.yaml` with starter vocabulary and taxonomies; `provides` in schemas and `env-*` ad-hoc keys; zone resolution with precedence and sources; landmass, island and water-body types; Create zone from art shape; derived coast, lake/sea, island size, distances; nested-space inheritance; the Inspect tool and Locality panel (header, Place, Land, Nearby, History here); player-safe resolution.
*Status: built* (2026-12-15, see [PHASE7A.md](PHASE7A.md)).
*Done when:* clicking the southern Thessan isles in the sample world shows the *Isle of Merrow* island note, tropical jungle (from *Emberwood*) and Doge Merrow's rule; scrubbing past 1020 shows the jungle gone; the player preview hides the secret `magic` value and the GM-only zone.

**7b. Where-queries and distributions.** `compileWhere` sharing the filter parser; the `where` field type and editor with completion; `found-in` / `not-found-in`, abundance prefixes, temporal distributions; Life, Resources and Hazards sections; Copy as query and Pick from map; range computation (exact plan + sampling + cache) in a worker; range layers; `here(…)` and `in-range` in filters; Consistency checks for queries.
*Status: built* (2026-12-15, see [PHASE7B.md](PHASE7B.md)).
*Done when:* *Emberleaf* with `found-in: "island and biome is jungle and within [[Thessan Isles]]"` shows in the inspector on the isles and nowhere else, its range layer matches the jungle on the isles, redrawing *Emberwood* updates the range within a second, and `type = village and here(biome is jungle)` filters the map.

**7c. Fields, rules and thematic layers.** Field notes (image and painted), field brushes, rules and lookup tables, thematic layers, richness and coverage overlays, area inspection and statistics, compare view, table-view attribute columns, `wb-range` blocks, vocabulary editor with safe renames.
*Status: built* (2026-12-24, see [PHASE7C.md](PHASE7C.md)).
*Done when:* importing a heightmap and a rainfall field into a world with no biome zones produces a biome thematic map through the Whittaker table, and the inspector names the rule behind each value.

**7d. Encounters, seasons and travel.** Encounter tables and rolls; calendar seasons and season terms; terrain movement costs, travel-time breakdowns and suggested routes; hex cell inspection and hex key export; describe-this-place templates; the Environment section on notes.
*Status: built* (2026-12-24, see [PHASE7D.md](PHASE7D.md)).
*Done when:* a GM can click a jungle coast at night in summer, roll an encounter that respects the table's where and when columns, and measure a 4-day overland route with a terrain breakdown.

---

## 12. Decisions and alternatives

| # | Decision | Chosen | Alternatives considered | Reason |
|---|---|---|---|---|
| D-G1 | How ranges are stored | A query in the note (`found-in`), computed on demand; drawn shapes still allowed | Drawn range shapes only; computed ranges baked into `.geojson` | The point of the feature: ranges follow the world. Baking would duplicate facts and go stale. |
| D-G2 | Query syntax | Same parser and look as the filter language, with a point term set | A new language; structured YAML (`biome: [jungle], island: true`) | Users learn one syntax; a string stays editable in Obsidian; YAML objects are awkward in the Properties panel (D3). |
| D-G3 | Where the environment comes from | Zone notes first, then fields, rules, derived geometry, defaults. **Map art is never read** (it can be copied into a zone once). | Art as low-priority evidence; art only; a hidden environment raster per space | Decided: art is decoration (DESIGN.md §7.9). Zones are notes with lore, dates and secrets; repainting a map never moves a range; a hidden raster breaks "the vault is the database". |
| D-G4 | Vocabulary location | `_worldbuilder/environment.yaml` | Per-schema enums; vocabulary notes in the vault | One place for taxonomies and rules, like type schemas (D6); queries need one shared set of terms. |
| D-G5 | Painted fields | Sidecar `*.field.json` grid, or grayscale images | Vector contours only; storing grids in notes | Grids are the natural form for continuous values; images make import easy; notes stay readable. |
| D-G6 | Dataview | Optional `wb.here()` only inside Worldbuilder's renderer | Writing computed values into notes for Dataview | Never writing derived data matters more than Dataview parity for a Worldbuilder-only feature. |
| D-G7 | Overlapping zones | Most specific (smallest) wins by default, with visible "also says" | Last-drawn wins; error on overlap | Matches intuition (a grove inside a forest), and overlaps stay visible instead of silent. |
| D-G8 | Abundance per clause | `[rare]` prefix inside the clause string | Parallel lists (`found-in` / `found-in-abundance`); nested objects | Keeps each clause self-contained and flat; parallel lists drift out of step when edited in Obsidian. |
| D-G9 | What makes land an island | Only an `island` note, or `island: true` on a landmass note | A size threshold; "smaller than the largest landmass" | Decided: the user marks islands. Size rules misjudge archipelagos, tidal islands and big islands, and the user knows which land is an island in their world. |
| D-G10 | Seasonal zone values | Nested `seasonal:` block on the zone, edited through a table in the properties form | One zone note per season; season clauses only in distributions | Decided. One note per zone keeps its lore, shape and history together. |
| D-G11 | Grouping in the Life section | A `kind` property on `species` (`plant`, `animal`, `monster`, `fungus`, `people`) | Separate note types per kind | Decided. One type, one schema and one template for all living things; `locality.group-by` still lets a world group by type instead. |
| D-G12 | Heightmap format | 16-bit grayscale PNG documented; 8-bit read with a warning | 8-bit as the default path | Decided. 8-bit gives visible terraces in elevation, and through rules, in derived terrain and biomes. |

---

## 13. Resolved questions

| # | Question | Answer | Where it landed |
|---|---|---|---|
| 1 | Should map art count as an environment source? | No. Art is never read as data; it can only be copied once into a zone note. | [§3.1](#31-map-art-is-not-a-source), [§3.4](#34-derived-geometry), D-G3 |
| 2 | How do zones give seasonal values? | A nested `seasonal:` block on the zone. | [§9.7](#97-seasons-and-time-of-year), D-G10 |
| 3 | How is an island decided? | The user marks islands (an `island` note, or `island: true`); never automatically. | [§3.2](#32-zones), [§3.4](#34-derived-geometry), D-G9 |
| 4 | How does the Life section group species? | By a `kind` property on `species`. | [§5.2](#52-the-locality-panel), [§7.1](#71-writing-a-distribution), D-G11 |
| 5 | Heightmap precision? | 16-bit grayscale PNG is the documented path. | [§3.3](#33-fields), D-G12 |

No questions are open at the moment.

---

## 14. Testing

| Area | Approach |
|---|---|
| Vocabulary | Taxonomy `isA`, ordered comparisons, unknown values, renames rewriting zones and queries (golden files, round-trip safe). |
| Locality resolution | Tables of (zones, fields, point, time) → expected attributes and sources, including overlaps, ties, inheritance across nested spaces, dated shapes and zone lifespans. |
| Rules | Order, `override`, lookup tables, cycle detection. |
| Where-queries | Parser shared with filters: every filter-language syntax test also runs in point mode for the shared parts; term-by-term tables; error positions. |
| Range computation | Property-based (fast-check): for random points, `point in range(q)` equals `q.test(locality(point))`, up to the sampling tolerance near borders. Exact plans tested without tolerance. |
| Caching | Editing a zone invalidates exactly the dependent ranges; scrubbing across a shape-change date recomputes once. |
| Secrets | Player-mode localities over a fixture full of secret zones, attributes and species are scanned for secret strings, like the existing leak scan. |
| Performance | The targets in [§8.5](#85-performance-targets) on the 10,000-note fixture with 300 zones and 500 distributions. |
| End to end | Click → panel contents; edit a zone in an outside editor → open inspector updates; `found-in` edit → range layer updates. |

---

## Appendix A: Emberleaf, end to end

1. The user opens **Settings › Environment** in the Erathis world. The starter vocabulary is there; they add `cloud-forest` under `jungle`.
2. On the World Map they select the art's coastline of the largest southern isle and choose **Create zone from art shape › Island**. An `island` note *Isle of Merrow* is created with a copy of that outline, `part-of: "[[Thessan Isles]]"`. Then they do the same for the jungle-textured forest on it, as a `Biome` note *Emberwood*, and set `biome: tropical-jungle`, `climate: tropical`, and `fc-end: 1020-07` (the Ember Fires). Before this, the inspector showed no biome and no island there, even though the art showed both.
3. With the **Inspect** tool (`I`) they click the isle of Merrow: *Isle of Merrow (island) · 340 km²*, *Biome: tropical-jungle (Emberwood)*, *Ruled by Doge Merrow*. The Life section is empty.
4. They click **Copy as query**, keep *island*, *biome is jungle* and *within Thessan Isles*, and create a new **Species** note *Emberleaf* (`kind: plant`), pasting the query into `found-in`. The form previews the range: the jungle on the isles, 1,240 km².
5. Back in the inspector, Merrow now lists *Emberleaf · common* under Plants. A click on the mainland jungle near Varn doesn't list it (not within the Thessan Isles).
6. They add a second clause `"[rare] biome = mangrove and climate = tropical"`. The range layer gains thin slivers along the southern mangrove coasts, drawn lighter as rare.
7. They scrub the time bar past 1020-07: *Emberwood* ends, the isles fall back to *forest* from the region, and *Emberleaf*'s range shrinks to the mangroves. They add `found-in@1060: …` for the regrown jungle, and the range returns in 1060.
8. In the table view of villages, they add the computed column *biome* and filter `here(biome is jungle)` to see which villages could trade in Emberleaf.

## Appendix B: Property cheat sheet

```yaml
# A zone (any note with an area shape)
type: biome
shape: "[[emberwood.geojson]]"
biome: tropical-jungle          # provided because the schema says provides: true
climate: tropical
env-geology: basalt             # ad-hoc provided attribute, no schema needed
zone-priority: 5                # optional tie-breaker
fc-end: 1020-07                 # zones have lifespans and dated shapes like any note

# Land, water and islands (marked by the user, never guessed)
type: island                    # or: type: landmass (with island: true), type: water-body
shape: "[[isle-of-merrow.geojson]]"
part-of: "[[Thessan Isles]]"
water-kind: lake                # on water-body notes: sea | lake | river | marsh

# Seasonal values on a zone
seasonal:
  winter: { terrain: ice, biome: tundra }

# A field
type: field
field: elevation
data: "[[erathis-elevation.png]]"   # 16-bit grayscale PNG, or [[rainfall.field.json]]
range: [-2000, 6200]
bounds: [[0, 0], [4000, 3000]]

# A distribution
type: species
kind: plant
found-in:
  - "island and biome is jungle and within [[Thessan Isles]]"
  - "[rare] biome = mangrove and climate = tropical"
not-found-in: "within 10 of any type = city"
found-in@1100: "biome is jungle"     # temporal, like any property
abundance: common
seasons: [spring, summer]
seen-at: ["[[Saltcliff]]"]

# Where-query terms
#   attr = v · attr is v (taxonomy) · attr > n · has attr
#   land · water · sea · lake · coast · island · mainland · river · road
#   within [[X]] · within N of [[X]] · within N of coast|river|road|water
#   within N of any <note filter> · on [[Route]] · island-size < n
#   season in (…) · range [[Other species]] · ruled-by [[Faction]] · space = id · cell in (…)

# In note filters
#   here(biome is wetland) · in-range [[Emberleaf]]
```
