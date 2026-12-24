# Worldbuilder

A desktop app for building fictional worlds on top of an Obsidian vault. Notes stay plain Markdown files that both apps can edit. Notes with coordinates show up on interactive maps, and moving a place on the map updates its note.

Status: Phase 4 (shapes, borders over time, map art) built. See [docs/DESIGN.md](docs/DESIGN.md) for the design and roadmap, and [docs/PHASE4.md](docs/PHASE4.md) for what works now ([PHASE3.md](docs/PHASE3.md) covers time, [PHASE2.md](docs/PHASE2.md) maps).

## Run it

Needs Node 23.6+ (runs TypeScript directly) and, for the desktop app, Rust with the Tauri prerequisites.

```powershell
npm install
npm run dev:web
```

That opens the sample world `examples/Erathis` in a browser at http://localhost:1421. For the desktop app:

```powershell
npm run dev
```

Then choose **Open vault folder…** and pick any Obsidian vault or folder of notes, or **Open the sample world**, which copies Erathis to your Documents. In an empty vault, the right column lists the first steps: starter types, a map image, a first note, a calendar.

## Putting a note on a map

```markdown
---
type: city
space: world
coords: [1203.5, 884.2]
---
```

A map is a note too. It gives a space its background image:

```markdown
---
type: map
space: world
image: "[[erathis.png]]"
bounds: [[0, 0], [4000, 3000]]
---
```

Or do it in the app: **Place** on the map picks a note that isn't on one yet, or makes a new one, and the next click says where. A right-click on the map can do the same at that point, and also inspects, measures from there and copies the coordinates. The Explorer lists places without a position under **Unplaced**.

**Layers** on the map has what is drawn over it (links, relations, environment, languages, ranges) and which types of note show.

## Shapes and map art

- Select a region, river or road and use **Draw area** / **Draw line** in its Shape section, then click on the map. **Edit shape** drags points; **New version from <date>** starts a new border from the time cursor's date, so earlier dates keep the old one.
- `within [[Aldor]]` under **Filter** shows what lies inside a region at the cursor's date. **N on this map** on the map opens the Workbench's **Problems**, which lists places whose `region` disagrees with the borders.
- **Measure** (M) measures distances. **Map art** paints land, water, terrain, rivers, roads, symbols and labels, and places reference images you can calibrate and trace. Open the *Erathis - Atlas* map for an example.

## History and time

Dates use Calendarium's `fc-*` keys, in the world's own calendar. Properties can change over time:

```markdown
---
type: city
fc-date: "0562"              # founded
population: 84000
population@0900: 46000       # the value from 900 on
ruler@1012-01-20: "[[Queen Isra]]"
---
```

Events, wars, reigns, treaties, journeys and sessions are notes too. The time bar at the bottom of the window scrubs or plays through history for every panel (bookmarks, speed and panels with their own date are under **⋯**), and **Timeline** shows it all in lanes you can drag to edit, or as a **Chronicle**: one dated list to read, edit and copy as Markdown. The + on a lane adds history there, a right-click shows what can be done with a note or a date, and **Shift dates…** moves a war with its battles, or everything the filter shows. A date can be set *relative to* another note, and the present and bookmarks are flags on the axis.

## Battles and scenarios

A battle, skirmish, war, journey or spread note can have a scenario: units, keyframes and phases you play like a video, saved as a `.scenario.json` file next to the note.

- **Create scenario…** on the note picks the scale (field battle, skirmish, or world) and the map. A new battlefield is anchored where the note sits on the world map.
- **⚔ Open battle view** plays it, over the other panels until it closes (**Battle only** turns that off). Drag the line beside the story to resize it. The note's level-2 headings are the phases, and the text follows the playhead. **Edit** shows the tools and the dope sheet: turn on **Rec** (R) and drag units to record them at the playhead, draw routes with **Path**, and drag diamonds to retime.
- **Summary** exports a phase diagram as SVG or PNG. **Present** plays it full window with captions. **Player view** hides secret units.
- Skirmishes use rounds and turns: the **Turns** tab has the initiative and **Next turn**. A skirmish that is part of a battle shows inside it.
- On the world map, battles and wars active at the time cursor play in place: use **▶ Play here**.
- **Workbench → Problems → Dates** lists contradictions such as people taking part after they died, events outside their war, or armies late for their battles.

