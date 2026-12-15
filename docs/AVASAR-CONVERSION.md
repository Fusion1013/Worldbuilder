# Converting Avasar to Worldbuilder

Plan for turning `worlds/AvasarVault` (an existing Obsidian vault) into a world that Worldbuilder reads fully: typed notes, the Avasar calendar, dated history, maps and secrets. Nothing here has been done yet.

## 1. What Avasar is today

| Fact | Detail |
|---|---|
| Size | 468 Markdown notes (+21 templates), 82 images, 2 canvases, 4 GPlates `.gpml` files, 1 PDF, 1 `.xcf` |
| Repository | Its own git repo (obsidian-git auto backups, `origin` on GitHub). `worlds/` is ignored by this repo. |
| Obsidian config | Renamed to `.obsidian-old/`; `.obsidian/` is gitignored and absent. Plugins: Dataview, Fantasy Calendar, 5e Statblocks, Banners, Icon Folder, Templater, dataview-serializer. |
| Typing | No `type:` key anywhere. The kind of note lives in **tags** (384 notes have tags) and in the **folder**. 46 notes have no frontmatter. |
| Dates | `date: 1167 APC` (year only, sometimes quoted) on ~41 timeline events. No `fc-*` keys. Year 0 exists (`0 APC`, the Planar Concordance). |
| Calendar | Fantasy Calendar "Avasar": 16 months (15 × 41 days, Zermid 38), 8 weekdays (Taidar … Delidar), 2 moons, no eras, no leap days, current date 1378 (month index 1, day 13). Months and weekdays also exist as notes (`tags: [month]`, `god`, `order`). |
| Places | No coordinates. Locations are folders (`Major Locations/Elisus/Saxum Sovereignty/Cities/…`) plus a free-text `nation:` key with variants (`Saxum`, `Saxum Sovereignty`, `Preia`, `Turochan`, `So'Dar`, `NATION`, empty). A nation's main note is `<Nation> Overview.md`. |
| Structured data in bodies | 50 notes carry a `> [!infobox]` callout with Region, Ruler, Population ("6.800 in 1375 APC"), etc. |
| Queries | 73 notes with `dataview` blocks, 36 with `dataviewjs` (Worldbuilder renders DQL, shows DataviewJS as code). |
| Maps | World map `AvasarWorldmapOld.jpg`, regional maps (Separi/Elisus, Separi, So'Dar, Turochan/Saxum, Ohkyr Dominion v1/v3, Drufali), city maps (Havdal, Kvistrfjord, Stenholt), GPlates plates/continents/islands. |
| Other | `Private/` is gitignored (GM material), `draft: true` on 69 notes, `todo`/`editors` keys feed `TO-DO.md`. Plugin caches `.smtcmp_*`. Empty submodule `00 - Sources/Templates`. |

Most common frontmatter keys: `tags` 384, `description` 203, `nation` 91, `aliases` 90, `rarity` 87, `properties` 85, `meta-links` 75, `draft` 69, `todo` 51, `title` 42, `date` 41, `race`/`age` 39, cost keys ~36, `plane` 29, `celestial_body`/`attuned_god` 21.

## 2. Principles

- **Work on a branch of the Avasar repo** (`worldbuilder-conversion`), commit after each step, never push. Pause obsidian-git auto-backup while converting.
- **Additive and lossless.** Add `type`, `fc-date`, links; keep the old keys until queries no longer use them. Edits go through `packages/core`'s frontmatter writer, which preserves formatting. Bodies are not rewritten.
- **Scripted, dry run first.** One idempotent script, `scripts/convert-avasar.mjs`, prints a report of every planned change (and the notes it could not classify) before writing. Rerunning it changes nothing.
- **Obsidian keeps working.** After each step the vault must still open in Obsidian with its plugins.

## 3. Steps

### Step 1 — Prepare the vault

**Done** (commit `89a5108` on `worldbuilder-conversion`): `.obsidian-old` renamed to `.obsidian` and no longer gitignored; `_worldbuilder/` excluded in Obsidian.

1. Branch the Avasar repo; check the working tree is clean.
2. Copy `.obsidian-old/` to `.obsidian/` (local only, it is gitignored) so Worldbuilder finds `.obsidian/plugins/fantasy-calendar/data.json` and the Templates plugin settings. Leave `.obsidian-old/` in place.
3. Create `_worldbuilder/` with `config.yaml`, `calendars/`, `types/`.
4. Add `_worldbuilder/` to Obsidian's excluded files, as Worldbuilder does for new worlds.

### Step 2 — Calendar

**Done** (same commit): `_worldbuilder/calendars/avasar.yaml` (653-day year, APC, year 0, moons Junon 81.642 and Brudash 40.821 days) and `config.yaml` (present `1378-02-13`, bookmarks, `Private/` secret, world space in km). The third month is `Inora` in both calendars (Fantasy Calendar had `Inroa`; fixed there too).

1. Open **Calendars** and import "Avasar" from Fantasy Calendar (the importer reads `fantasy-calendar/data.json`).
2. Hand-edit the result: `epoch-name: APC`, `first-year: 0` (year 0 is used), check the two moons' cycles and the weekday rule.
3. `config.yaml`: `default-calendar: avasar`, `present:` 1378, month and day from the plugin's `current` (month index 1 is 0-based, so likely `1378-02-13`; confirm in the app's preview).
4. Bookmarks for anchor events: Planar Concordance (`0000`), Taundor Cataclysm (`1167`), the present.

