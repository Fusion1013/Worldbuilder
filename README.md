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

Then choose **Open vault folder…** and pick any Obsidian vault or folder of notes.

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

## Shapes and map art

- Select a region, river or road and use **Draw area** / **Draw line** in its Shape section, then click on the map. **Edit shape** drags points; **New version from <date>** starts a new border from the time cursor's date, so earlier dates keep the old one.
- `within [[Aldor]]` in the filter box shows what lies inside a region at the cursor's date. **Checks** on the map lists places whose `region` disagrees with the borders.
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

Events, wars, reigns, treaties, journeys and sessions are notes too. The time bar under each map scrubs or plays through history, and **Timeline** shows it all in lanes you can drag to edit.

## World settings

Everything Worldbuilder adds lives in `_worldbuilder/` inside the vault:

| Path | What it holds |
|---|---|
| `config.yaml` | Spaces (units, parent, anchor note, extent), saved filters, secret folders, default calendar, the present date, bookmarks |
| `calendars/*.yaml` | Calendars: months, weeks, leap days, eras, moons (edit them in **Calendars**, or import from Calendarium) |
| `types/*.yaml` | Type schemas: fields, relations, templates, map styles (edit them in **Types**) |
| `assets/icons/` | Icons that replace or add to the built-in ones (manage them in **Icons**) |

Shortcuts: **Ctrl+O** quick switcher, **Ctrl+Shift+F** search, **L** links, **Ctrl+Z / Ctrl+Shift+Z** undo and redo. Double-click a ringed place to open its map.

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