Open *Battle of Greyford* in the sample world for an example.

## Players and secrets

Players see only what you've revealed. Secret notes are notes with `secret: true`, notes in a secret folder (`secret-folders` in the config), `> [!secret]` callouts, `%% comments %%`, schema fields marked GM, and keys in `secret-properties`.

- On a secret note, **Players → Reveal in…** picks the session it becomes known in (`revealed-in: "[[Session 3]]"`). A callout titled `> [!secret] Revealed in [[Session 5]]` shows from that session on.
- **Players ▾ → Preview as player** shows the whole app as players know it, as of any session, optionally without anything that happens later. It is read-only.
- **Open player window** opens a second window for the players' screen. It only ever gets a copy with the secrets removed, and it follows your map, time and battle; turn **follows my view** off and use **Send this view** to choose what they see. While it is open, the top bar says **Live to players**, and names what they see when that isn't what you are looking at. **Hold** (Ctrl+Shift+H) keeps their picture while you look elsewhere.
- Map art layers have a **GM** switch for layers players never see.

## Table, graph and exports

- **Table** lists the notes of one type with their properties at the time cursor. It starts with the selected note's type and at most eight columns; **Columns** adds others, remembered per type. Click a column to sort. The arrows move, Enter edits, Tab goes on, and Space selects rows for **Set property…**. **Export CSV** saves the table to a file.
- **Graph** shows how notes link at the time cursor, with the schema's relation names on the links. It starts around the selected note; **Show everything** shows them all. Drag a note to pin it.
- **Export map** saves the map as SVG or PNG, for players (no secrets) or for yourself.
- **World → Types → Obsidian property types** adds the schemas' property types to `.obsidian/types.json`, so Obsidian shows numbers as numbers. Keys Obsidian already types are left alone; `obsidian-types: false` in the config turns this off.

## World settings

Everything Worldbuilder adds lives in `_worldbuilder/` inside the vault:

| Path | What it holds |
|---|---|
| `config.yaml` | Spaces (units, parent, anchor note, extent), saved filters, secret folders and `secret-properties`, default calendar, the present date, bookmarks, unit symbols (`unit-symbols: fantasy`, `nato` or `custom`) |
| `calendars/*.yaml` | Calendars: months, weeks, leap days, eras, moons (edit them in **Calendars**, or import from Calendarium) |
| `types/*.yaml` | Type schemas: fields and the names they are shown by, relations, templates, map styles (edit them in **Types**) |
| `assets/icons/` | Icons that replace or add to the built-in ones (manage them in **Icons**) |
| `assets/units/custom/` | Unit images by kind (`cavalry.png`, `infantry.svg`, …) for `unit-symbols: custom` |

**Filter**, in the bar of the Map, Timeline, Table and Graph, is one filter for all four: words or a query, types, tags, regions and dates. What is on shows as chips beside it.

Shortcuts: **Ctrl+P** finds any command by name, and **?** lists every key. Others: **Ctrl+O** quick switcher (recent notes first; it can create a note that isn't there), **Ctrl+Shift+F** search, **L** links, **Ctrl+Z / Ctrl+Shift+Z** undo and redo. On the map and the Timeline, **Space** plays and pauses, **,** and **.** step, and **Home** goes to the present. The arrows move through the Explorer. Double-click a ringed place to open its map.

Rename a note with **F2** or a right-click in the Explorer, or by clicking its title in the Text view or the Inspector. Drag it onto a folder to move it. Ctrl- or Shift-click selects several notes to move, delete or give a property. A right-click on a folder renames it. Links in other notes, boards, scenarios and settings are updated, and it is one undo step.

## Layout

| Folder | What's there |
|---|---|
| `packages/core` | Vault model: lossless frontmatter edits, links, index, safe writes, undo |
| `apps/desktop` | Tauri app: Rust backend (`src-tauri`), React UI (`src`), browser dev bridge |
| `examples/Erathis` | Sample world (regenerate with `node scripts/make-sample-vault.mjs --force`) |
| `scripts` | Sample/stress vault generator, indexing benchmark |
| `spikes` | Phase 0 experiments |
| `docs` | Design document and phase reports |

## Checks

```powershell
npm test
npm run typecheck
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml
```