### Step 3 — Type schemas

**Done** (commit `dc9eccb`): 45 schemas in `_worldbuilder/types/`, all valid: the app's 32 starter schemas (9 of them extended for Avasar) and 13 new Avasar types, as in the table below. Additions to the table:

- A base type `entry` (`description`, `meta-links` as "part of", `draft`) that `place`, `character`, `faction`, `event`, `lore`, `species`, `resource`, `item`, `hazard` and the new Avasar types extend.
- `material` and `plant` extend `resource`, which holds `rarity` (Common … Legendary) and `properties`.
- `city` gets `rank` (township, minor, major, capital, as on the map legend) and `size`.
- Keys whose values are lists of plain text (`essence`, `honorary`, `secondary_titles`, `research_areas`, `todo`, `editors`) are left out of the schemas on purpose: the app has no list-of-text field type, and undeclared keys are kept as they are.
- Trial-typing the 113 material, plant and god notes gives no hints other than empty `properties: [null]` lists (23 notes), which step 5 removes.

Start from the Erathis starter schemas and add Avasar's own. Proposed set:

| Avasar tags / folder | `type` | Notes |
|---|---|---|
| `nation`, `<Nation> Overview.md` | `nation` (extends `region`) | Fields: `capital`, `ruler`, `government`, `population` (linear). |
| continent overviews (Elisus, Separi, Belleros) | `continent` (extends `region`) | |
| `city`, `city/major` | `city` | `size` enum, `population` linear, `ruler` step, `region` → nation. |
| `town` | `town` | |
| `landmark`, `mountain`, folder `Landmarks/` | `landmark` | |
| `organization/*`, `noblehouse`, `group`, folder `Organizations/` | `faction` | `rank: major/minor` from the tag suffix; `leaders`, `members`, `base_of_operations`, `formed` → `fc-date`. |
| `person/*`, `major_person` | `character` | `race` → link to species, `rank` from the tag; `alive`/`dead` stay tags. |
| `god`, `major_god`, `minor_god`, `demigod` | `deity` (extends `character`) | `plane`, `essence`, `celestial_body`, `dtitle`, `secondary_titles`. |
| `plane/inner`, `/material`, `/transitive` | `plane` | `attuned_god`, `celestial_body`, `astral_body`, `kind`. |
| `timeline_event`, `world_event`, `major_event`, `city_founding`, `nation_founding` | `event` | `fc-date` from `date`, `at`/`region` from `nation`. |
| `war` | `war` | |
| `law`, `Legends & Myths/`, `Misc Lore/` | `lore` | `kind` field (law, legend, …). |
| `creature`, `worldbeast`, `species/humanoid` | `species` | `creature_type`, `environment`. |
| `culture/humanoid` | `culture` | links to species and nations. |
| `material`, `metal`, `planar_metal`, `crystal`, `gas` | `material` (extends `resource`) | `kind` enum, `rarity` enum, `properties` links, cost keys as text. |
| `plant`, `plant-family` | `plant` (extends `resource`) | `family`, `cost_plant`. |
| `Materials/Properties/` | `material-property` | |
| `magic_item`, `Magic/` items | `item` | |
| `Language`, `Languages/` | `language` | `language_group`. |
| `month`, `week_day` | `month`, `weekday` | `god`, `order`, `day_order`. Timeless; not on maps. |
| `Sessions` (Shadows of Ohkyr template) | `session` | for future session notes. |
| overview / index / design notes | none (stay `note`) | Home Page, README, TO-DO, Ideas, `*Overview` hubs that are not entities, `01 - Resources/`. |

