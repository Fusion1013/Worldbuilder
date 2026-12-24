---
title: Worldbuilder — Design Document
status: draft
version: 0.5
date: 2026-12-14
tags: [design, worldbuilder]
---

# Worldbuilder — Design Document

> **Working title:** *Worldbuilder*. Draft 0.4. Version 0.4 folds in the results of the Phase 0 technical spikes ([PHASE0.md](PHASE0.md)): the Worldbuilder folder is now the visible `_worldbuilder/`, the cache lives outside the vault, and the Calendarium date and Dataview rules are verified. Version 0.3 added per-world asset overrides ([§4.9](#49-world-assets-and-overrides)), skirmish-scale battles ([§9.6.6](#966-field-battles-and-skirmishes)) and session notes tied to in-world time ([§9.11](#911-sessions-and-play-history)), from the second round of answers. Version 0.2 made **time and history a core pillar** ([§9](#9-time-and-history)), with history note types that each look different on the map, and **battles you can scrub through** ([§9.6](#96-battles)). It also folds in the answers to the first round of open questions ([§18](#18-resolved-and-open-questions)): in-app map editing ([§7.9](#79-in-app-map-editing)), secrets and a player view ([§10](#10-secrets-and-player-view)), and support for Dataview and Fantasy Calendar / Calendarium.

This document opens and reads well in Obsidian (it uses frontmatter, callouts and Mermaid diagrams).

---

## 1. Vision

Worldbuilder is a desktop application for building fictional worlds. It rests on three pillars:

1. **Notes**: every character, city, faction, event and item is a plain Markdown file in an **Obsidian-compatible vault**. The user can edit the same files in Obsidian or in Worldbuilder at any time, even with both open together.
2. **Maps**: interactive maps that are **views over note data**, not separate drawings. A city appears on the world map because its note says where it is. Dragging the city on the map rewrites the coordinates in that note.
3. **Time**: every place, person and border can have a history. Maps show the world **at a chosen date**, history notes (battles, wars, journeys, plagues) appear on the map in their own way, and detailed events such as battles can be **played back and scrubbed** like a video.

The guiding principle is **the vault is the database**. Worldbuilder adds no data that lives only inside the app. Every fact about the world, including its history, is stored in files a human can read. Worldbuilder's own folder holds only configuration, caches and UI state, and losing the cache loses nothing.

### 1.1 Goals

- **G1. Lossless round-trip with Obsidian.** Opening, editing and saving a note in Worldbuilder never damages content it doesn't understand: unknown properties, comments, formatting, plugin syntax.
- **G2. Maps driven by notes.** Map markers, regions, routes and labels come from note metadata. Map edits are note edits.
- **G3. Many maps, many scales.** From a star chart or world map down to a single tavern floor plan, with sensible links between scales (drill down from a world to a city to a building).
- **G4. Relationships you can see.** Links between notes can be drawn on maps and filtered by type, region, tag or any property.
- **G5. Structure without lock-in.** Note *types* (City, Character, Battle…) give forms, templates and map styles, but every note stays valid Markdown that works without Worldbuilder.
- **G6. Time is a first-class dimension.** Any map can be set to any date. Properties, borders and locations can change over time. History notes have their own map representations, and battles and other detailed events can be animated and scrubbed.
- **G7. Secrets stay secret.** Game-master-only content is marked in the notes and is never shown in player-facing views or exports.
- **G8. Fast at real-world scale.** A vault of 10,000 notes, maps with 5,000 markers, and smooth scrubbing of the timeline.

### 1.2 Non-goals (for v1)

- Real-time multi-user collaboration (sync is left to Obsidian Sync, git, Syncthing and the like).
- A full raster painting program. In-app map editing is **vector-based** (coastlines, terrain areas, rivers, stamps, see [§7.9](#79-in-app-map-editing)), not pixel painting.
- Replacing Obsidian. Worldbuilder is a specialized companion and should not reimplement every Obsidian feature or plugin.
- Mobile apps.
- A hosted, editable web version. A **read-only player website** is a stretch goal ([§10.4](#104-read-only-player-website-stretch-goal)).

### 1.3 Target users

| Persona | Needs |
|---|---|
| **Novelist / setting author** | Deep lore notes, consistent geography, timelines, relationship tracking, a clear picture of how wars and journeys unfold. |
| **Game master (TTRPG)** | Fast lookup during sessions, region and city maps, NPC links, secrets hidden from players, a player-facing map on a second screen. |
| **Game / setting designer** | Structured data (populations, factions, resources), filtering and queries, exports. |
| **Obsidian user** | Keep using Obsidian, Dataview and Fantasy Calendar / Calendarium on the same vault; add maps and history without migrating. |

---

## 2. Core concepts and glossary

| Term | Meaning |
|---|---|
| **Vault** | A folder of Markdown files, the same thing Obsidian calls a vault. Worldbuilder opens a vault; it never imports or copies one. |
| **Note** | One `.md` file. It has optional YAML **frontmatter** (properties) and a Markdown **body**. |
| **Property** | A frontmatter key/value, e.g. `population: 12000`. Obsidian calls these "properties" too. |
| **Note type** | The value of the `type` property (`city`, `character`, `battle`, …). Types are defined by **type schemas** that give fields, a template, an icon and map styling. |
| **Link** | A wikilink (`[[Varn]]`) or Markdown link to another note, found in the body or in properties. |
| **Relation** | A *typed* link: a link stored in a property whose key names the relationship (`ruler: "[[Queen Isra]]"`). |
| **Space** | A coordinate system (e.g. `world`, `varn`). Places have coordinates *in a space*. |
| **Map** | A note of type `map` that shows one space: a background image, in-app map art or a blank canvas, plus layers, styles and default filters. Several maps can show the same space. |
| **Placed note** | A note that has a location in some space and so can appear on maps. |
| **Feature** | Anything drawn on a map from note data: a marker (point), path (line) or area (polygon), each owned by one note. |
| **Map art** | The look of a map drawn in Worldbuilder (coastlines, forests, mountains). Art is decoration; features are facts. |
| **Layer** | A group of features shown or hidden together, usually by type or by a saved filter. |
| **Overlay** | Extra drawing over a map that isn't a feature: link lines, grid, scale bar, measurements. |
| **Calendar** | A world calendar: months, weeks, eras, leap rules, moons. Dates in notes are written in a calendar. |
| **World time** | Worldbuilder's internal time axis: an absolute day number (plus minutes for fine timing), so dates from any calendar can be compared. |
| **Time cursor** | The date a map or timeline is currently showing. A map with no time cursor is **timeless** and shows everything. |
| **Temporal property** | A property whose value changes over time, written as dated keys: `ruler@1038: "[[Queen Isra]]"`. |
| **History note** | A note about something that happened: an event, battle, war, journey, spread (plague, fire), reign or treaty. Each history type has its own **map renderer**. |
| **Scenario** | A sidecar file holding the detailed choreography of a history note: units, keyframes, phases, moving areas and annotations. It is what makes a battle scrubbable. |
| **Keyframe** | A recorded state (position, facing, strength, status) of a unit or area at a moment; Worldbuilder interpolates between keyframes. |
| **Phase** | A named span inside a scenario ("Crossing at dawn"), linked to a heading in the note's narrative. |
| **Secret** | Content marked game-master-only: a whole note, a block, a property or a scenario element. |
| **Session** | A note about one play session: when it was played (real date) and which in-world dates it covered. |
| **World assets** | Icons, unit symbols, stamps, textures and fonts. Built-in assets can be replaced or extended per world. |

---

## 3. System overview

```mermaid
flowchart LR
    subgraph Disk["Vault on disk"]
        MD["*.md notes"]
        IMG["images / attachments"]
        GEO["*.geojson shapes"]
        SCN["*.scenario.json"]
        ART["*.art.json map art"]
        WB["_worldbuilder/ (config, calendars, assets)"]
        OBS[".obsidian/ (Obsidian + plugin config)"]
    end

    subgraph Backend["Tauri backend (Rust)"]
        FS["File service: read, atomic write"]
        W["Watcher"]
        TILE["Tile generator / art rasterizer"]
    end

    subgraph Core["Core (TypeScript, UI-free)"]
        P["Parser: frontmatter + body"]
        IDX["Vault index: notes, links, places, time"]
        TIME["Time engine: calendars, temporal values"]
        HIST["History engine: scenarios, interpolation"]
        Q["Query engine and filters"]
        MUT["Mutation pipeline + undo"]
        SCH["Type schemas"]
        SEC["Secrets filter"]
    end

    subgraph UI["UI (React)"]
        ED["Note editor"]
        MAP["Map view + time bar"]
        TL["Timeline view"]
        BV["Battle / playback view"]
        PV["Player view"]
    end

    Obsidian["Obsidian (separate app)"] <-->|edits same files| MD
    MD & SCN & GEO --> FS --> P --> IDX
    W -->|change events| IDX
    IDX --> TIME --> Q
    IDX --> HIST
    Q --> MAP & TL
    HIST --> BV & MAP
    Q --> SEC --> PV
    ED & MAP & TL & BV -->|commands| MUT --> FS
    SCH --> ED & MAP
    IMG & ART --> TILE --> WB
```

The **core** packages hold the vault model, parsing, indexing, time, history, queries and mutations. They have no UI code and no direct file access (they talk to a small file-service interface). This keeps them testable and makes a later **Obsidian plugin** possible that reuses them ([§15](#15-roadmap)).

---

## 4. The vault and file formats

### 4.1 Vault layout

Worldbuilder doesn't require any folder structure. The layout below is the default created by "New world"; every path in it is configurable.

```text
MyWorld/
├── .obsidian/                 # Obsidian's config (Worldbuilder reads it, writes only types.json, see §4.6)
├── _worldbuilder/             # Worldbuilder's own folder (visible so sync tools carry it; excluded in Obsidian, §4.10)
│   ├── config.yaml            # vault settings: property-key mapping, spaces, present date
│   ├── calendars/             # calendar definitions: imperial.yaml, elvish.yaml
│   ├── types/                 # type schemas: city.yaml, battle.yaml, ...
│   └── assets/                # per-world asset overrides and additions (§4.9)
├── Maps/
│   ├── World Map.md           # map note (type: map)
│   ├── Varn City.md
│   └── Greyford Field.md      # battlefield map for the Battle of Greyford
├── Places/
├── People/
├── Factions/
├── History/
│   ├── The Salt War.md        # type: war
│   ├── Battle of Greyford.md  # type: battle
│   └── Isra's Exile.md        # type: journey
├── Sessions/                  # GM session notes (type: session)
├── Templates/                 # Obsidian-compatible templates, one per type
└── Assets/
    ├── maps/erathis.art.json          # in-app map art for the World Map
    ├── maps/erathis-reference.png     # imported reference image
    ├── shapes/aldor.geojson           # region geometry
    ├── shapes/aldor.1040.geojson      # region geometry after a border change
    └── history/greyford.scenario.json # choreography of the Battle of Greyford
```

### 4.2 Note anatomy

```markdown
---
type: city
aliases: [Varn-on-the-Water, The Grey Port]
tags: [city, port]
space: world
coords: [1203.5, 884.2]
region: "[[Aldor]]"
fc-date: 0312-01-01          # founded (see §9.3)
ruler: "[[Queen Isra]]"
ruler@1012: "[[King Aldric]]"
ruler@1038-04-02: "[[Queen Isra]]"
population: 42000
population@0900: 8000
---

# Varn

Varn is the largest port on the [[Grey Coast]], founded by exiles from [[Old Thessaly]]...

> [!secret] GM only
> The harbor master is a Belmark spy.
```

The body is ordinary Obsidian Markdown: wikilinks, embeds (`![[...]]`), headings, block references (`^id`), callouts, tags and Mermaid. Worldbuilder renders all of it and **never rewrites the body** except when the user edits it, or for link updates after a rename ([§5.5](#55-renames-and-link-maintenance)).

### 4.3 Reserved properties

Worldbuilder reads a small set of properties with special meaning. Their keys can be renamed in `config.yaml`.

| Key | Type | Meaning |
|---|---|---|
| `type` | text | Note type; selects a type schema. Notes without it are type `note`. |
| `aliases`, `tags` | list | Standard Obsidian aliases and tags. |
| `space` | text | Coordinate space of this note's location. Defaults to the vault's default space (`world`). |
| `coords` | `[x, y]` | Point location in `space`. |
| `at` | link | Location given by another note ("this event happened at `[[Varn]]`"). Used instead of `coords`; follows the place if it moves. |
| `shape` | link | Link to a `.geojson` file holding a line or polygon. |
| `map-hidden` | bool | Keep this note off all maps without deleting its location. |
| `fc-date` | date | Start of the note's existence or of the event. Same key as Fantasy Calendar / Calendarium ([§9.3](#93-dates-in-notes)). |
| `fc-end` | date | End of existence or of the event. |
| `fc-calendar` | text | Calendar the dates are written in, if not the default. |
| `fc-category` | text | Calendarium event category (kept for compatibility; Worldbuilder can use it for color). |
| `key@date` | any | Temporal version of any property ([§9.4](#94-temporal-properties)). |
| `part-of` | link | Parent history note (a battle is `part-of` a war). |
| `participants` | links | Notes involved in a history note (factions, characters, armies). |
| `scenario` | link | Link to the note's `.scenario.json` choreography file ([§9.6](#96-battles)). |
| `secret` | bool | Whole note is GM-only ([§10](#10-secrets-and-player-view)). |
| `revealed-in` | link | Session note in which a secret was revealed to players. |
| `wb-id` | text | Optional stable ID (ULID). Added only when needed ([§5.4](#54-note-identity)). |

Everything else (`population`, `ruler`, `region`, …) is an ordinary property, given meaning by type schemas.

**Why flat keys?** Obsidian's Properties panel doesn't edit nested objects well (it falls back to raw JSON). Flat keys stay editable in Obsidian's UI. `coords` is a plain list of two numbers, which Obsidian shows as a list property. Temporal properties use flat dated keys (`ruler@1038`) for the same reason.

### 4.4 Coordinates and spaces

Coordinates live in **spaces**, not on images. This matters for three reasons:

- **Swapping a map image doesn't move anything.** Replacing a 4k image with a 16k repaint, or replacing a reference image with in-app art, only changes the map's `bounds`. No note needs editing.
- **Several maps can share places.** The political and terrain world maps both show space `world`, so a city placed once appears on both.
- **Scale is real.** A space has units (`km`, `mi`, `ft`, `squares`), so distances, travel times, march speeds and scale bars work.

Conventions: `x` grows to the right and `y` grows **downward**, matching images. Units are whatever the space declares.

**Nested spaces.** A detailed map (a city, a dungeon, a battlefield) has its own space, **anchored** to a note in its parent space:

```mermaid
flowchart TD
    W["space: world (km)"] -->|"anchored at Varn"| V["space: varn (m)"]
    V -->|"anchored at The Drowned Lantern"| T["space: drowned-lantern (ft)"]
    W -->|"anchored at Battle of Greyford"| G["space: greyford-field (m)"]
```

Space definitions live in `config.yaml` (or are created when a map note declares a new space):

```yaml
# _worldbuilder/config.yaml
default-space: world
default-calendar: imperial
present: 1040-06-01            # the world's "now": default time cursor and value of undated properties
spaces:
  world:
    units: km
  varn:
    units: m
    parent: world
    anchor: "[[Varn]]"                    # this space sits at Varn's world coords
    extent: [[1195, 878], [1212, 891]]    # optional: footprint in the parent space (world km)
  greyford-field:
    units: m
    parent: world
    anchor: "[[Battle of Greyford]]"
```

With an `extent`, the parent map can draw the child map as a high-zoom overlay, and markers inside it can be projected onto the parent map when zoomed in far enough. Without one, the anchor is a single point with a "drill down" action.

> [!note] One location per note, per moment
> A note has one location at any moment: `space` + `coords`, or `at`. Locations that change over time use temporal keys (`coords@1020`) for occasional moves, or a journey or scenario ([§9](#9-time-and-history)) for continuous movement.

### 4.5 Map notes

A map is itself a note, so it can have lore, backlinks and tags like anything else:

```markdown
---
type: map
space: world
art: "[[erathis.art.json]]"            # in-app map art (§7.9); optional
image: "[[erathis-political.png]]"     # background image; optional
bounds: [[0, 0], [4000, 3000]]         # image corners in space units (top-left, bottom-right)
map-kind: world                        # world | region | city | building | battle | other
grid: none                             # none | square | hex-flat | hex-pointy
grid-size: 50                          # in space units
date: 1040-06-01                       # default time cursor; omit for "present", or "timeless"
layers: [cities, regions, routes, history, labels]
default-filter: "type in (city, capital, region) or tag:major"
---

# World Map: Political

The political map of Erathis. See [[World Map - Terrain]] for elevation.
```

A map with no `image` and no `art` is a **blank canvas** (with optional grid), useful for sketching before any art exists or for abstract maps such as relationship boards or star charts.

### 4.6 Type schemas

Type schemas live in `_worldbuilder/types/<type>.yaml`. They are **optional and advisory**. A note with an unknown type, or with properties a schema doesn't list, still works and keeps all its data.

```yaml
# _worldbuilder/types/city.yaml
name: City
extends: place                 # inherits fields from place.yaml
icon: castle                   # asset name: built-in, or overridden/added per world (§4.9)
color: "#c0392b"
template: "Templates/City.md"
dates: { start: Founded, end: Destroyed }      # labels for fc-date / fc-end
fields:
  population: { type: number, temporal: linear }  # interpolate between dated values
  region:     { type: link, target: [region], relation: "located in", temporal: step }
  ruler:      { type: link, target: [character, faction], relation: "ruled by", temporal: step }
  allies:     { type: links, target: [city, faction], relation: "allied with", symmetric: true }
  size:       { type: enum, values: [hamlet, village, town, city, metropolis] }
  secret-agenda: { type: text, secret: true }  # always GM-only
map:
  marker: { icon: castle, size: "by population", min-zoom: 2 }
  label:  { show-at-zoom: 3 }
```

A field can also have a `label` (what the app shows instead of the key) and a `description` (its tooltip, and the hint under **+ Add field**). Notes keep the key.

Field types: `text`, `number`, `bool`, `date` (calendar-aware), `enum`, `link`, `links`, `coords`, `shape`, `image`. Any field can be `temporal` (`step` or `linear`) and any field can be `secret`.

Schemas power:
- the **properties form** in the editor (typed widgets, link pickers limited to the target types, a "history" button on temporal fields);
- **validation hints**, never blocking errors ("population should be a number");
- **map styles** (icon, color, size rules, zoom visibility) and, for history types, the **map renderer** ([§9.5](#95-history-note-types-and-how-they-appear-on-the-map));
- **relation labels** on link lines and backlinks ("Varn is *ruled by* Queen Isra");
- **templates** for new notes.

**Obsidian sync of property types.** Obsidian keeps property widget types in `.obsidian/types.json`. Worldbuilder may add entries there (e.g. `population: number`), and only for keys that aren't already set. This is the only file under `.obsidian/` that Worldbuilder writes, and it can be turned off.

**Starter pack.** A new world comes with schemas for `place`, `region`, `city`, `landmark`, `character`, `faction`, `army`, `item`, `species`, `lore`, `map`, `session`, and the history types `event`, `battle`, `war`, `journey`, `spread`, `reign` and `treaty` ([§9.5](#95-history-note-types-and-how-they-appear-on-the-map)). Users edit them or add their own in a schema editor.

### 4.7 Shapes (lines and areas)

Points live in frontmatter. **Lines and polygons live in sidecar GeoJSON files**, linked from the owning note with `shape: "[[aldor.geojson]]"`, because:
- a region border can have hundreds of vertices, which would swamp the frontmatter and Obsidian's Properties panel;
- GeoJSON is a standard format other tools can read;
- Obsidian keeps `[[aldor.geojson]]` links up to date when files are renamed or moved.

The GeoJSON uses the note's space units in place of longitude/latitude, and a `properties.space` member names the space. The note stays the owner: deleting the note offers to delete its shape. Borders that change over time use temporal shape keys (`shape@1040-06: "[[aldor.1040.geojson]]"`). A border **switches** to its new version at that date; it isn't morphed between versions.

### 4.8 Other sidecar files

| File | Owner | Contents | Section |
|---|---|---|---|
| `*.geojson` | any note | Lines and areas | [§4.7](#47-shapes-lines-and-areas) |
| `*.scenario.json` | a history note | Units, keyframes, phases, moving areas, annotations | [§9.6](#96-battles) |
| `*.art.json` | a map note | Vector map art layers | [§7.9](#79-in-app-map-editing) |
| `*.lang.json` | a language note | Sounds, spelling, names and words | [LANGUAGES.md §3.2](LANGUAGES.md#32-where-language-data-lives) |

All sidecar files are pretty-printed with stable key order and one keyframe or vertex group per line, so they diff well in git. Each has a `format` version field for future migrations.

### 4.9 World assets and overrides

Every visual asset Worldbuilder ships can be **replaced or extended per world**: marker icons, unit symbols, map art stamps (mountains, trees, ruins), terrain textures and patterns, line styles, fonts for map labels, and the timeline's history-type icons.

- **Override by path.** Built-in assets live in an app-provided tree (`icons/castle.svg`, `units/nato/infantry.svg`, `stamps/mountains/peak-03.svg`, `textures/forest.png`, …). A file at the same relative path under `_worldbuilder/assets/` replaces the built-in one **for that world only**. A file at a new path adds a new asset that schemas, the art tools and scenarios can use by name.
- **Unit symbol style** is a world setting: `unit-symbols: fantasy | nato | custom` in `config.yaml`. `fantasy` uses illustrated icons; `nato` uses military-style frames and symbols (infantry, cavalry, artillery…) colored by side; `custom` uses `assets/units/custom/`. Individual unit kinds can still be overridden in any style.
- **Asset manager** in settings: browse all assets, see which are built-in and which are overridden, preview them on a sample map, replace one by dropping a file, or reset it to the default.
- **Asset packs**: a folder or zip with the same tree can be imported into a world (copied into `_worldbuilder/assets/`), and a world's overrides can be exported as a pack to reuse in another world.
- Missing or broken assets fall back to the built-in one, with a note in the Consistency panel.

### 4.10 What syncs, and what stays on this device

Phase 0 confirmed that Obsidian Sync excludes hidden (dot) folders other than `.obsidian`. So:

- **`_worldbuilder/`** (config, calendars, type schemas, assets) is a **visible** folder, so every sync tool carries it to other devices. Worldbuilder adds it to Obsidian's "Excluded files" setting so it stays out of Obsidian's search, graph and quick switcher. The folder name can be changed in settings.
- **Per-device data stays outside the vault**, in Worldbuilder's own data folder (on Windows under `%APPDATA%`), one subfolder per vault: the index cache (`index.db`), image tiles, rasterized map art, snapshots before bulk operations, and UI state (`workspace.json`: open tabs, viewports, time cursors). Nothing there needs syncing; deleting it only costs a re-index.
- **Obsidian Sync and sidecar files.** Obsidian Sync's selective sync covers images, audio, video and PDFs by default; other types need "Sync all other types". Sidecar files (`.geojson`, `.scenario.json`, `.art.json`) most likely fall under that option (Obsidian's help page doesn't name these extensions). On first run, Worldbuilder detects an Obsidian Sync setup and shows a one-time notice explaining the setting. git, Syncthing and similar tools sync everything unless told otherwise.

---

## 5. Notes subsystem

### 5.1 Parsing and round-trip fidelity

This is the most important technical risk. The rules:

1. **The body is never re-serialized.** Worldbuilder keeps the original body text and changes it only with exact text edits (the user's own typing, or link updates).
2. **Frontmatter is edited, not regenerated.** It is parsed with a YAML library that keeps a concrete syntax tree (the `yaml` npm package's `Document` API). Changing `coords` replaces only that node and keeps comments, key order, quoting style and the other keys byte-for-byte.
3. **Unchanged files are never written.** Writes are skipped when the new content equals the old.
4. **File encoding is preserved**: UTF-8 with or without BOM, LF or CRLF line endings, trailing newline or not.
5. **Invalid YAML is never overwritten.** If frontmatter fails to parse, the note opens read-only for properties, shows the error, and offers "open raw" editing. Map edits to that note are refused with a clear message.
6. **Both list styles are accepted.** Obsidian rewrites `coords: [1, 2]` as a block list when the user edits it in the Properties panel. Worldbuilder reads both styles and, when updating a value, keeps whichever style the file already uses.
7. **New keys go in a predictable place.** Temporal keys (`ruler@1038`) are inserted right after their base key, in date order, so history stays readable in Obsidian.

A **golden-file test suite** ([§14](#14-testing-strategy)) enforces these rules against a corpus of notes written by Obsidian, Dataview, Calendarium, Templater and Excalidraw.

### 5.2 Index

The index is the in-memory model of the whole vault, kept current by the watcher:

- **Notes**: path, title, aliases, type, tags, properties, headings, block IDs, word count, modified time, parse errors, secret markers.
- **Links**: source, target (resolved or unresolved), kind (`body`, `embed`, `property:<key>`), position.
- **Places**: note → space, coords or `at`, shape bounds (in a spatial index, R-tree, per space).
- **Time**: note → existence span and temporal property changes, in world time (in an **interval tree**, so "everything active at date T" is fast).
- **Full-text index** over titles, aliases and bodies.

On startup the index loads from its SQLite cache (`index.db`, in the app's data folder outside the vault, see [§4.10](#410-what-syncs-and-what-stays-on-this-device)) and re-parses only files whose modified time or size changed. A cold index of 10,000 notes should take under 5 seconds; a warm start, under 1 second.

**Link resolution follows Obsidian's rules exactly**: shortest unique path, case-insensitive match, aliases, `[[Note#Heading]]`, `[[Note#^block]]`, `[[Note|display]]`, links to non-Markdown files, and the vault's "new link format" setting read from `.obsidian/app.json`.

### 5.3 Editor

- **CodeMirror 6** Markdown editor (the same editor family as Obsidian), with live-preview rendering of headings, links, embeds, callouts and images, and a source mode.
- **Wikilink autocomplete** with type icons, aliases, headings and blocks; creating a new note from an unresolved link uses the right template.
- **Properties panel**: a typed form generated from the schema, plus a generic editor for unknown keys, plus a "raw YAML" toggle. Temporal fields show their current value with a **history popover** (a small table of dated values with add/edit/delete).
- **Location widget**: shows space + coords (or `at`), a mini-map preview, and "Place on map" / "Show on map" buttons.
- **Date widget**: calendar-aware date picker in the note's calendar; shows the date in other calendars on hover.
- **Side panels**: backlinks (grouped by relation), outgoing links, outline, a local relationship graph, the note's places on maps, and the note's **own timeline** (its span, dated property changes and the history notes it takes part in).
- **Hover previews** of linked notes, as in Obsidian.
- Tabs and split panes; a map and a note side by side is the main working layout.

### 5.4 Note identity

Paths change when notes are renamed or moved, in either app. Worldbuilder identifies notes by **path**, the same as Obsidian, and handles renames as follows:

- Renames made **in Worldbuilder** are known directly and update everything.
- Renames made **elsewhere** show up as a delete plus a create. Worldbuilder matches them as a rename when the new file has the same content hash, or the same `wb-id`, within a short window.
- `wb-id` is added to a note **only** when something outside the note must refer to it in a way Obsidian won't update. Note data never depends on `wb-id`.

Scenario files refer to notes with **wikilinks** (`"note": "[[Varn Pikes]]"`). Obsidian doesn't update links inside JSON files, so Worldbuilder updates them itself on renames it sees, and the Consistency panel lists scenario links that no longer resolve after a rename made elsewhere, with a one-click fix.

### 5.5 Renames and link maintenance

Renaming in Worldbuilder updates every wikilink to that note across the vault (bodies, properties and sidecar files), as **one undoable operation**. Renames done in Obsidian are handled by Obsidian's own link updating for Markdown files; Worldbuilder re-indexes and repairs sidecar files as described above.

### 5.6 Templates

Templates are ordinary notes in the templates folder (default `Templates/`, read from Obsidian's core Templates plugin settings when present). Supported variables: `{{title}}`, `{{date}}`, `{{time}}`, plus Worldbuilder variables: `{{space}}`, `{{x}}`, `{{y}}`, `{{region}}` (the region containing the point), and `{{world-date}}` (the map's time cursor when the note was created, so a battle created while viewing the year 1040 is dated 1040). Templater syntax (`<% %>`) is left untouched.

### 5.7 Interop with Obsidian plugins

| Plugin / format | Support |
|---|---|
| Core properties, tags, aliases | Full |
| **Dataview** | Frontmatter and inline fields (`key:: value`) are indexed and usable in Worldbuilder filters. Inline fields are read-only. Dataview and DataviewJS blocks are **rendered** in Worldbuilder's reading view using a built-in Dataview-compatible query evaluator for the common DQL subset (`LIST`, `TABLE`, `TASK`, `FROM`, `WHERE`, `SORT`, `GROUP BY`, `LIMIT`); DataviewJS is shown as code. Dates are written zero-padded (`0312-01-01`) so Dataview sorts them correctly as text. Dated keys are queried as `row["ruler@1038"]` or by their canonical name `ruler1038`. |
| **Fantasy Calendar / Calendarium** | Dates use the same `fc-*` keys, so events appear in both apps. Calendar definitions can be imported from the plugin's settings ([§9.2](#92-calendars)). |
| Templater | Syntax preserved; not executed. |
| Obsidian Leaflet plugin | Import / export of marker data (later); not a runtime dependency. |
| Excalidraw, Canvas files | Left alone; Canvas links counted as links. |

---

## 6. External edits and synchronization

Worldbuilder and Obsidian may both be open on the same vault, and sync tools may change files at any moment.

### 6.1 Watching

- The Rust backend watches the vault (`notify` crate), batching and debouncing events (about 100 ms).
- **Echo suppression**: every write Worldbuilder makes records the file's new hash; the watcher event that comes back from that write is recognized and ignored.
- Dot-folders and configured ignore patterns are skipped (Obsidian's "Excluded files" setting is respected).

### 6.2 Writing

- All writes for one file go through a **per-file write queue**, so two quick edits can't interleave.
- Writes are **atomic** (write a temp file in the same folder, then rename over the original).
- Map drags and keyframe edits are **debounced**: the screen updates live, and the file is written once the gesture ends.
- **Read-before-write check**: right before writing, the file's current hash is compared with the hash the edit was based on. If they differ, the edit is replayed on the fresh content (a frontmatter patch such as "set `coords`", or a scenario patch such as "move keyframe u1@07:00", almost always replays cleanly). If it can't be replayed, the conflict flow below runs.
- **Re-read after write**: the check and the rename aren't one atomic step on Windows, so a change landing in the sub-millisecond gap between them could be overwritten. After each write Worldbuilder reads the file back. If the content it replaced wasn't the version the edit was based on, the replaced text is kept in memory and offered for restore (Phase 0 finding).

### 6.3 Conflict handling

| Situation | Behavior |
|---|---|
| File changed on disk; no unsaved changes in Worldbuilder | Reload silently; an open editor keeps scroll and cursor position. |
| File changed on disk; note has unsaved **property** edits | Three-way merge per key. Different keys merge automatically; the same key changed in both places asks the user. |
| File changed on disk; note has unsaved **body** edits | Three-way text merge; if it conflicts, show a diff and let the user pick or merge. |
| Scenario or art file changed on disk while being edited | Three-way merge per element (unit, keyframe, area); same element changed in both places asks the user. |
| File deleted on disk while open | Editor turns into "deleted" state, with options to restore from memory or close. Map features disappear, and can be restored with undo. |
| Sync conflict copies (`Varn (conflict 2026-12-14).md`, `Varn.sync-conflict-*.md`) | Detected by pattern and flagged in a "Conflicts" panel; not placed on maps twice. |

Saving is automatic (about 1 second after typing stops), like Obsidian, so unsaved windows stay short.

### 6.4 Undo and redo

A global, app-wide **command stack** records operations as file-level patches: move marker, edit property, add a dated value, move a keyframe, rename with link updates, create or delete note. Undo applies the inverse patch through the same write pipeline, so undo is also safe against external edits. History is per session; it is not stored on disk.

---

## 7. Map subsystem

### 7.1 Rendering technology

**Leaflet** with `CRS.Simple` (a flat, non-geographic coordinate system), the standard choice for fantasy maps:
- background images and rasterized map art served as **tile pyramids** so very large maps (16k × 16k and up) pan smoothly; tiles are generated by the Rust backend into the cache folder outside the vault;
- static markers on a **canvas renderer** with clustering for dense layers;
- vector paths and polygons via Leaflet's canvas layers; drawing and editing with Leaflet-Geoman;
- **animated layers** (history playback, moving tokens, spreading areas) on a **WebGL overlay (PixiJS)** inside the Leaflet map, so playback of hundreds of units stays at 60 fps. The overlay follows the map with one transform per frame and must also follow Leaflet's animated zoom (`zoomanim`).

Phase 0 measured 57–60 fps for panning and zooming with 5,000 markers, playing and scrubbing a 300-unit battle, and both at once. A 16k × 16k image tiled in 3.6 s; the decoder's default 512 MB memory limit must be lifted for maps that size.

### 7.2 Building the map from notes

```mermaid
sequenceDiagram
    participant IDX as Vault index
    participant T as Time engine
    participant Q as Query engine
    participant MV as Map view
    IDX->>T: notes in space "world"
    T->>T: resolve state at time cursor (existence, temporal values, shapes)
    T->>Q: world state at T
    Q->>Q: apply map default filter + user filters + secrets filter
    Q->>MV: feature set (note, geometry, style, renderer)
    MV->>MV: render layers, history renderers, labels, overlays
    IDX-->>T: change event (Varn.md coords changed)
    T-->>MV: diff: update 1 feature
```

The map view is a live query over **space and time**. Any change to a note, from any source, and any move of the time cursor, updates the map. Style for each feature comes from its type schema, overridden per map where needed.

**What shows on a map of space S at time T:**
1. Notes located in S (by `coords` or `at`) that **exist at T** (markers).
2. Notes with a `shape` in S, using the shape version valid at T (paths and areas).
3. **History notes** active at T (or recently ended, see "linger" in [§9.5](#95-history-note-types-and-how-they-appear-on-the-map)), drawn by their type's renderer.
4. Child spaces with an `extent` in S: their footprint, and their contents projected in at high zoom.
5. Overlays: links, grid, scale bar, measurements.

In **timeless** mode (no time cursor) every note is shown regardless of dates, history notes appear as static pins, and temporal properties show their present value.

### 7.3 Interactions

| Action | Result |
|---|---|
| Click a marker | Selects it; opens the note in the side panel (or a hover card, by setting). |
| Drag a marker | Moves it; on drop, writes `coords`. If the map has a time cursor and the note has dated coords, asks: "Move it everywhere, or only from this date on?" (the latter adds `coords@<date>`). |
| Right-click empty map → **New note here** | Choose a type → new note from that type's template, with `space`, `coords` and (for history types) `fc-date` from the time cursor filled in. |
| Drag a note from the explorer onto the map | Places it: sets `space` and `coords`. |
| Right-click marker → **Remove from map** | Deletes `coords` (asks first; can be undone), or sets `map-hidden`. |
| Draw a polygon or line | Asks for the owning note (new or existing) and writes the `.geojson` file plus the `shape` link. |
| Edit vertices | Updates the `.geojson` file, or, with a time cursor set, offers to save a **new dated version** of the shape (a border change). |
| Double-click a marker with a child space | **Drill down** into the child map, with a breadcrumb trail back up (World › Varn › The Drowned Lantern). The time cursor carries over. |
| Box select, shift-click | Multi-select; move several markers as one undoable operation. |
| Lock toggle (per map) | Prevents accidental moves while browsing or running a session. |
| Measure tool | Distance along a path in space units; optional travel time by mode (walk, horse, ship, army march), set in config. |

Optional helpers: snap to grid; snap a marker to the nearest path (a town on a road).

### 7.4 Multiple maps and map kinds

Any number of maps per vault; map notes load lazily, so the number of maps in a vault isn't a performance limit. `map-kind` only sets sensible defaults; all options are available on every kind:

| Kind | Typical space units | Typical defaults |
|---|---|---|
| `world` | km / mi | Clustering on; labels by zoom; regions, routes and history layers |
| `region` | km / mi | Shares space with the world map, with a narrower default view |
| `city` | m / ft | Own nested space; districts as areas; streets as paths |
| `building` | ft / squares | Square grid; floors as separate maps in the same space, or as a floor switcher |
| `battle` | m / squares | Own nested space anchored at a battle note; opens in the battle view ([§9.6](#96-battles)) |
| `other` | any | Blank canvas: star charts, planes of existence, abstract relationship boards |

### 7.5 Link overlay

Toggled per map (toolbar button, shortcut `L`):

- **Edge sources**: body wikilinks, property links (relations) and, optionally, embeds. Each source can be switched on or off.
- **Edges drawn**: between features both visible on the current map **at the current time** (a relation that only held before 1038 isn't drawn in 1040). A link to a note placed in a **child space** ends at the child's anchor. A link to a note **not on this map** shows as a short stub plus a count badge ("+3 off-map").
- **Styling**: per relation from the schema (`allied with`: solid green; `at war with`: dashed red); plain body links are thin and grey. Arrowheads show direction; symmetric relations have none.
- **Clutter control**: modes **All**, **Selected** (only links of the selected notes, the default) and **Neighborhood** (selected plus N hops). Edges fade when zoomed out and curve slightly so parallel links stay apart.
- **Hovering an edge** shows the relation and where the link appears in the source note. Clicking it opens the source at that line.

### 7.6 Filtering

Filters apply to the map, the explorer, the timeline and search through **one shared query engine**.

**UI**: a filter bar of chips (Type ▾, Tag ▾, Region ▾, Property ▾, Time ▾, Text) plus an advanced text box. Filtered-out features can be **hidden** or **dimmed**.

**Query language**: small and readable, close to Obsidian search and Dataview:

```text
type in (city, town) and population >= 10000
tag:faction/red or ruler = [[Queen Isra]]
within [[Aldor]]                      -- geometric: inside Aldor's polygon
region = [[Aldor]]                    -- by property
linksTo [[The Silver Concord]]
not map-hidden and "harbor"           -- free text
active                                -- exists at the time cursor
between 0900 and 1040                 -- span overlaps this range
during [[The Salt War]]               -- span overlaps another note's span
part-of [[The Salt War]]              -- history hierarchy
participant [[Queen Isra]]
descendant-of [[Rodion]] and alive    -- also ancestor-of, kin-of [[X]] depth 2
allied-with [[House Aldor]]           -- any relation kind's own words
related-to [[Aleks]] via parent, spouse depth 3
path [[A]] to [[B]]                   -- the notes that connect them
```

Property comparisons use the value **at the time cursor**: `ruler = [[Queen Isra]]` matches Varn in 1040 but not in 1020.

**Region filtering** works two ways: by the `region` property, or geometrically with `within`. When they disagree, the **Consistency panel** lists the mismatch and offers a one-click fix in either direction. Worldbuilder never changes `region` silently when a marker moves.

**Saved filters** are stored in the map note's frontmatter (`default-filter`) or as named presets in `_worldbuilder/config.yaml`.

### 7.7 Layers, styling and labels

- **Layers** come from types (one layer per type by default), shape kinds (regions, routes, rivers), history renderers and saved filters. Each layer can be shown or hidden, ordered and given an opacity.
- **Zoom-dependent visibility**: `min-zoom` / `max-zoom` per type. **Importance scaling**: marker size by a property (e.g. population at the time cursor).
- **Labels**: placed with collision avoidance; area labels curve along the polygon's long axis (later polish); a font and halo per map.
- **Marker icons**: a built-in fantasy icon set, replaceable and extendable per world ([§4.9](#49-world-assets-and-overrides)). Color by type, or by any property (faction color, for example).
- **Appear / disappear animation**: when the time cursor crosses a note's `fc-date` or `fc-end`, its marker fades in or out (with a small "founded" or "destroyed" flourish during playback).

### 7.8 Other map tools

- **Hex/square grids** with coordinates (hex crawl support: a hex can be a note).
- **Routes and travel**: pathfinding along route shapes; travel time between two places.
- **Sketch pins**: quick pins without notes, stored in the map note's body as a `wb-pins` code block, promotable to notes with one click.
- **Export**: PNG/SVG/PDF of a map view at print resolution, at a chosen date, with legend, GM or player version.

### 7.9 In-app map editing

Users can draw maps in Worldbuilder, using an imported image either as a **stand-in background** until proper art exists, or as a **reference** to trace over.

**Art versus features.** Map art is *how the map looks* (coastlines, forest texture, mountain symbols). Features are *facts from notes* (cities, regions, borders). Art is stored in a sidecar `*.art.json` owned by the map note; features stay in notes. A river drawn as art can be **promoted** to a note (a River note with a `shape`) with one click when it deserves lore.

**Reference and background images**
- Import an image and place it in the map's space. Position, scale, rotate, crop and set opacity with handles.
- **Calibration**: click two points and enter the distance between them ("these mountains are 300 km apart"), or match two points to existing places. This sets the image's `bounds` in space units.
- Mark it **background** (shown in normal use and exports) or **reference** (shown only while editing; never exported, never in the player view).
- Several images per map are allowed (a sketch for the north, a scan for the south).

**Vector drawing tools**

| Tool | Result |
|---|---|
| Land / water brush | Paints land or water as polygons (merged with boolean union and difference); coastlines are drawn from the outline with configurable roughness and shoreline effects. |
| Terrain brush | Paints terrain areas (forest, desert, swamp, tundra) with pattern or texture fills and soft edges. |
| River tool | Draws a line that widens downstream; joins tributaries. |
| Stamp tool | Places symbols (mountains, trees, ruins) one at a time or scattered along a stroke or inside an area. |
| Road / path tool | Styled lines (road, trail, sea lane). |
| Decorative label | Text that isn't a note (sea names can also be notes). |
| Eraser, selection, layers panel | Edit and organize art layers: order, visibility, lock, opacity. |

Art is rendered as vector when zoomed in and **rasterized into tiles** by the backend for fast panning when zoomed out. Rasterization reruns in the background after edits.

**Art over time.** Coastlines rarely change, but a map note can hold dated art versions (`art@1100: "[[erathis-after-flood.art.json]]"`) using the same temporal-key mechanism as properties.

**Later:** procedural helpers (coastline from noise, mountain ranges along a ridge line, auto-scattered forests), and import from Wonderdraft / Inkarnate exports as background images.

---

## 8. Search, navigation and other views

- **Quick switcher** (Ctrl+O): fuzzy by title and alias, with type icons.
- **Command palette** (Ctrl+P).
- **Global search**: full text plus the query language in [§7.6](#76-filtering); results can be sent to a map or the timeline.
- **Explorer**: folder view **and** type view (all cities, grouped by region).
- **Table view**: a spreadsheet-style view of all notes of a type, with their properties at the time cursor; cells edit the notes directly.
- **Relationship graph**: a force-directed graph of notes, colored by type, with relation-labeled edges, the same filters as maps, and a time cursor.
- **Timeline view**: see [§9.8](#98-timeline-view).
- **Consistency panel**: broken links, invalid YAML, properties that don't match the schema, region/geometry mismatches, timeline contradictions ([§9.10](#910-consistency-checks-for-history)), placed notes whose space has no map, sync-conflict files.

---

## 9. Time and history

Time is the third pillar. Every view can be set to a date, the world's facts can change over time, and history notes show up on maps in ways that fit what they are: a battle is a site you can open and play back, a war is moving frontlines, a journey is a path with a traveler moving along it, a plague is an area that spreads.

### 9.1 Principles

- **History is note data.** Dates, dated property values, border versions and battle choreography are all in vault files. There is no hidden history database.
- **One time axis.** All dates convert to **world time** (an absolute day number, plus minutes for fine timing), so events written in different calendars can be compared, sorted and placed on one timeline.
- **Every map can have a time cursor.** The map shows the world at that date. "Timeless" mode shows everything.
- **Coarse in notes, fine in scenarios.** Notes carry day-level dates that Obsidian and Calendarium understand. Hour-and-minute choreography (battles) lives in scenario files.
- **Ordinary notes get history for free.** A city with `fc-date` and `fc-end` appears and disappears on the map; its `ruler@...` values change its link lines; its `shape@...` versions move its borders. No history note is required for that.

### 9.2 Calendars

Calendars are defined in `_worldbuilder/calendars/<id>.yaml`:

```yaml
# _worldbuilder/calendars/imperial.yaml
name: Imperial Reckoning
epoch-name: AE                 # "After Exile"
first-year: 1                  # no year 0
weekdays: [Sol, Lun, Mar, Mer, Jov, Ven, Sat, Ard]
months:
  - { name: Frostmere, days: 30 }
  - { name: Thawing,   days: 30 }
  - { name: Midsun Fest, days: 5, intercalary: true }   # not part of any week
  # ...
leap-days:
  - { month: Frostmere, every: 4, except-every: 100 }
eras:
  - { name: Age of Ash, from: 1, to: 311 }
  - { name: Age of Sails, from: 312 }
moons:
  - { name: Selis, cycle: 29.5, shift: 3 }
day-hours: 24
```

- **Multiple calendars** per world (the elves count differently). Each calendar maps to world time through its epoch, so the date picker can show a date in every calendar at once.
- **Fantasy Calendar / Calendarium import.** Worldbuilder reads calendar definitions from the plugin's settings file under `.obsidian/plugins/` and converts them, with a one-click re-import if the plugin's calendar changes. Worldbuilder's own calendar file is its source of truth; it warns if the two drift apart. Writing back to the plugin's settings is not done in v1.
- **Calendar editor** with a live preview of a year, so users can design calendars in the app.

### 9.3 Dates in notes

Dates use the **Fantasy Calendar / Calendarium keys**, so the same note shows up as an event in both apps:

```yaml
fc-date: 1040-03-12        # start (year-month-day in the note's calendar)
fc-end: 1040-03-12         # end, if different
fc-calendar: Imperial Reckoning   # only when not the default calendar
fc-category: battle        # optional, for Calendarium's colors
```

- **Partial dates** are allowed: `fc-date: 1040` (year), `fc-date: 1040-03` (month). They are drawn as spans covering the whole year or month, with soft edges.
- **Relative dates** (optional): `fc-anchor: "[[Battle of Greyford]] +3 weeks"` records what `fc-date` was worked out from. The absolute date is always written too, so other apps need not know the key. It is GM-only.
- **Uncertain dates**: `date-precision: approximate` draws the span with fuzzy, hatched ends and reads "c. 1040".
- Years are written **zero-padded to four digits** (`0312`), so text sorting matches time order in Dataview and in file listings.
- Meaning per type comes from the schema's `dates` labels: for a city, `fc-date` is *Founded* and `fc-end` *Destroyed*; for a character, *Born* and *Died*; for a battle, *Began* and *Ended*.
- Notes without dates exist "always" (from the start of time to the present and beyond).

**Calendarium rules (verified against its source in Phase 0):**
- Dates are always year-month-day. Months are numbered from 1 **counting intercalary months**, or given by name prefix (`1040-Thaw-12`). A leading minus means a negative year; a fourth segment orders events on the same day.
- `fc-start` is read as an alias of `fc-date`; `fc-ignore: true` hides a note from Calendarium. Worldbuilder reads both.
- `*` in any position, or `[a-b]` ranges, make a **repeating** event. Worldbuilder shows those as recurring markers on the timeline, not as spans.
- Calendarium shows partial dates on the **first day** of the year or month; Worldbuilder draws them as spans.
- **An unquoted year is misread**: `fc-date: 1040` reaches Calendarium as a number, and it treats it as a repeating event. Worldbuilder always writes partial dates as quoted strings (`fc-date: "1040"`), and the Consistency panel flags bare numbers with a one-click fix.

### 9.4 Temporal properties

Any property can carry **dated values** as extra keys of the form `key@date`:

```yaml
ruler: "[[Queen Isra]]"              # present value
ruler@1012: "[[King Aldric]]"
ruler@1038-04-02: "[[Queen Isra]]"
population: 42000
population@0900: 8000
population@1040: 42000
coords@1025: [1190.0, 880.5]          # the town was rebuilt further inland in 1025
shape@1040-06: "[[aldor.1040.geojson]]"
```

**Resolution rule.** The value of `key` at time T is the dated value with the latest date ≤ T. If dated values exist but T is before all of them, the value is **unknown** (shown as "—" with a tooltip). If there are no dated values, the plain value applies at all times. The plain value is the value at the **present** (`present` in config); the Consistency panel warns if it disagrees with the dated value in force at the present.

**Interpolation.** Schema fields marked `temporal: linear` (numbers like population) interpolate between dated values; `step` (the default) changes at the date.

**Why flat dated keys?** They stay editable in Obsidian's Properties panel, show up as ordinary fields in Dataview, and need no nested objects. The editor's history popover ([§5.3](#53-editor)) hides the raw keys for users who prefer a table.

**Dataview (verified in Phase 0):** Dataview keeps dated keys under their original name and under a canonical name without the `@`. In a query, write `row["ruler@1038"]` or `ruler1038`; a plain `ruler@1038` isn't a valid identifier.

> [!warning] Still to check by hand
> Whether Obsidian's Properties panel shows and edits `@` keys without renaming them (Phase 0 manual check 1). Fallback syntax if not: `ruler__1038`.

### 9.5 History note types and how they appear on the map

History notes are notes like any other, with types that extend `event`. Each type has a **map renderer** that decides how it looks on maps and the timeline. Users can create their own history types (a "Festival" type, a "Plague" type) by picking a renderer in the schema.

| Type | Examples | Time shape | Map renderer | What the user sees on a map |
|---|---|---|---|---|
| `event` | Coronation, discovery, assassination | instant or span | **pin** | A dated pin at its place (`at` or `coords`) that pulses as the time cursor passes it. |
| `battle` | Battle of Greyford | hours to days | **site + playback** | Crossed-swords site marker with the sides' colors and outcome; when zoomed in, the battle can be played inline or opened in the battle view ([§9.6](#96-battles)). |
| `war` / `campaign` | The Salt War | months to years; contains battles | **theater** | Territory control areas that shift over time, army routes as arrows, its battles appearing in sequence, a frontline. |
| `journey` | Isra's Exile, a trade voyage, a migration | span with waypoints | **path** | The route drawn progressively, with a moving token for the travelers and a fading trail behind it. |
| `spread` | The Grey Plague, a wildfire, a flood | span | **area over time** | An area that grows, moves and shrinks between keyframes, with intensity shown by opacity or a heat ramp. |
| `reign` / `era` / `dynasty` | Reign of Aldric, Age of Sails | span | **band** | A band on the timeline; on the map, optionally tints the regions the ruler controlled during the span. |
| `treaty` / `border change` | Treaty of Thessa | instant | **change marker** | Highlights the regions whose `shape@date` versions change at this date, with a before/after toggle. Borders switch at the date; during playback a brief outline flash marks the change. |
| *(implicit)* | Founding, destruction, birth, death | instant | **appear / disappear** | Comes from ordinary notes' `fc-date` / `fc-end`; markers fade in or out. |

**Common rules for all history renderers**

- **Active window.** A history note is drawn while the time cursor is inside its span. After it ends, it **lingers** and fades for a duration set per type and zoom (at world zoom, a battle stays visible for about a year so it doesn't flash by; zoomed in, for a day).
- **Timeless mode.** All history notes show as small static pins, colored by type, filterable like everything else.
- **Location.** `at: "[[Varn]]"` places an event at a place note (and follows it if the place moves); `coords` places it directly; journeys, wars and spreads get their geometry from their scenario.
- **Hierarchy.** `part-of` nests history notes (battle → war). The war's theater shows its battles; the timeline nests them.
- **Participants.** `participants` links factions, characters and armies. A character's own timeline lists the events they took part in, and a "where was X at T" query uses journeys, scenarios and event locations.
- **Selection.** Clicking a history marker opens a card with date, participants, outcome and a short summary from the note, plus **Play** if it has a scenario.

### 9.6 Battles

Battles are the most advanced history feature: a battle note can show **important locations, unit positions and movements**, and the user can **scrub through the battle** like a video, phase by phase, minute by minute.

#### 9.6.1 The battle note

```markdown
---
type: battle
fc-date: 1040-03-12
fc-category: battle
part-of: "[[The Salt War]]"
space: world
coords: [1310.0, 912.5]                # the battle site on the world map
battle-map: "[[Greyford Field]]"       # the detailed battlefield map (nested space)
scenario: "[[greyford.scenario.json]]"
participants: ["[[Kingdom of Aldor]]", "[[Belmark Compact]]", "[[Queen Isra]]", "[[Lord Cerrin]]"]
sides:
  - "[[Kingdom of Aldor]]"
  - "[[Belmark Compact]]"
victor: "[[Kingdom of Aldor]]"
casualties: 3400
---

# Battle of Greyford

The decisive battle of [[The Salt War]], fought at the ford of the Grey River.

## Crossing at dawn
Under cover of river fog, Aldor's pikes crossed at the shallow ford...

## The flank charge
Belmark's cavalry swung around the Hollow Ridge...

## Rout
After [[Lord Cerrin]] fell, the Belmark centre broke...
```

The note holds the summary facts (date, sides, outcome) that Obsidian, Dataview and Calendarium can use. The headings form the **narrative**, which phases in the scenario link to. The detailed choreography lives in the scenario file.

**Important locations** inside the battle (the ford, the Hollow Ridge, the mill) are either:
- **landmark notes** placed in the battlefield space (`space: greyford-field`), when they deserve lore and links, or
- **points of interest** inside the scenario file, for quick labels that don't.

#### 9.6.2 The scenario file

```json
{
  "format": "worldbuilder-scenario/1",
  "note": "[[Battle of Greyford]]",
  "space": "greyford-field",
  "calendar": "imperial",
  "start": "1040-03-12T05:30",
  "end": "1040-03-12T14:00",
  "sides": {
    "aldor":   { "faction": "[[Kingdom of Aldor]]", "color": "#2e6fd1" },
    "belmark": { "faction": "[[Belmark Compact]]",  "color": "#c0392b" }
  },
  "phases": [
    { "id": "p1", "name": "Crossing at dawn", "start": "05:30", "end": "08:00",
      "narrative": "[[Battle of Greyford#Crossing at dawn]]" },
    { "id": "p2", "name": "The flank charge", "start": "08:00", "end": "11:00",
      "narrative": "[[Battle of Greyford#The flank charge]]" },
    { "id": "p3", "name": "Rout", "start": "11:00", "end": "14:00",
      "narrative": "[[Battle of Greyford#Rout]]" }
  ],
  "pois": [
    { "id": "ford", "name": "Greyford", "pos": [410, 520] },
    { "id": "ridge", "name": "Hollow Ridge", "note": "[[Hollow Ridge]]", "pos": [690, 240] }
  ],
  "units": [
    {
      "id": "u1", "name": "Varn Pikes", "note": "[[Varn Pikes]]", "side": "aldor",
      "kind": "infantry", "strength": 1200, "formation": { "width": 180, "depth": 30 },
      "track": [
        { "t": "05:30", "pos": [380, 640], "facing": 0 },
        { "t": "07:00", "pos": [415, 500], "facing": 10, "path": [[400, 580], [410, 540]] },
        { "t": "09:30", "pos": [450, 430], "facing": 20, "strength": 1050, "status": "engaged" },
        { "t": "12:00", "pos": [520, 330], "strength": 980 }
      ]
    },
    {
      "id": "u7", "name": "Belmark Lancers", "side": "belmark", "kind": "cavalry",
      "strength": 600, "secret-until": "08:10",
      "track": [
        { "t": "05:30", "pos": [760, 180], "status": "hidden" },
        { "t": "08:10", "pos": [700, 260], "status": "charging" },
        { "t": "09:00", "pos": [480, 420], "status": "engaged", "strength": 410 },
        { "t": "11:20", "pos": [800, 120], "status": "routed", "strength": 190 }
      ]
    }
  ],
  "areas": [
    { "id": "fog", "kind": "weather", "label": "River fog",
      "keys": [ { "t": "05:30", "shape": "fog-dawn" }, { "t": "08:00", "shape": "fog-thin", "opacity": 0.3 },
                { "t": "08:30", "opacity": 0 } ] }
  ],
  "annotations": [
    { "kind": "arrow", "side": "belmark", "from": "08:10", "to": "09:00",
      "path": [[700, 260], [600, 350], [480, 420]], "label": "Flank charge" }
  ],
  "moments": [
    { "t": "10:45", "text": "Lord Cerrin falls", "note": "[[Lord Cerrin]]", "pos": [470, 400] }
  ],
  "camera": [
    { "t": "05:30", "center": [420, 560], "zoom": 3 },
    { "t": "08:10", "center": [600, 330], "zoom": 2 }
  ],
  "shapes": { "fog-dawn": [[...]], "fog-thin": [[...]] }
}
```

Elements:

| Element | Purpose |
|---|---|
| `start`, `end` | The battle's time range. Times inside use `HH:MM` for the start day, `D2 HH:MM` for later days, or full dates. |
| `sides` | Sides with faction links and colors. |
| `phases` | Named spans with links to narrative headings in the note. |
| `pois` | Points of interest: labelled key locations, optionally linked to landmark notes. |
| `units` | Military units (or ships, monsters, heroes). Optional link to a unit, army or character note. `kind` picks the symbol; `formation` sets the block's footprint. |
| `track` | Keyframes per unit: position, facing, strength, status (`hidden`, `marching`, `engaged`, `charging`, `routed`, `destroyed`), optional `path` the unit follows to reach this keyframe. |
| `areas` | Keyframed polygons: weather, fire, flooding, control zones, smoke. Shapes interpolate between keyframes. |
| `annotations` | Classic battle-map drawings with a time range: attack arrows, defensive lines, labels. |
| `moments` | Instant events ("Lord Cerrin falls"), shown as a pin and a toast when playback passes them, linked to notes. |
| `camera` | Optional camera keyframes for **presentation mode**: playback moves the view to show what matters. |
| `secret`, `secret-until` | GM-only elements, or elements hidden from players until a time in the battle (an ambush). |

**Interpolation.** Between keyframes a unit moves along its `path` if given, otherwise in a straight line, at constant speed with optional easing; facing turns smoothly; strength interpolates linearly; status changes at the keyframe. Missing data **holds** the last state. Segments marked `uncertain: true` draw dashed.

#### 9.6.3 Battle view and scrubbing

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│ Battle of Greyford · 12 Frostmere 1040 AE           [Present] [GM ▾] [⤢]     │
├──────────────────────────────────────────────────────────┬───────────────────┤
│                    Hollow Ridge                          │ PHASE 2           │
│                 ◤◤ Belmark Lancers  (410)                │ The flank charge  │
│                    ╲╲  ⇘ "Flank charge"                  │                   │
│      ▭▭▭ Varn Pikes (1050) ◀── engaged                   │ Belmark's cavalry │
│        ░░░ river fog ░░░                                 │ swung around the  │
│   ~~~~~~~~~~~~ Greyford ~~~~~~~~~~~~~~~~~                │ Hollow Ridge...   │
│                                                          │                   │
│                                                          │ STRENGTH          │
│  [trails ✓] [arrows ✓] [labels ✓] [follow: none ▾]       │ Aldor   ███████▏  │
├──────────────────────────────────────────────────────────┤ Belmark ████▍     │
│ ◀◀  ▶  ▶▶   1 min = 1 s ▾   09:14                        │                   │
│ |── Crossing at dawn ──|──── The flank charge ●───|── Rout ──|               │
│ 05:30        ◆   ◆      08:00   ◆  ◆         10:45 ✝      14:00              │
└──────────────────────────────────────────────────────────┴───────────────────┘
```

- **Playback bar**: play/pause, speed presets (1 min = 1 s, 10 min = 1 s, …), step to the previous or next keyframe or moment, loop the current phase.
- **Scrubbing**: drag the playhead anywhere; the battlefield updates every frame. The bar is split into **phases** (colored segments with names) and shows **moments** (✝, ★) and keyframes (◆) as ticks. Clicking a phase jumps to its start.
- **Narrative sync**: the side panel shows the narrative section for the current phase and scrolls as phases change; clicking a heading in the note jumps the playhead to that phase.
- **Live statistics**: strength per side over time, as a small chart with the playhead marked; casualties so far.
- **Trails and arrows**: units leave fading trails; per-phase movement arrows (in the style of a history-book battle map) are generated automatically from the tracks and can be edited or replaced by hand-drawn annotations.
- **Summary mode**: a static, history-book-style diagram of the whole battle (or one phase): numbered phases, movement arrows per side, final positions. Exportable as PNG/SVG for a book or handout.
- **Presentation mode**: full screen, camera follows its keyframes, secrets filtered for players; for a reading or a session.
- **Inline playback on the world map**: zoomed in on the site, a battle can play inside the world map (projected through the nested battlefield space), so readers see it in context.

#### 9.6.4 Editing a battle

Battle editing works like simple animation software:

- **Dope sheet**: below the map, one lane per unit and area, with keyframes as diamonds on a time axis; drag diamonds to retime, select several to shift together.
- **Record mode**: with record on, moving, rotating or resizing a unit at the playhead creates or updates a keyframe at that time.
- **Path drawing**: draw a route for a unit and give a speed, or a start and end time; Worldbuilder creates the keyframes along the path.
- **Groups**: group units into a wing or army and move them together while keeping formation.
- **Templates**: unit kinds with default symbols, footprint and march speed per type schema (`army.yaml`); common formations (line, column, wedge, square).
- **Snap**: units snap to roads and fords; facing can snap to the direction of travel.
- **Helpers**: "Hold position until…", "Retreat along the reverse path", "Copy state from previous phase".
- **Units as notes**: a unit can be created from or promoted to a note (`Varn Pikes.md`), which can then link to its commander, its history and its other battles.

#### 9.6.5 From world scale to battle scale

- The **war** note's scenario moves **armies** across the world space over days and weeks. When an army arrives at a battle site on the battle's date, the war theater shows the battle marker light up.
- Army notes link to their battle units, so the Consistency panel can check that an army's strength before the battle matches its units' starting strength (a hint, not an error).
- Drill-down keeps time in sync: scrubbing the war to 12 Frostmere 1040 and double-clicking the Greyford marker opens the battle at its start; leaving the battle returns to the war at the battle's end.

#### 9.6.6 Field battles and skirmishes

The same scenario format, playback engine and editor serve two scales. A scenario's `scale` sets the editor's defaults; nothing else differs in the data.

| | `scale: field` | `scale: skirmish` |
|---|---|---|
| Typical use | Armies of hundreds or thousands | A handful of characters and monsters, like a tabletop battle map |
| What a unit is | A block (regiment, wing, fleet) with a `formation` footprint and `strength` | A **token**: one character, creature or object, usually linked to its note, shown with portrait or symbol |
| Space and grid | Battlefield in metres, no grid | Square or hex grid from the battle map; tokens snap to cells |
| Time | Clock times (`"07:00"`, `"D2 06:30"`) | **Rounds and turns** (`"R3"`, `"R3:2"` for the second turn in round 3), with `round-length` (e.g. 6 s) so rounds map onto world time |
| Unit state | Strength, facing, formation, status (engaged, routed…) | Hit points or a simple wound track, conditions (prone, stunned, hidden), facing optional |
| Annotations | Attack arrows, defensive lines | Attack lines, spell and effect areas (cones, circles), movement paths with cell counts |
| Playback | Smooth, by minutes; phases | Steps by turn and round, with an **initiative order** panel; smooth movement within a turn |
| Statistics | Strength per side | Hit points per token, who is down |

**Mixed scales** are allowed: a field battle can include tokens for heroes (a duel inside the larger battle), and a skirmish can be a nested child of a field battle (the fight at the mill during the Battle of Greyford), opened by drill-down with the time cursor kept in sync.

Skirmish-specific tools: drag a token to move it with the distance shown in cells; record a turn as one keyframe; "next turn" advances the playhead and highlights the next token in initiative order. Worldbuilder records what happened; it doesn't enforce any game system's rules.

### 9.7 Wars, journeys and spreads

These history types reuse the **same scenario format and playback engine** as battles, with defaults suited to their scale:

| Type | Typical time unit | Main scenario elements | Notes |
|---|---|---|---|
| `war` / `campaign` | days, weeks | Army units with tracks across the world space; `control` areas (territory owned by each side, keyframed); battle markers (linked battle notes); frontlines as annotations | Control areas can be **committed** as new dated shape versions (`shape@date`) of the region notes when the war ends, so borders update after the war. |
| `journey` | hours, days | One or more travelers (`note` links to characters or ships) with tracks; waypoints linked to place notes; camp and event moments | A **simple journey** needs no scenario: a `stops` list of place links with optional dates, drawn as a path. A scenario is added when finer timing is wanted. |
| `spread` | days, months | Keyframed areas with intensity; moments (outbreak in Varn) | Areas can be drawn as keyframes or **grown automatically** from a source along routes at a set speed (later). |

The time bar on any map **plays world history** using these engines together: as the cursor runs through the 1040s, Isra's exile route crawls along the coast, the Salt War's frontline shifts, Greyford flashes, and Aldor's border changes when the Treaty of Thessa is signed.

### 9.8 Timeline view

A dedicated, zoomable timeline view, from millennia down to minutes:

- **Lanes** grouped by type, faction, region, character or a custom property; nested history notes (war → battles) are drawn as nested bars.
- Event notes with the same non-empty `timeline-group` value share a timeline row and their instant markers/labels are laid out in sequence; this changes only their display, not their dates.
- **Eras and reigns** as background bands; calendar labels (years, months, intercalary days, moon phases at fine zoom).
- **Editing**: drag a bar to move it (writes `fc-date` / `fc-end`), drag its ends to resize, drag on an empty lane to create a new history note of that lane's type.
- **Dated property changes** appear as small ticks on a note's lane ("ruler → Queen Isra, 1038").
- **Chronicle**: the same history as one dated list, to read, edit in place and copy as Markdown, for the GM or as players know it (HISTORY-UX.md §6).
- **Linked time cursor**: the timeline and any number of maps can share a time cursor (a **sync group**). Moving one moves the others, so a map and a timeline side by side tell the story together.
- **Filters**: the same query language and filter chips as maps.
- **Character lifelines**: a lane per character from birth to death, with events they took part in and their location over time (from journeys and scenarios).

### 9.9 Time controls on every map

```text
│ ⏮  ▶  1 yr/s ▾   ◀ 12 Frostmere 1040 AE ▶   [Timeless]  [Sync: Main ▾]          │
│ |0900────|1000─────────|1038 ▲ Isra crowned──|1040 ● ──|present                  │
```

- A collapsible **time bar** under every map: date display in the map's calendar, step buttons (by day, month, year, era or next event), play at a chosen rate, and a mini-timeline showing event density so busy periods are easy to find.
- **Time window**: show only history from the last N years before the cursor (with older events fading), to avoid clutter when playing centuries.
- **Bookmarks**: named dates ("Start of the campaign", "Present") stored in config, shown on all time bars.
- **Present** button returns to the world's present date.

### 9.10 Consistency checks for history

The Consistency panel adds time checks (all are warnings the user can dismiss):

- A participant takes part in an event after their `fc-end` (dead, destroyed) or before their `fc-date`.
- A history note lies outside the span of the note it is `part-of`.
- An event takes place at a place that doesn't exist yet or anymore.
- A character is in two places at once (overlapping journeys or scenarios).
- A temporal property's plain value disagrees with its dated value at the present.
- A date no longer matches the note it was set relative to (`fc-anchor`).
- An army's track arrives at a battle site after the battle began.
- Scenario links to notes that no longer resolve.
- Two sessions cover overlapping in-world dates without being marked as a flashback ([§9.11](#911-sessions-and-play-history)).

### 9.11 Sessions and play history

For game masters, a **session note** records one play session: when it was played in the real world and which in-world dates it covered. The timeline can then show what the party has played through.

```markdown
---
type: session
session: 12
played-on: 2026-12-10          # real-world date (ISO, so Dataview reads it as a date)
fc-date: 1040-03-10            # in-world start of the session
fc-end: 1040-03-14             # in-world end
party: "[[The Grey Company]]"
places: ["[[Varn]]", "[[Greyford]]"]   # visited, in order
flashback: false               # true if it plays out earlier in-world time
---

# Session 12: Fog on the River

The party reached [[Varn]] and joined the march to [[Battle of Greyford|Greyford]]...
```

What sessions add:

- **"Played through" on the timeline**: a **Sessions** lane with one bar per session at its in-world span, and a shaded band over every lane covering all in-world time played so far. The rest of the timeline is the GM's unplayed history and plans.
- **Party position**: the time bar gets a **Last session** bookmark (the in-world end of the latest session). The party's route across sessions is drawn on the map from the `places` lists, as a journey that grows session by session.
- **Session strip**: a real-world view listing sessions by `played-on`, with their in-world dates, so the GM can see both clocks side by side ("we played 12 sessions over 4 months; the party lived 3 weeks").
- **Reveals**: secrets with `revealed-in: "[[Session 12]]"` are listed on the session note ("Revealed this session"), and "preview as player at session N" uses session order.
- **Calendarium**: sessions have `fc-date`, so they also show up in Calendarium's calendar at their in-world dates.
- **New session** command: creates the next session note from a template, numbered, with `played-on` set to today and `fc-date` set to the previous session's `fc-end`.

---

## 10. Secrets and player view

Game masters need GM-only information next to what players may see. Secrets are marked **in the notes**, so they also work in Obsidian, and are filtered out of every player-facing view and export.

### 10.1 Marking secrets

| Level | How | Obsidian behavior |
|---|---|---|
| Whole note | `secret: true` | Ordinary property |
| Body block | `> [!secret]` callout | Shows as a callout (themable) |
| Inline text | `%% comment %%` | Obsidian already hides comments in reading view |
| Property | Schema field with `secret: true`, or listed in `config.yaml` `secret-properties` | Ordinary property |
| Link target | Links to a secret note show as plain text (no title leak if the link has display text; otherwise "an unknown place") | n/a |
| Map element | Secret notes, secret layers, art layers marked GM-only, reference images | n/a |
| Scenario element | `secret: true` or `secret-until` on units, areas, annotations, moments | n/a |
| Whole folder | `secret-folders` in config (e.g. `GM/`) | n/a |

**Reveals.** `revealed-in: "[[Session 12]]"` marks a secret as now known to players. The player view and exports respect reveals; the GM can preview "what players knew as of Session 8".

### 10.2 GM and player modes

- The app always runs in **GM mode** by default, with secrets shown and marked by a subtle badge.
- **Preview as player** toggle shows any view exactly as players would see it.

### 10.3 Player view (second window)

A separate window, meant for a second screen or a shared screen in a call:

- Shows a map, the timeline or a battle playback with **all secrets removed**.
- The GM controls it from the main window: "send this view", "follow my viewport", "follow my time cursor", or "player controls" (players can pan and open non-secret notes).
- Live reveals: marking a note revealed (or ticking "show") appears in the player view immediately.
- Optional **fog of war** (later): areas revealed by the party's travels.

### 10.4 Read-only player website (stretch goal)

A static export (HTML, JavaScript, map tiles and JSON) of the world as players know it: wiki pages for non-secret notes, maps with time bars, timelines and battle playbacks. The output is a folder of static files; the user copies it wherever they like (any static web host, a shared drive). Worldbuilder doesn't publish to any host itself.

By default the export shows history only up to the **last session's** in-world date, so players don't see the future; the GM can choose another cutoff.

> [!important] Secrets are removed before export, not hidden after
> The export is built from the secrets-filtered index; secret notes, blocks, properties, scenario elements and GM-only images are **never written** to the output. A test scans every exported file for content from secret fixtures. Hiding secrets with CSS or client-side logic is not acceptable.

---

## 11. Architecture

### 11.1 Technology stack

| Layer | Choice | Why |
|---|---|---|
| Shell | **Tauri 2** (Rust) | Native file access and watching, small installer, fast image tiling and art rasterizing in Rust. Electron is the fallback if a needed library only exists for Node. |
| UI | **React + TypeScript**, Vite | Mature ecosystem; matches Leaflet and CodeMirror integrations. |
| State | Zustand stores fed by core events | Simple, works outside React (map layers, playback). |
| Editor | **CodeMirror 6** | Same family as Obsidian; strong Markdown extensions. |
| Markdown | `unified` / `remark` with Obsidian syntax plugins (wikilinks, callouts, embeds, comments) | Rendering and link extraction; never used to re-write bodies. |
| YAML | `yaml` (eemeli) `Document` API | Edits keep comments, order and style. |
| Maps | **Leaflet** + `CRS.Simple`, Leaflet-Geoman, supercluster | Proven for fantasy maps. |
| Animation layer | **PixiJS** (WebGL) overlay | 60 fps playback of units, areas and trails. |
| Geometry | `rbush` (spatial index), `polygon-clipping` (boolean ops for art and areas), `flubber` (shape interpolation) | Viewport queries, art editing, morphing scenario areas (fog, plague) between keyframes. Region borders don't morph; they switch at their date. |
| Time index | Interval tree (in core) | "Active at T" queries in under a millisecond. |
| Search | MiniSearch (in-process) | Enough for 10k notes; Tantivy in Rust if needed. |
| Dataview queries | Own evaluator for the common DQL subset, built on the core index | No runtime dependency on the plugin. |
| Cache | SQLite (via Tauri plugin) | Fast warm starts. |
| Tests | Vitest, fast-check, Playwright (through Tauri WebDriver) | Unit, property-based, golden-file and end-to-end. |

### 11.2 Packages

```text
worldbuilder/
├── packages/
│   ├── core/          # vault model, parser, link resolver, index, query engine,
│   │                  # mutation pipeline, schemas, secrets filter. No DOM, no Tauri.
│   ├── time/          # calendars, date parsing/formatting, world time, temporal
│   │                  # property resolution, interval index. No DOM.
│   ├── history/       # scenario model, validation, interpolation, playback clock,
│   │                  # auto-generated arrows, summary diagrams. No DOM.
│   ├── map/           # map view: Leaflet layers, PixiJS animation layer, history renderers
│   ├── mapart/        # vector art model, drawing tools, rasterization requests
│   ├── editor/        # CodeMirror setup and Obsidian syntax extensions
│   ├── ui/            # React app shell: panes, panels, timeline view, battle view, dialogs
│   └── export/        # map/diagram export; static player website (stretch)
├── src-tauri/         # Rust: file service, watcher, atomic writes, tiling, SQLite
└── fixtures/vaults/   # test vaults, including Obsidian- and Calendarium-written notes
```

### 11.3 Core interfaces (sketch)

```ts
interface FileService {            // implemented by Tauri backend, or in-memory for tests
  read(path: string): Promise<FileContent>;          // bytes + hash + mtime
  write(path: string, content: string, expectHash?: string): Promise<WriteResult>;
  rename(from: string, to: string): Promise<void>;
  delete(path: string, toTrash: boolean): Promise<void>;
  watch(onEvents: (e: FileEvent[]) => void): Unsubscribe;
}

/** Absolute time: days since the world epoch, plus minutes into that day. */
interface WorldTime { day: number; minute?: number }

interface Calendar {
  id: string;
  parse(text: string): WorldDate | ParseError;      // "1040-03-12", "1040", "D2 06:30"
  format(date: WorldDate, style?: DateStyle): string;
  toWorld(date: WorldDate): WorldTime;
  fromWorld(t: WorldTime): WorldDate;
}

interface Note {
  path: string;
  title: string;
  type: string;
  properties: Record<string, unknown>;    // raw parsed view, including key@date entries
  links: Link[];
  span?: { from?: WorldTime; to?: WorldTime; precision: Precision };
  place?: PlaceRef;                        // coords in a space, or `at` link
  shape?: string;
  scenario?: string;
  secret: SecretInfo;
  hash: string;
  errors: ParseError[];
}

interface TimeEngine {
  valueAt(note: Note, key: string, t: WorldTime | "timeless"): unknown;
  placeAt(note: Note, t: WorldTime | "timeless"): ResolvedPlace | undefined;
  activeAt(t: WorldTime, space?: string, linger?: Duration): Note[];
}

interface Playback {
  load(scenario: Scenario): void;
  stateAt(t: WorldTime): ScenarioFrame;   // positions, facings, strengths, areas, visible annotations
  play(rate: number): void;
  pause(): void;
  seek(t: WorldTime): void;
  onFrame(cb: (frame: ScenarioFrame) => void): Unsubscribe;
}

type Mutation =
  | { kind: "setProperty"; path: string; key: string; value: unknown }   // key may be "ruler@1038"
  | { kind: "deleteProperty"; path: string; key: string }
  | { kind: "editBody"; path: string; changes: TextChange[] }
  | { kind: "create"; path: string; template?: string; properties?: Record<string, unknown> }
  | { kind: "rename"; from: string; to: string; updateLinks: boolean }
  | { kind: "writeShape"; path: string; geojson: GeoJSON.Feature }
  | { kind: "patchScenario"; path: string; ops: ScenarioOp[] }           // add/move/delete keyframe, unit, area...
  | { kind: "patchArt"; path: string; ops: ArtOp[] };

interface Vault {
  index: VaultIndex;                                  // queries, subscriptions
  time: TimeEngine;
  apply(mutations: Mutation[], label: string): Promise<CommandResult>;  // one undo step
  undo(): Promise<void>;
  redo(): Promise<void>;
}
```

Every change, whether from the editor, the map, the timeline, the battle editor or a table cell, becomes a list of `Mutation`s applied through `Vault.apply`. That one path handles concurrency checks, atomic writes, echo suppression and undo.

`Playback.stateAt` is a **pure function** of the scenario and a time: scrubbing backwards is as cheap as playing forwards, and the same function serves live playback, summary diagrams, inline world-map playback and exports.

### 11.4 Performance targets

| Measure | Target |
|---|---|
| Cold open, 10,000 notes | < 5 s to usable; index finishes in the background |
| Warm open | < 1 s |
| External edit → map update | < 200 ms |
| Map pan/zoom with 5,000 markers | 60 fps on a mid-range laptop |
| Time cursor move on a world map (10,000 notes) → redrawn | < 16 ms (one frame), so scrubbing is smooth |
| Battle playback, 300 units + 100 areas/annotations | 60 fps, including scrubbing backwards |
| Drag end → file written | < 100 ms |
| Memory, 10,000-note vault | < 500 MB |

---

## 12. UX outline

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│ ◧  Erathis ▾   [Quick switch…]                    GM ● Player view ⧉  ⟲ ⟳ ⚙   │
├────────────┬─────────────────────────────────────────────┬───────────────────┤
│ EXPLORER   │  [World Map] [Timeline] [Battle of Greyford]│ VARN (city)       │
│ ▸ Maps     │  ┌───────────────────────────────────────┐  │ ┌───────────────┐ │
│ ▸ Places   │  │ Type▾ Tag▾ Region▾ Time▾  [query]     │  │ │ population 42k│ │
│ ▸ People   │  ├───────────────────────────────────────┤  │ │ ruler: Isra ⏱ │ │
│ ▸ History  │  │        ·  ▲ Varn ─────── ▲ Thessa     │  │ └───────────────┘ │
│            │  │     ░░░░░░░░░       ⚔ Greyford        │  │ Varn is the       │
│ BY TYPE    │  │     ░ Aldor ░  ┄┄┄➤ Isra's exile      │  │ largest port on   │
│ ▸ city 42  │  │     ░░░░░░░░░                         │  │ the Grey Coast…   │
│ ▸ battle 9 │  │ [layers] [links L] [measure] [lock]   │  │ TIMELINE          │
│            │  ├───────────────────────────────────────┤  │ 0312 founded      │
│ UNPLACED 7 │  │ ⏮ ▶ 1yr/s  12 Frostmere 1040 AE  ⏭   │  │ 1038 ruler→Isra   │
│            │  │ |0900──|1000────|1038─▲──|1040●|now   │  │ 1040 ⚔ Greyford   │
│            │  └───────────────────────────────────────┘  │ BACKLINKS (12)    │
├────────────┴─────────────────────────────────────────────┴───────────────────┤
│ World › Aldor › Varn       1 px = 0.8 km      3 conflicts · 2 warnings       │
└──────────────────────────────────────────────────────────────────────────────┘
```

- The **"Unplaced" list** in the explorer shows notes of placeable types that have no location yet, ready to drag onto the map.
- Panes are dockable: map + note side by side is the default; map + timeline with a shared time cursor is the "history" layout; full-screen map for sessions.
- Keyboard-first: every map, timeline and playback action has a shortcut and a command palette entry (Space = play/pause, `,` `.` = step, `[` `]` = previous/next phase).
- Light and dark themes.

---

## 13. Error handling, safety and privacy

- **Never lose user data.** Deletes go to the system trash (or Obsidian's `.trash` folder, following the vault setting). Atomic writes prevent half-written files. Invalid YAML is never overwritten; invalid scenario or art files open read-only with the error shown.
- **Bulk operations preview first.** Renames touching many files, schema migrations, "commit war results to borders" and "fix all" actions show a list of affected files before running.
- **Snapshots (optional).** Before any bulk operation, Worldbuilder can copy the affected files to the cache folder outside the vault (`snapshots/`), kept for a set number of days.
- **Secrets never leak into player outputs** ([§10.4](#104-read-only-player-website-stretch-goal)).
- **Fully offline.** No telemetry and no network access, except optional update checks.
- **Path safety.** All file operations are confined to the vault root (no `..` escapes, no symlinks out of the vault).

---

## 14. Testing strategy

| Layer | Approach |
|---|---|
| Round-trip fidelity | **Golden files**: for each fixture note, parse → no-op save gives identical bytes; parse → set one property changes only that property's lines; adding `key@date` inserts in the right place. Fixtures include notes written by Obsidian's Properties panel, Calendarium, Templater, Dataview and Excalidraw, with CRLF, BOM, comments and odd quoting. |
| Property-based tests | Random frontmatter documents and edit sequences (fast-check): applying an edit and its inverse gives the original bytes. Same for scenario patches. |
| Calendars | Date ⇄ world time round-trips for every day of many years, leap rules, intercalary days, multiple calendars; parity with Calendarium's interpretation of `fc-date` on a recorded set of cases. |
| Temporal resolution | Tables of (dated values, T) → expected value, including unknown-before-first, interpolation and partial dates. |
| Playback | `stateAt` checked at keyframes and between them; scrubbing forwards and backwards gives identical frames; visual snapshots of summary diagrams. |
| Link resolution | A table of cases checked against Obsidian's actual behavior, including ambiguous names, aliases, folders and links inside scenario files. |
| Watcher and concurrency | Integration tests with a real temp vault: external writes during drags and keyframe edits, rapid renames, sync-conflict files, delete while open. |
| Secrets | Fixture vault full of marked secrets; every player view and export is scanned for secret strings. |
| Dataview evaluator | Recorded query results from Dataview on fixture vaults compared to Worldbuilder's results. |
| End-to-end | Playwright: create a city on the map → check the file; edit `coords` in the file → marker moves; create a battle, record keyframes, scrub → positions correct. |
| Manual Obsidian check | Before each release, a checklist run with Obsidian (Dataview and Calendarium installed) open on the same vault. |

---

## 15. Roadmap

```mermaid
gantt
    dateFormat YYYY-MM-DD
    axisFormat %b %y
    section Foundation
    P0 Technical spikes              :p0, 2027-01-04, 3w
    P1 MVP notes + one map           :p1, after p0, 6w
    P2 Maps at every scale           :p2, after p1, 6w
    section Time
    P3 Time foundation               :p3, after p2, 6w
    section Geometry and art
    P4 Shapes and in-app map editing :p4, after p3, 7w
    section History
    P5 Scenarios and battles         :p5, after p4, 8w
    section Players
    P6 Secrets, player view, polish  :p6, after p5, 6w
```

Dates are placeholders for sequencing, not commitments.

**Phase 0: Spikes (de-risk).**
- YAML round-trip with the `yaml` Document API against 50+ notes, including `key@date` keys; check Obsidian and Dataview accept `@` in property names.
- Tauri watcher + atomic write + echo suppression while Obsidian has the vault open.
- Leaflet `CRS.Simple` with a 16k tile pyramid and 5,000 canvas markers; PixiJS overlay animating 300 units at 60 fps while scrubbing.
- Calendar engine prototype; confirm Calendarium's `fc-date` formats and calendar settings file layout.
- Check which sync tools carry the Worldbuilder folder, to settle the default folder name ([§4.10](#410-what-syncs-and-what-stays-on-this-device)).
- **Status: done** (2026-12-14). All spikes passed; results and remaining manual checks are in [PHASE0.md](PHASE0.md).
- Exit criteria: all spikes meet their targets, or the fallback is chosen (Electron, alternative temporal key syntax, alternative renderer).

**Phase 1: MVP.** Open a vault, index it, explorer, note editor (CodeMirror + properties form), one map per space, markers from `coords`, drag to move, create a note from the map, live updates from Obsidian edits, undo/redo.
*Done when:* a user can keep Obsidian and Worldbuilder open together, edit a city in either one, and see the change in the other within a second, with no file damage across the golden suite.
- **Status: built** (2026-12-14). Everything in the list above works; checked end to end in the web build and covered by 25 core tests and 6 Rust tests. Outside edits appear in 110–310 ms. The native window's file calls and a real Obsidian session still need a manual pass. Details, numbers and what was left for Phase 2 are in [PHASE1.md](PHASE1.md).

**Phase 2: Maps at every scale.** Multiple maps, map notes, nested spaces with anchors and drill-down, type schemas and the schema editor, layers and styles, per-world asset overrides and the asset manager, filter bar and query language, link overlay, quick switcher and search, basic `secret` flag respected (badges, hidden from exports).

- **Status: built** (2026-12-14). Everything in the list above works in the web build except exports, which come in Phase 5; `playerSafe()` is ready for them. Covered by 37 core tests and 7 Rust tests. At 10,000 notes, queries take about 1 ms and search 33 ms. Asset packs, undo for icon changes and the native-window pass are still open. Details are in [PHASE2.md](PHASE2.md).

**Phase 3: Time foundation.** Calendars (editor, Calendarium import), `fc-*` dates, partial and approximate dates, temporal properties with the history popover, time engine and interval index, time bar on every map with appear/disappear, timeline view with editing and sync groups, history types with **pin**, **band**, **change marker** and simple **path** (journeys from `stops`) renderers, time-aware filters, Dataview rendering, session notes with the "played through" band and the Last session bookmark.
*Done when:* a user can scrub the world map through 500 years and watch cities appear, rulers change and events pulse, with the timeline in sync.

- **Status: built** (2026-12-14). The done-when check passes in the web build with the 500-year sample world. Covered by 48 core tests and 7 Rust tests. The native window and a real Calendarium vault still need a manual pass. Dataview is a subset (no FLATTEN or DataviewJS); dated shapes and `within` are Phase 4. Details are in [PHASE3.md](PHASE3.md).

**Phase 4: Shapes and in-app map editing.** Shape drawing and editing, dated shape versions (border changes), `within` filters, region checks, measurement and scale bar, grids, labels; reference and background images with calibration; vector art tools (land/water, terrain, rivers, stamps, roads), art rasterization.

- **Status: built** (2026-12-15). The done-when set for this phase (Aldor's border changes in 1039 when Port Salen is ceded; `within [[Aldor]]` is right at each date; a coastline traced over a calibrated reference image) passes in the web build. Covered by 55 core tests and 7 Rust tests. See [PHASE4.md](PHASE4.md); the native window was not run.

**Phase 5: Scenarios and battles.** Scenario format and validation, playback engine, battle view (playback bar, phases, moments, narrative sync, statistics, trails, auto arrows), dope-sheet editor with record mode, path drawing and groups, summary and presentation modes, inline playback on the world map, unit symbol styles (fantasy, NATO, custom); then skirmish scale (tokens, grid, rounds and turns, initiative panel); then wars (armies, control areas, commit-to-borders), scenario-based journeys and spreads; history consistency checks.
*Done when:* a user can build the Battle of Greyford from scratch, scrub it phase by phase with the narrative following along, and see it in context inside the Salt War on the world map; and can record a skirmish at the mill turn by turn and open it from inside the battle.

- **Status: built** (2026-12-15). The done-when passes in the web build with the sample world: the Battle of Greyford, the Fight at the Mill inside it, and the Salt War on the world map, plus a new battle made from scratch. Covered by 62 core tests and 7 Rust tests. See [PHASE5.md](PHASE5.md). The native window was not run, and the `prompt()` dialogs need in-app replacements before a Mac build.

**Phase 6: Players and polish.** Full secrets model (blocks, properties, scenario elements, reveals by session), preview as player, player view window with GM control, table view, relationship graph, map and battle diagram export, `.obsidian/types.json` sync.
- **Status: built** (2026-12-15). The phase's done-when (set in [PHASE6.md](PHASE6.md)) passes in the web build with the sample world. That covers reveals by session in the player preview and the player window, a leak scan over everything players get, the table and graph at the time cursor, player-safe SVG/PNG map export, and the types.json sync. Covered by 66 core tests and 7 Rust tests. The native player window was not run.

**Phase 7: Geography, localities and distributions.** An inspector tool that describes any point on a map (terrain, biome, climate, geology, wildlife, resources, local history), an environment vocabulary fed by zone notes and fields (map art can be copied into a zone, never read directly), and `found-in` queries that say where things are found without drawing their ranges. Designed in [GEOGRAPHY.md](GEOGRAPHY.md), in four slices (7a–7d).
- **Status: 7a built** (2026-12-15): inspector and zones. The 7a done-when passes in the web build with the sample world: the Isle of Merrow, Emberwood's jungle until 1020, Doge Merrow's rule, and a player preview without the secret `magic` value or the GM-only zone. Covered by 73 core tests. See [PHASE7A.md](PHASE7A.md).
- **Status: 7b built** (2026-12-15): where-queries and distributions. The 7b done-when passes in the web build with the sample world: *Emberleaf*'s `found-in` lists it on Merrow's jungle and nowhere else, its range layer matches, redrawing *Emberwood* updates it at once, and `type = village and here(biome is jungle)` filters the map. Covered by 80 core tests. See [PHASE7B.md](PHASE7B.md). Ranges are computed on the main thread rather than a worker. 7c–7d are not started; the native window was not run.

**Phase 8: Map editor redesign.** An edit mode built around features (select and reshape any shape on the map, merge, split, cut holes), paint mode for note shapes (brush, fill, lasso and line brush, with non-overlapping layers and masks), snapping and shared borders, edits that say which shape version they change, and multi-map mode (linked panes across spaces and dates, alignment tools). Designed in [MAP-EDITOR.md](MAP-EDITOR.md), in five slices (8a–8e).
- **Status: 8a built** (2026-12-20): edit mode, the tool framework, the Features panel, the Select tool and the version strip. The 8a done-when passes in the web build with the sample world. Covered by 83 core tests. See [PHASE8A.md](PHASE8A.md).
- **Status: 8b built** (2026-12-20): paint mode (brush, eraser, lasso, fill, line brush, Cells), `map.edit` layer rules with exclusive modes and masks, live preview, and snapping with an R-tree. All three 8b done-when checks pass in the web build. 97 core tests. See [PHASE8B.md](PHASE8B.md) for what was left out, such as the geometry worker.
- **Status: 8c built** (2026-12-20): shared vertices and edges, Reshape, Weld, the knife, Subdivide and shape operations; the inline version choice, apply to other versions, onion skin, border-change events and region sync prompts; live validation and a Shapes tab in Checks with fixes. All four 8c done-when checks pass in the web build, and the sample world's overlaps are fixed. 107 core tests. See [PHASE8C.md](PHASE8C.md) for what was left out, such as derived parent shapes.
- **Status: 8d built** (2026-12-20): multi-map mode, with side, stacked, grid, overlay and inset layouts; linked pan and zoom through `spaceTransform`; pointer and selection ghosts; editing in any pane, locks and cross-pane snapping; Set extent by two points, footprint dragging and calibration across panes; the mismatch report; and Compare dates with the hatched difference overlay. All four 8d done-when checks pass in the web build, and four panes pan at 61 fps. 112 core tests. See [PHASE8D.md](PHASE8D.md). 8e is not started; the native window was not run.
- **Status: 8e built** (2026-12-20): the magic wand on reference and background images, and Fill from art; sketches in a GM-only sidecar, with Assign to a new or existing note; derived shapes (`shape: children`); live environment feedback toasts; the edit history panel; numeric entry; rapid placement with F2 rename; and Duplicate. All three 8e done-when checks pass in the web build: Aldor and The Marches each trace to 4.47 km of their borders with one click. 119 core tests. See [PHASE8E.md](PHASE8E.md). The native window was not run.

**Phase 9: Text view.** A view for writing notes, next to Map, Timeline, Table and Graph: a split editor with the Markdown source on the left and the formatted note on the right, a formatting toolbar and `/` insert menu, `[[` link autocompletion with create-from-link and link health, and a minimap of the current map in the sidebar (click a place to open its note) above the properties. Also scroll sync, hover previews, an outline, unlinked mentions, a player preview, image paste and open-note tabs. Designed in [TEXT-EDITOR.md](TEXT-EDITOR.md), in five slices (9a–9e).
- **Status: 9a built** (2026-12-20): the Text view with Source / Split / Preview, the editor core shared with the note panel, a shared renderer (now with tables, footnotes, nested tasks, foldable callouts, comments and note embeds) for the preview and the player view, scroll sync and click to source, and the write sidebar with properties and links. All 9a done-when checks pass in the web build. 121 core tests. See [PHASE9A.md](PHASE9A.md). The native window was not run.
- **Status: 9b built** (2026-12-21): the toolbar with pressed state and overflow, the Appendix B keymap, and the `/` and + insert menus (callouts, secret blocks revealed in a picked session, GM comments, Dataview, templates, images, world date, footnotes). Every command is a core transform, each its own undo step in the editor. All 9b done-when checks pass in the web build. 138 core tests. See [PHASE9B.md](PHASE9B.md).
- **Status: 9c built** (2026-12-21): `[[`, `![[`, `#heading`, `#^block`, `|alias` and `#tag` completion ranked by context, *Create "…"* into the New note dialog with a guessed type, underlines for missing links and shared titles, a 🔒 after links from public notes to GM-only ones, and hover cards in both panes. All 9c done-when checks pass in the web build (the sample world has no place template, so the City template stood in). 146 core tests. See [PHASE9C.md](PHASE9C.md).
- **Status: 9d built** (2026-12-21): the minimap at the top of the Text view's sidebar. It shows the shared map and time cursor, rings the note and the places it links, and pulses the place (or outlines the shape) whose link is under the cursor or mouse. Click opens a place; Alt+click or drag writes a link. It has follow, ⤢, resizing and collapsing. Journey routes now sit under the markers, in the Map view too. All 9d done-when checks pass in the web build. 147 core tests. See [PHASE9D.md](PHASE9D.md).
- **Status: 9e built** (2026-12-21): the writing extras. The sidebar has an outline with section moves, backlinks with the lines that link, and unlinked mentions with Link, plus the note panel's timeline, shape and battle sections folded below. The preview gets a player preview (`stripForPlayers`, the same redaction as the player vault) and task ticking. Images can be pasted and dropped into the attachments folder. Open-note tabs have keeping and back and forward history. Focus mode, typewriter scrolling, spellcheck, text size and a selection word count round it out. All 9e done-when checks pass in the web build (one sentence was added to the sample's Saltcliff so Thessa has an unlinked mention). 156 core tests. See [PHASE9E.md](PHASE9E.md). Phase 9 is complete.

**Phase 10: Calculators.** Calculation tools for worldbuilding, starting with a population calculator: the farmland, pasture, woodland and farmers a settlement needs (or the people an area can feed), with yield modifiers for magic and technology, a ring overlay of the hinterland on the map, the services a settlement supports, and population over time with events and migration. Designed in [POPULATION.md](POPULATION.md), in five slices (10a–10e).
- **Status: 10a built** (2026-12-21): the population profile (`_worldbuilder/calc/population.yaml`) with diets, crops, rotations, tech tiers and modifiers; coefficient resolution with a source on every value; population → land with the farmers fixed point, and land → population; explanation trees; the Calc view with basic and advanced inputs, what-ifs and saving to the note; a Population section on settlement notes. All 10a done-when checks pass (Appendix A within 1 % as a core test, and in the web build). 172 core tests. See [PHASE10A.md](PHASE10A.md). The native window was not run.
- **Status: 10b built** (2026-12-21): the Hinterland map tool. It draws circle rings or terrain-aware rings (a cost grid over zones, rivers and roads that stops at water, about 30 ms), walking limits, density view, neighbour overlaps and satellite village suggestions that become notes. It has a "town here?" probe and "Show on map" from the calculator and the note. 184 core tests. See [PHASE10B.md](PHASE10B.md). The native window was not run.
- **Status: 10c built** (2026-12-21): services. It has a 45-row service table in `population.yaml` with thresholds, scaling, `requires` where-queries and catchment, plus service modifiers by service or category, also from a `culture` note. Counts are rounded the same way every time. A place without a service names the nearest one that has it, and that place counts its visitors. The calculator has a Services tab with who-lives-here, Create notes and Copy as Markdown, and a Service table editor that changes only the edited lines. 191 core tests. See [PHASE10C.md](PHASE10C.md). The native window was not run.
- **Status: 10d built** (2026-12-21): time, events and migration. Exponential, logistic and component models. Each span between dated values is fitted by rate or by migration, so the curve meets every dated value. K is what the land within 25 km can feed. Events from history notes reach a settlement by `at`, by distance or by `affects`, with ten kinds of effect. `population-cause@date` links a fall to its event. The Timeline tab has a chart, hints, Link buttons, and Apply with a preview. 201 core tests. See [PHASE10D.md](PHASE10D.md). The native window was not run.
- **Status: 10e built** (2026-12-21): trade, regions and extras. Import caps come from access. Imports are traced over roads, rivers and the sea, and a siege or blockade closes a settlement to the trade that passes through it. Granaries and hunger respond when K falls below the people. Modifier notes with `affects` reach every settlement they match. Species have their own growth and appetite. A seeded Monte Carlo band and food security come from harvest variance. The Region tab has capacity, rank-size, market spacing and gravity migration. There are Trade and Charts tabs (Sankey, tornado, benchmarks), a population pyramid, and `wb-population` cards. 212 core tests. See [PHASE10E.md](PHASE10E.md). The native window was not run.
- **Status: relations R1 built** (2026-12-21): the relation model from [RELATIONS.md](RELATIONS.md). A registry of relation kinds (built in, changed key by key in `relations.yaml`), `kind` and `inverse` on link fields, and a relation graph at any date from link properties and relationship notes (union, alliance, rivalry). It has labels from both ends, placeholders for people without notes, derived siblings and birth order, and secrets that stay out of the player vault. The note panel has a Relations section. 224 core tests. See [PHASER1.md](PHASER1.md). The native window was not run.
- **Status: relations R2 built** (2026-12-21): boards and auto layout from [RELATIONS.md](RELATIONS.md). A board is a note of type `board`; its pins are in a `.board.json` sidecar. Network, layered and circle layouts are written in core and run in a worker; each is scored on crossings, edges under cards and overlaps, and auto keeps the best. Pins are kept and re-layout is stable. The board view (SVG cards, pan and zoom, kind filters) replaces the old graph in the Graph panel. The Preia noble houses canvas is rebuilt as a live board with 0 crossings. 237 core tests. See [PHASER2.md](PHASER2.md). The native window was not run.
- **Status: relations R3 built** (2026-12-21): the family layout from [RELATIONS.md](RELATIONS.md). Parents and partners become union dots, generations become rows (or birth years), siblings stay in birth order, houses stay together and get frames, and lines are routed at right angles, with channels for long drops. Boards can keep the dead, show one bloodline and fold descendants. Select a person and type `+c Name ♀ 1375` to add a relative. In-laws show in the note panel. The Preia family tree canvas is rebuilt as 96 notes and a live board: 6 crossings, 0 lines under cards. 253 core tests. See [PHASER3.md](PHASER3.md). The native window was not run.
- **Status: relations R4 built** (2026-12-22): relations on the map from [RELATIONS.md](RELATIONS.md). Types say where their notes stand (`anchor:`), so people and factions appear where they live or rule, at any date. Notes at one place stack, lines merge per kind and bundle when there are many, and territories can be tinted by how their rulers stand to the selected note. It is a Relations layer on maps and a Map mode on boards. Relations can be added by dragging between places, and unplaced notes dropped where they belong. 271 core tests. See [PHASER4.md](PHASER4.md). The native window was not run.
- **Status: relations R5 built** (2026-12-22): Obsidian canvases become notes and relations through an import dialog with a full preview, in one undo step. Checks report families and relations that don't add up, and queries can follow relations (`descendant-of`, `kin-of`, `path`). 288 core tests. See [PHASER5.md](PHASER5.md). The native window was not run.
- **Status: relations R6 built** (2026-12-22): secrets and perspectives. A relation can be true, secret, only believed by everyone, or only by one faction (`perspective`, `claimed-parents`). Boards switch between versions, claims show as dotted lines, and a click on a line says who knows it and can reveal it in a session. Players get what people believe as plain fact until it is revealed, and the player window can show boards. 304 core tests. See [PHASER6.md](PHASER6.md). The native window was not run.
- **Status: relations R7 built** (2026-12-22): the extras, and the end of the relations roadmap. Boards can show houses or realms instead of people, one note and what is around it, a matrix of every pair, or relations over time. They can colour by feeling, draw events around the people in them, name how two people are related, and work out who inherits a title. Boards export as pictures, tables, Mermaid and GEDCOM, for the GM or for players, and GEDCOM family trees can be imported. 318 core tests. See [PHASER7.md](PHASER7.md). The native window was not run.

 Read-only player website export; fog of war; Obsidian plugin sharing the core packages; hex crawl tools; procedural map helpers; automatic spread simulation; Obsidian Leaflet import/export; video/GIF export of playbacks; name and content generators; family trees; opt-in AI assists.

---

## 16. Key decisions and alternatives

| # | Decision | Chosen | Alternatives considered | Reason |
|---|---|---|---|---|
| D1 | App platform | Desktop, Tauri 2; read-only player website as a stretch goal | Electron; web app; Obsidian plugin only | Needs reliable file watching, tiling and smooth animation; confirmed: desktop first. |
| D2 | Source of truth | Vault files only | App database with export | Required for Obsidian compatibility and user trust. |
| D3 | Location format | Flat `space` + `coords: [x, y]`, or `at` link | Nested `location:` object | Editable in Obsidian's Properties panel. |
| D4 | Coordinates in spaces, not image pixels | Spaces with units, maps register images with `bounds` | Pixel coords per image | Images and art can be replaced; maps share places; real distances. |
| D5 | Geometry storage | Sidecar `.geojson` linked from the note | Inline frontmatter arrays; body code blocks | Keeps notes readable; standard format. |
| D6 | Type schemas location | `_worldbuilder/types/*.yaml` | Schema notes inside the vault | Confirmed: no need to edit schemas in Obsidian. |
| D7 | Note identity | Path, with rename detection; optional `wb-id` | Mandatory IDs in every note | No clutter added to user notes; matches Obsidian. |
| D8 | Map engine | Leaflet + CRS.Simple, PixiJS overlay for animation | OpenLayers; MapLibre GL; all-PixiJS | Proven base map; WebGL only where animation needs it. |
| D9 | Date keys | Calendarium's `fc-date` / `fc-end` / `fc-calendar` | Own `from` / `to` keys | Events appear in Calendarium with no extra work; confirmed requirement. |
| D10 | Changing values over time | Flat dated keys `key@date` | Nested lists of `{date, value}`; history only in event notes | Editable in Obsidian, visible to Dataview, one source of truth per fact. |
| D11 | Battle and movement detail | Sidecar `*.scenario.json`, one format for battles, wars, journeys and spreads | Units as separate notes only; keyframes in the note body; one big history database | Hundreds of keyframes don't belong in frontmatter; one engine for all animated history; units can still be notes when they deserve lore. |
| D12 | Fine time inside scenarios | Clock times relative to the scenario start (field battles), or rounds and turns with a round length (skirmishes) | Minute precision in note dates | Keeps note dates compatible with Calendarium; one engine for both battle scales. |
| D13 | Map art | Vector `*.art.json`, rasterized to tiles | Raster painting; SVG files | Editable, scalable, small files; pixel painting is out of scope. |
| D14 | Secrets | Marked in notes (property, callout, comment); filtered before any player output | Separate GM vault; encryption | Works in Obsidian too; filtering before output prevents leaks. |
| D15 | Visual assets | Built-in set, overridable and extendable per world by relative path; unit symbol style as a world setting | Global user themes only; fixed asset set | Confirmed: every asset replaceable per world. Path-based overrides need no configuration. |
| D16 | Border changes over time | Switch at the date | Morph between versions | Confirmed. Simpler and never draws impossible in-between borders. |
| D17 | Sessions | Session notes with real `played-on` date and in-world `fc-date` / `fc-end` | Sessions outside the timeline | Confirmed: the timeline shows what the party has played through. |
| D18 | Where Worldbuilder's own files live | Synced config in visible `_worldbuilder/`; cache, tiles and UI state in the app's data folder outside the vault | Dot-folder `.worldbuilder/` inside the vault | Phase 0: Obsidian Sync never syncs dot-folders, and caches shouldn't travel between devices. |

---

## 17. Risks

| Risk | Impact | Mitigation |
|---|---|---|
| Frontmatter edits damage notes | High: breaks trust | CST-preserving YAML, golden tests, never overwrite invalid YAML, skip no-op writes. |
| Write races with Obsidian or sync tools | High | Hash-checked writes with replay, atomic writes, conflict UI, sync-conflict detection. |
| Battle editor complexity (it is an animation tool) | High: biggest feature | Phase 5 builds on a finished time foundation; ship playback and simple keyframing first, advanced helpers after; usability tests with real battle write-ups. |
| Secret leaks into player outputs | High for GMs | Filtering before export, secret-scan tests, "preview as player". |
| `@` in property names not accepted by Obsidian or Dataview | Medium | Phase 0 check; alternative key syntax ready. |
| Calendarium format differences or changes | Medium | Format parity tests; own calendar file as source of truth; import, not live coupling. |
| Map and playback performance | Medium | Tiling, clustering, PixiJS overlay, pure `stateAt`; Phase 0 spikes. |
| Link resolution differs from Obsidian | Medium | Dedicated test table; read `.obsidian/app.json` settings; repair links in sidecar files. |
| Scope creep | Medium | Phase gates with "done when" criteria; the note ⇄ map ⇄ time loop must be excellent before advanced tools. |
| Two battle scales make the editor harder to learn | Medium | One data format; `scale` only changes defaults and panels; skirmish tools ship after field battles work. |
| Obsidian Sync users don't sync sidecar files | Medium | First-run notice about "Sync all other types"; Consistency panel flags notes whose sidecar file is missing. |
| Dataview subset doesn't cover users' queries | Low–Medium | Show unsupported queries as code with a note; extend the subset based on real use. |

---

## 18. Resolved and open questions

### 18.1 Resolved

| # | Question | Answer | Where it landed |
|---|---|---|---|
| 1 | Platform | Desktop first. A read-only website for players is a stretch goal. | [§1.2](#12-non-goals-for-v1), [§10.4](#104-read-only-player-website-stretch-goal), D1 |
| 2 | Map art | Maps can be edited in-app. Background images can be imported and scaled, as a stand-in or as a reference for drawing. | [§7.9](#79-in-app-map-editing), D13 |
| 3 | Existing vault | None to stay compatible with. Dataview and Fantasy Calendar must be supported. | [§5.7](#57-interop-with-obsidian-plugins), [§9.2](#92-calendars), [§9.3](#93-dates-in-notes), D9 |
| 4 | Scale | 10,000 notes; 5,000 markers per map (read as markers; the number of maps isn't a limit, since maps load lazily). | [§11.4](#114-performance-targets) |
| 5 | Game-master features | Secrets are in scope. | [§10](#10-secrets-and-player-view), D14 |
| 6 | Time | Core feature, including history note types and scrubbable battles. | [§9](#9-time-and-history) |
| 7 | Schema location | Not needed in the vault. | D6 |
| 8 | Unit symbols | A setting per world; any asset can be replaced with a custom one per world. | [§4.9](#49-world-assets-and-overrides), D15 |
| 9 | Battle scale | Both large field battles and small skirmishes. | [§9.6.6](#966-field-battles-and-skirmishes), D12 |
| 10 | Sessions and in-world time | Session notes record the in-world dates they covered. | [§9.11](#911-sessions-and-play-history), D17 |
| 11 | Player website hosting | A static export to a folder is enough. | [§10.4](#104-read-only-player-website-stretch-goal) |
| 12 | Border changes | Switch at the date; no morphing. | [§4.7](#47-shapes-lines-and-areas), D16 |
| 13 | Calendarium events | Founding dates, birthdays and sessions showing in Calendarium is fine. | [§9.3](#93-dates-in-notes) |

### 18.2 Open questions

None at the moment. New questions will come out of the Phase 0 checks (Calendarium's date format, `@` in property names, which sync tools carry the Worldbuilder folder).

---

## Appendix A: Example world, end to end

1. The user creates the world **Erathis**; Worldbuilder writes `_worldbuilder/config.yaml`, starter schemas, templates and a default calendar, or imports the calendar from Calendarium.
2. They import a hand-drawn sketch as a **reference image**, calibrate it with two points 300 km apart, and trace coastlines and forests with the art tools to make **World Map**.
3. They right-click the coast → *New note here* → **City** → "Varn". `Places/Varn.md` is created with `space`, `coords`, `region` (from Aldor's polygon) and `fc-date` filled in.
4. In Obsidian, they add `ruler@1012: "[[King Aldric]]"` and `ruler@1038-04-02: "[[Queen Isra]]"`. On the world map with the links overlay on, scrubbing across 1038 switches Varn's "ruled by" line from Aldric to Isra.
5. They scrub the time bar from 0900 to 1040 and watch cities appear, the Grey Plague spread from Varn in 0985, and Aldor's border jump east at the Treaty of Thessa.
6. They filter `type in (city, town) and within [[Aldor]] and active` and save it as the preset "Aldor settlements".

## Appendix B: Building a battle, end to end

1. With the world map's time cursor at 12 Frostmere 1040, the user right-clicks the Grey River → *New note here* → **Battle** → "Battle of Greyford". The note is created with `fc-date`, `coords`, and `part-of` suggested from the war active at that date and place.
2. They choose **Create battlefield map**: a new map note *Greyford Field* with its own space anchored at the battle, a reference image of the ford, and the art tools for the river and ridge.
3. In the battle view they add sides from the war's participants, then units: *Varn Pikes* (promoted to a note), *Belmark Lancers* and others, placed at their dawn positions.
4. They add phases matching the note's headings. The narrative panel now follows the playhead.
5. With **record** on, they scrub to 08:10, drag the Lancers around the ridge and set them to *charging*; scrub to 09:00 and drop them into the Aldor flank. The dope sheet shows the new keyframes.
6. They add the *river fog* area fading out by 08:30, an arrow annotation "Flank charge", and the moment "Lord Cerrin falls" at 10:45, which links to his note (his `fc-end` is set to the same day; the Consistency panel is happy).
7. They mark the Lancers `secret-until: "08:10"`, open the **player view** on the second screen, and play the battle for their group: the ambush appears only when it happens.
8. They export the **summary diagram** of phase 2 as an SVG for their book.
9. On the world map, scrubbing through the Salt War, Greyford lights up on the right day; zooming in plays the battle in place.

## Appendix C: Property cheat sheet

```yaml
# Any placeable note
type: city
space: world                  # optional, defaults to config default-space
coords: [1203.5, 884.2]       # x right, y down, in space units
at: "[[Varn]]"                # alternative to coords: located at another note
shape: "[[aldor.geojson]]"    # optional line/area geometry
map-hidden: false             # optional

# Time (Calendarium-compatible)
fc-date: 0312-01-01           # start / founded / born
fc-end: 1040-03-12            # end / destroyed / died
fc-calendar: Imperial Reckoning   # if not the default calendar
date-precision: approximate   # optional
ruler@1038-04-02: "[[Queen Isra]]"   # temporal value of any property
shape@1040-06: "[[aldor.1040.geojson]]"

# History notes
type: battle                  # event | battle | war | journey | spread | reign | treaty | custom
part-of: "[[The Salt War]]"
participants: ["[[Kingdom of Aldor]]", "[[Belmark Compact]]"]
scenario: "[[greyford.scenario.json]]"
battle-map: "[[Greyford Field]]"

# Secrets
secret: true
revealed-in: "[[Session 12]]"

# Session notes
type: session
session: 12
played-on: 2026-12-10         # real-world date
fc-date: 1040-03-10           # in-world span covered
fc-end: 1040-03-14
places: ["[[Varn]]", "[[Greyford]]"]

# Map note
type: map
space: world
art: "[[erathis.art.json]]"
image: "[[erathis-political.png]]"
bounds: [[0, 0], [4000, 3000]]
map-kind: world
date: 1040-06-01              # or "timeless"
default-filter: "type in (city, capital)"
```