Shared field `meta-links` becomes a `links` field labelled "part of" on every schema. `description` becomes a text field shown in the inspector.

### Step 4 — Classify every note (script, dry run)

**Done** (commit `f01c15e`, approved as proposed). `node scripts/convert-avasar.mjs classify --report worlds/avasar-classification.md` gives 436 typed notes and 32 plain notes, with no problems; the report lists every note and the points to decide. Rehearsed on a copy: insert-only, rerun-safe. Added a `language-group` type for the 9 group notes, and `language_group` became a link to it.

1. Rules in order: explicit tag → folder → filename pattern (`Overview`) → unclassified.
2. Write `type:` only. Report: counts per type, every unclassified note, and notes whose tags disagree (e.g. a `city` tag inside `People/`).
3. Review the report together; adjust the rules, then apply. Commit.

### Step 5 — Normalize properties (script)

**Done** (commit `beaf8a7`, approved as proposed). `node scripts/convert-avasar.mjs normalize --report worlds/avasar-normalize.md`: 264 files, 411 property changes, 27 rewritten Dataview queries. `date`/`nation` are replaced, not kept (your answer to question 3), so the queries that read them are rewritten in this step instead of step 7. `age` is kept. `rank`/`kind` are filled from tags. Rehearsed on a copy: rerun-safe, no query loses rows, schema hints 72 → 14.

| From | To | Rule |
|---|---|---|
| `date: 1167 APC` | `fc-date: "1167"` | Quoted, zero-padded (`"0000"`, `"0954"`). Keep `date` until Timeline queries are switched (step 7). |
| `nation: Saxum` etc. | `region: "[[Saxum Sovereignty Overview]]"` | Alias table for the variants; `NATION` and empty are dropped and reported. Keep `nation` for existing queries, or rename after step 7. |
| `race: FELINE FOLK` | `species: "[[Feline Folk]]"` | Only where a species note resolves; otherwise reported. |
| `formed`, founding events | `fc-date` on the faction or city | |
| `age: ~30 years` | `fc-date` (born) ≈ present − age | Optional; marked `date-precision: approximate`. |
| `population` text | number | `6.800` is a thousands separator, so `6800`. |
| `properties: [null]`, `meta-links: null` | removed | Empty values left by templates (23+ notes). |
| `regions`, `environment` plain names | links where a note resolves | e.g. `So'Dar` → `[[So'Dar Empire Overview]]`; unresolved names reported. |
| `language_group`, `leaders`, `base_of_operations`, `celestial_body` plain names | links where a note resolves | Reported when nothing resolves. |
| `attuned_god: N/A` | removed | 5 planes. |
| duplicate frontmatter in `Magic/Shadow Lantern.md` body | removed | The only note with it. |
| `Belleros Overview.md` | created | Placeholder `continent` note. |
| `alive`/`dead` | unchanged tags | `dead` without a date gets no `fc-end`. |

### Step 6 — Lift infobox data into properties (script, reviewed)

**Done** (commit `3081e92`, approved as proposed). `node scripts/convert-avasar.mjs infobox --report worlds/avasar-infobox.md`: 47 infoboxes, 30 files, 116 properties. The city and nation schemas gain the infobox fields. Population is written as plain `population` (not `population@<year>`), because the Dataview tables read that key. Existing properties are never overwritten (7 disagreements are listed).

For the 50 infobox notes, read the callout table and propose `region`, `ruler`, `size`, `population@<year>` (from "6.800 in 1375 APC"), `capital`, `government`. Fill only empty keys, skip `?`, never edit the callout itself. Output a review table first; apply after approval.

### Step 7 — Queries and hubs

**Done** (commit `d537593`, approved as proposed). `node scripts/convert-avasar.mjs queries --report worlds/avasar-queries.md`: 41 blocks in 41 files. 32 DataviewJS blocks that only showed the note's own properties become DQL; Humans' `type` → `species`; `home = "CITY NAME"` → `this.file.link`. Languages Overview's grouped table stays JS. The `nation`/`date` part was done in step 5. App fix: string tags with commas are split as in Obsidian (`packages/core/src/note.ts`). Every DQL block now runs; 22 are empty because no notes match yet.

1. List the 73 DQL blocks that fail in Worldbuilder's evaluator; fix the ones that rely on `date`/`nation` to use `fc-date`/`region`, or keep both keys.
2. For the 36 `dataviewjs` blocks: rewrite as DQL where it is a plain table/list; leave the rest (shown as code in Worldbuilder, still live in Obsidian).
3. `TO-DO.md` and draft listings keep working unchanged.

### Step 8 — Secrets

**Done** (commit `4e651a5`, approved as proposed). `node scripts/convert-avasar.mjs secrets` (review: `worlds/avasar-secrets.md`). Drafts stay visible (question 2). Secret folders gain `Templates` and `01 - Resources`; `todo`/`editors` become secret properties; `TO-DO.md` and `Ideas.md` get `secret: true`; Plane of Madness's DM Suggestion becomes a secret callout. App fix: secret callouts in CRLF notes were not redacted (`packages/core/src/secrets.ts`).

- `secret-folders: [Private]`.
- Decide whether `draft: true` means GM-only (`secret-properties` can't express it; it would need `secret: true` added to drafts).
- Planned plots or GM notes inside lore notes become `> [!secret]` callouts by hand, as found.

### Step 9 — Maps and places

**First pass done** (commit `de89f75`, approved as proposed). `node scripts/convert-avasar.mjs maps --report worlds/avasar-maps.md`: five map notes on the world space (Turochan/Saxum fixed by its hexes; Ohkyr, Separi and So'Dar fitted by shared coasts; the overview stretched to fit at ~1.57 km/px), three city-map spaces, and coords for the 23 cities and towns named on the maps. Shapes, unlabeled places and fine calibration stay manual work in the app.

Avasar has no coordinates, so this is mostly manual work in the app.

Scale and map sizes: see [section 6](#6-world-scale). `AvasarWorldmapOld.jpg` is not used.

1. **World space** `world` in km, with `pole-distance: 10518` (planet radius 1.051 × Earth). The equator's position stays open until a latitude is chosen for Elisus.
2. **Regional maps** as images on the world space, at the sizes in section 6, aligned to each other in the app with reference-image calibration: Turochan/Saxum first (it has the hex grid, so its scale is fixed), then Ohkyr Dominion v3, Separi, So'Dar, and the Elisus/Separi overview last, stretched to fit the others.
3. **City maps** (Havdal, Kvistrfjord, Stenholt): child spaces in metres, anchored to the city notes.
4. **Placing**: nations and continents as area shapes, then cities, towns, landmarks as points, then events via `at: [[City]]`. A worklist filter (`type in (city, town, landmark) and not coords`) tracks what is left.
5. **GPlates data** (optional): convert `Continents.gpml` / `Islands.gpml` to GeoJSON landmass shapes; needs a check that the projection matches the world map image.
6. Run **Checks** for places whose `region` disagrees with the drawn borders.

### Step 10 — Templates

**Done** (commit `4000caa`, approved as proposed). `node scripts/convert-avasar.mjs templates --report worlds/avasar-templates.md`: 15 templates get `type:` and the new keys, 11 schemas name their template, Templater's folder is fixed (`PrivateDnD/Templates` → `Templates/Templates`). App change: notes in Obsidian's templates folder are parsed as plain notes, so typed templates don't show up as cities etc.

1. Point Worldbuilder's template folder at `Templates/Templates` (from the Templates plugin settings).
2. Add `type:` to each Templater template (City, Nation, Person, Event, Metal, Plant, …), keeping `<% %>` intact.
3. Reference them from the schemas' `template:` field. Ignore the empty `00 - Sources/Templates` submodule.

### Step 11 — Verify

**Done in Worldbuilder; Obsidian left to the user.** Checked with `packages/core` after each step and in the app through the web dev bridge (launch entry `worldbuilder-web-avasar`, port 1423):
- The vault loads 499 notes with no console errors. All 23 placed cities and towns show; the markers sit on the map symbols of Turochan/Saxum and the 200 km scale bar spans 3⅓ hexes. The date reads 13 Sahr 1378 APC.
- **Timeline:** 44 dated notes from 0 APC to the 1300s. **Table:** 437 entries. **Note panel:** typed properties, with `todo`/`editors` marked GM. **Dataview:** the council table renders its members.
- **Preview as player:** 473 of 499 notes. TO-DO, Ideas, the templates and the resources are hidden.
- Opening the vault in the app wrote nothing to it.
- **Not checked here:** Obsidian (properties panel, Dataview pages, Fantasy Calendar, Templater). Open the `worldbuilder-conversion` branch in Obsidian; obsidian-git will push it on its next backup.

1. A headless check script using `packages/core`: notes per type, unclassified notes, unresolved links (e.g. `placeholder.png`, `IMAGE HERE`), schema hints, unparseable dates.
2. Open the vault in the app (**Open vault folder…**): Table per type, Timeline from 0 to 1378 APC, Graph, the calendar preview.
3. Open it in Obsidian: properties panel, Dataview pages, Fantasy Calendar events, Templater.
4. Commit on the Avasar branch; the user merges and pushes.

## 4. Possible app changes found along the way

Found during the conversion:
- **Done** (commit `63905a3`): comma-separated tag strings, secret callouts in CRLF notes, Obsidian's templates folder.
- **Done:** the Table view showed only the link from a text value that contains one (`"[[Gulstad, City of Gold]] is founded"` showed as "Gulstad, City of Gold"). It now shows the whole text, with each link clickable under its display name; sorting and CSV export use the same text.
- **Open:** inline Dataview queries (`= this.description`) aren't rendered. They would let the description blocks show as plain text in both apps.

- Folder- or tag-based default types (`type-rules` in `config.yaml`) would avoid writing `type:` into 400 notes. Worth deciding before step 4; the plan assumes explicit `type:` because Obsidian and Dataview then see it too.
- Reading dates like `1167 APC` (year + era suffix) directly, instead of converting them.
- A "place this note" worklist for vaults without coordinates.

## 5. Questions for the user

1. World scale: how wide is the world map in km (or what is the planet's size)? A world scale has not yet been decided on. The radius of the planet is 1.051x Earth Radius. The maps that exist show a smaller continent, and does not show the whole world. Scale should be based on these smaller maps, and things will later be added around them. The file titled AvasarWorldmapOld is an old map that should not be used. Look at the TurochanSaxum and OhkyrDominionV3 maps when deciding the scale, these are the most up-to-date maps. Scale everything else to fit. **Decided: 60 km per hex on TurochanSaxum (section 6).**
2. Should `draft: true` notes be hidden from players? No.
3. Replace `date`/`nation` with `fc-date`/`region`, or keep both permanently? Yes, replace.
4. Belleros has no content yet: create a placeholder continent note? Create a placeholder note.
5. Should the converted vault keep Obsidian's config as `.obsidian/` from now on (is `.obsidian-old` a deliberate rename)? Yes, keep it as .obsidian/
6. Folder/tag type rules in the app (section 4) or explicit `type:` in every note? Explicit type in every note.

## 6. World scale

**Decision: one hex on the Turochan/Saxum map is 60 km across (flat side to flat side), about 37 miles.** Every other map is scaled to fit it.

### How it was worked out

- **The only real ruler is the hex grid on `TurochanSaxum.jpg`.** It uses flat-topped hexes 354 px across in the 6144 × 4608 image (measured from the grid lines). No note gives a distance between places. The only one, "half a day's travel" from Stenholt to its mine, is local. Havdal's city map has a scale bar, but that sets only the city's own scale.
- **Choosing 60 km** (the user's choice, over a first proposal of 40 km) gives a larger world that still fits the notes:
  - Settlements on the Turochan/Saxum map sit 1–2 hexes apart, so 60–120 km, two to four days on foot.
  - Saxum, "a small but prosperous nation", is about 15 hexes of land, roughly 45,000 km² (about the size of Denmark). With Gulstad at 130k and Havdal at 96k, the nation would hold 1–2 million people at medieval densities.
  - The Fracrish Mountains come out about 430 km long.
  - Saxum's cold rain and Storm's Reach's warm, dry plains are ~450 km apart. That is still close for such a change in climate, so the mountains' rain shadow, or magic, still has to explain it.
- **Ohkyr Dominion v3** has no grid. It was fitted through the Elisus/Separi overview: Velmira and Chalayan lie on the stretch of coast between the Dragonback range and Elisus's north-east corner. The forested coast in the map's top-right corner is Separi (Akmé), and the forest past Deyruk leads to Drufali.
- **Separi and So'Dar** were fitted the same way, against the overview's outlines. Separi's width and height both give the same scale, which is a good sign. So'Dar's two estimates differ by about 25%, so it is the least certain.
- **The planet:** radius 6,696 km, circumference 42,070 km, 116.9 km per degree of latitude. Elisus spans about 1,725 km north to south (~15° of latitude), and Elisus and Separi together about 2,800 km east to west. That leaves most of the globe free for Belleros and later lands.

### Map sizes

| Map | Pixels | km per px | Covers (km) | Confidence |
|---|---|---|---|---|
| TurochanSaxum.jpg | 6144 × 4608 | 0.169 | 1,040 × 780 | High (hex grid) |
| OhkyrDominionV3.png | 1920 × 1080 | 0.42 | 810 × 450 | Medium (±25%) |
| SepariMap.jpg | 3072 × 4096 | 0.30 | 930 × 1,245 | Medium |
| SoDarEmpire.jpg | 1536 × 2048 | 0.54 | 825 × 1,110 | Low |
| SepariElisus.jpg (overview) | 2048 × 1536 | ~1.36 | ~2,790 × 2,090 | Low (older and drawn differently; stretch to fit) |
| havdal.png | 4314 × 3888 | 0.00054 | 2.3 × 2.1 | High (scale bar) |
| kvistrfjord.png, stenholt.png | 4095 × 4095 | ~0.00008 | ~0.33 × 0.33 | Low (house sizes) |

Elisus is roughly 1,560 × 1,725 km (≈ 1.6 million km² of land, about the size of Iran). Separi is about 870 × 1,125 km (≈ 0.7 million km²).

### Resulting distances

Straight-line distances. Travel times assume roads and open country: on foot 30 km/day, on horseback 50 km/day, a sailing ship 150 km/day. Mountains and the Earthwound Plains roughly halve the land speeds.

| From → to | Distance | On foot | Horse | Ship |
|---|---|---|---|---|
| **Within Turochan and Saxum** (high confidence) | | | | |
| Gulstad → Havdal | 58 km | 2 days | 1 day | |
| Gulstad → Fjellfot | 66 km | 2 days | 1½ days | |
| Gulstad → Odverg | 93 km | 3 days | 2 days | |
| Velus → Neptere | 104 km | 3½ days | 2 days | |
| Velus → Nyrif | 189 km | 6 days | 4 days | |
| Fjellfot → Nyrif (Fracrish pass) | 192 km | 10–13 days | 6–8 days | |
| Velus → Eldhein (Taundor Fragments) | 312 km | | | 2 days |
| Velus → Gulstad | 420 km | 14–18 days | 8–10 days | |
| Velus → Virston | 422 km | | | 3 days |
| Length of the Fracrish Mountains | ~430 km | | | |
| **Ohkyr Dominion** (medium confidence) | | | | |
| Halzarin → Chalayan | 78 km | 2½ days | 1½ days | |
| Chalayan → Deyruk | 138 km | 4½ days | 3 days | |
| Chalayan → Kesiyra (Karaselket Chain) | 146 km | | | 1 day |
| Velmira → Chalayan (the Highroad, "the width of the country") | 258 km | 9 days | 5 days | 2 days |
| Gulstad → Velmira (via the Earthwound Plains highway) | ~375–450 km | 18–23 days | 11–12 days | |
| **Separi** (medium confidence) | | | | |
| Nevaire → Delfum | 110 km | 3½ days | 2 days | |
| Nevaire → Hecar | 167 km | 5½ days | 3½ days | |
| Drufali → Nevaire | 390 km | 13 days | 8 days | |
| Drufali → Raazhan capital | 810 km | 27 days | 16 days | |
| Width of the Akmé jungle | ~260 km | | | |
| **So'Dar and Preᴙ** (low confidence) | | | | |
| Iglice → Starfall's Crest | 234 km | 8 days | 5 days | |
| Wrᴎgord → Iglice | 390 km | 13 days | 8 days | |
| Dawnfrei → Iglice | 675 km | 22 days | 13–14 days | |
| **Across Elisus and Separi** (low confidence; from the overview map) | | | | |
| Chalayan → Drufali | ~260 km | 9 days | 5 days | 2 days |
| Velus → Wrᴎgord | ~465 km | | | |
| Gulstad → Drufali | ~800 km | 27 days | 16 days | |
| Velus → Drufali | ~1,200 km | 40 days | 24 days | |
| Elisus, north tip to south coast | ~1,725 km | | | |
