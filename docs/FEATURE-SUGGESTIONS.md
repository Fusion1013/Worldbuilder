---
title: Worldbuilder — Suggested Major Features
status: draft
date: 2026-12-22
tags: [planning, worldbuilder, avasar]
---

# Worldbuilder — Suggested major features

What Worldbuilder covers today, what the Avasar vault still needs, and the large features that would close the gap. Each suggestion is a starting point for its own design document, not a design.

**In short.** Worldbuilder is strong at showing and editing *structured* facts: places, dates, borders, relations, populations. Avasar is mostly *unstructured or unwritten*: its 46 characters have no factions, homes or birth dates, and about a quarter of its typed notes hold almost nothing. So the most useful next features are ones that turn prose into structure, show what is missing, and model what makes Avasar unusual (planes, moons, a 653-day year).

The first five to build:

1. [World workbench](#1-world-workbench): what is missing, thin or unfinished
2. [Prose to structure](#2-prose-to-structure): suggest properties and relations from existing text
3. [Sky, seasons and almanac](#3-sky-seasons-and-almanac)
4. [Planes and portals](#4-planes-and-portals)
5. [Languages](#5-languages-already-designed), phases L1 and L2 first

---

## 1. Where the project stands

| Area | State | Main gaps |
|---|---|---|
| Vault, notes, types, undo | Built | No link-safe rename in the Explorer, no command palette ([UX-REVIEW.md](UX-REVIEW.md) §3.1, §1.5) |
| Maps and map editor | Built (phases 2, 4, 8) | Flat only, no globe or projections |
| Geography | Phases 7a to 7d built | Hover preview, several pins, recorded sightings; Avasar has its equator and two climate rules, but no fields yet |
| Time and history | Built (phase 3) | Chronicle, recurring events, relative dates ([HISTORY-UX.md](HISTORY-UX.md) §6, §4.3, §3.4) |
| Battles and scenarios | Built (phase 5) | Video export |
| Players and secrets | Built (phase 6) | Player website, fog of war |
| Text editor | Built (phase 9) | — |
| Population calculator | Built (phase 10) | Army supply, trade routes and taxes are listed in the app as "later" |
| Docking and layouts | Built (phase 11) | — |
| Relations and boards | Built (R1–R7) | Little in Avasar to show yet |
| Languages | Designed ([LANGUAGES.md](LANGUAGES.md)), no code | Everything (L1–L8) |

The pattern: the *views* are far along. What is missing is help with **getting content in**, **seeing what is absent**, and **systems beyond geography and people** (cosmology, economy, institutions, language).

## 2. What Avasar shows

Measured on `worlds/AvasarVault-Worldbuilder` on 2026-12-22, with templates left out. Counts come from a quick text scan, so treat them as close rather than exact.

| Finding | Numbers | Points to |
|---|---|---|
| Many notes are stubs | Of 453 typed notes, 105 have no description and under 25 words of prose. 61 of those are effectively empty (24 are months and weekdays) | 1 |
| Wanted notes that don't exist | Just under 100 link targets, including Akmé (12 links), Taundor (11) and Siar Wilds (8) | 1 |
| Unfinished markers | 52 notes have a `todo`; 47 still have placeholder images or quotes | 1, 13 |
| Characters are almost unconnected | 46 characters: none has a `faction`, `home`, parents, partner or birth date. 38 have a prose description | 2 |
| Factions have few links | 45 factions: 4 name leaders, 5 a base | 2, 8 |
| History is lopsided | 32 of 36 events are in Saxum. No dated note falls between 308 and 1167 APC. One war, no battles, reigns or treaties | 1, 9 |
| The cosmos matters and isn't modelled | 22 planes, 16 deities, a planet system with orbits, two moons whose eclipses weaken planar borders. 13 notes mention portals or rifts | 3, 4 |
| The year is 653 days | Agriculture, crops and winters are designed around it. The calendar has no seasons | 3 |
| Resources are rich, trade is text | 93 materials and plants with rarity and cost strings (`113.40gp`); city `imports` and `exports` are free text | 7 |
| Languages are uneven | 18 languages in 9 groups. Two (Soldovin, Korinari) have about 1,000 words each, the rest under 130 | 5 |
| The planet is only partly mapped | 4 GPlates files, a planet radius, no equator. Regional maps cover part of two continents | 6, 10 |
| Several people edit it | `editors` names four people; the vault syncs through obsidian-git | 12 |
| No play yet | No session notes | 11 |

## 3. Summary

Size: **M** is one or two phases, **L** three or more. Value is for Avasar specifically.

| # | Feature | Value | Size | Status |
|---|---|---|---|---|
| 1 | World workbench | High | M | New |
| 2 | Prose to structure | High | M–L | New |
| 3 | Sky, seasons and almanac | High | M–L | Seasons designed, rest new |
| 4 | Planes and portals | High | L | C0 to C6 built ([PLANES.md](PLANES.md)) |
| 5 | Languages | High | L | Designed |
| 6 | Finish geography (7c, 7d) | Medium–high | L | Built |
| 7 | Goods, trade and economy | Medium–high | L | Partly built (grain only) |
| 8 | Institutions, offices and laws | Medium–high | M | New |
| 9 | Chronicle and history gaps | Medium | M | Chronicle designed, rest new |
| 10 | Globe and projections | Medium | L | New |
| 11 | Campaign tools | Low now, high once play starts | L | Partly designed |
| 12 | Collaboration and review | Medium | M | New |
| 13 | Visual reference library | Medium | M | New |
| 14 | Plot threads and alternative futures | Medium | M–L | New |
| 15 | Player website | Medium | M–L | Designed |

---

## 4. Build first

### 1. World workbench

**Problem.** Nothing answers "what should I work on next?". Checks finds contradictions, but not absences. Broken links are marked where they occur; there is no list of them for the whole world.

**Feature.** A panel with:
- **Wanted notes:** missing link targets ranked by how often they are linked, with the sentences that mention them. One click creates the note with a guessed type.
- **Stubs and unfinished notes:** thin text, placeholder images, `TBD`, `todo` and `draft`, sorted by how many notes link to them. A thin nation matters more than a thin mineral.
- **Coverage grid:** nations across the top; cities, people, factions, events, languages, laws down the side. Empty cells show at a glance that nearly all history is Saxum's.
- **Expected fields per type:** the schema marks which fields a finished note should have, and the panel shows completeness.
- **Prompts:** questions built from gaps ("Who rules Dar'Heva?", "What happened in Ohkyr between 308 and 1167?").

**First slice.** Wanted notes and stubs, as an extra tab in Checks.

**Builds on.** The vault index, schemas and Checks. No new file formats beyond an `expected` flag in type schemas.

### 2. Prose to structure

**Problem.** Boards, the relations layer, the timeline and kinship need properties. Avasar has the facts in sentences: an edict's description says who wrote it, but the event has no participants. The conversion scripts lifted infoboxes; the prose was left alone.

**Feature.** A review queue of suggestions, each with its source sentence, to accept, edit or reject:
- **Rule-based first:** links near cue words ("led by", "founded", "born in", "capital of") become relation suggestions, checked against the schema's target types.
- **Unlinked mentions** across the whole world, not one note at a time.
- **Dates in text** ("in 1254 APC") become `fc-date` or dated property values.
- **Infobox sync:** show where a callout and the properties disagree, and offer a rendered infobox built from properties, so facts live in one place.
- **Optional AI pass, off by default:** same queue and same review. [DESIGN.md](DESIGN.md) already lists opt-in AI assists for later. It needs a clear statement of what text leaves the machine, and secret notes excluded by default.

**First slice.** Characters and factions only: suggest `faction`, `home`, `leaders` and `region`. This alone would give the relation boards something to draw.

**Risk.** Wrong suggestions are worse than none. Nothing is written without review, and rejected suggestions are remembered.

### 3. Sky, seasons and almanac

**Problem.** Avasar's magic follows the sky: moon phases strengthen or weaken planes, eclipses matter more, and a "double eclipse" comes about every 30 years. Worldbuilder shows moon phases only. The calendar has no seasons, though the long winter shapes farming, travel and war.

**Year length (done 2026-12-22).** The population calculator used a 365-day food year. It now takes the length of the year, and the months that grain stores are counted in, from the world's default calendar. Avasar's 653-day year needs about 1.8 times the grain per person. Growth rates and the parent-age limits in Checks are still per calendar year, with defaults that suit an Earth-length one: see question 3. Whether Avasar's crops yield more per harvest stays the author's choice.

**Feature.**
- **Seasons** in the calendar, as designed in [GEOGRAPHY.md](GEOGRAPHY.md) §9.7, including the `season` and `month` query terms that currently report "not built yet".
- **A sky model:** star, planets and moons with periods, and enough about the moons' orbits to predict eclipses. Phase cycles alone can't: Junon and Brudash are at exactly 2:1 (81.642 and 40.821 days), so they line up the same way every cycle.
- **Rare events placed by hand** where the lore wins over physics, such as the Shattered Eclipse.
- **Influences:** rules such as "full Junon strengthens the negative aspect of the attuned gods", shown for the cursor's date and usable in queries.
- **Almanac view:** per month, the phases, eclipses, festivals, planting and harvest, and session days. Includes recurring events, which HISTORY-UX §4.3 also asks for.
- **"When is the next…?"** search: the next total eclipse in winter, for example.

**First slice.** Seasons and recurring events.

### 4. Planes and portals

*Designed in [PLANES.md](PLANES.md), as phases C0 to C6. C0 (fixes), C1 (portals), C2 (the cosmology board), C3 (planes with maps), C4 (planar bleed), C5 (echo planes) and C6 (journeys, sources and trade) are built. Portals in route finding wait for 7d.*

**Problem.** Planes are central to Avasar but are ordinary notes. Spaces assume a parent and a footprint (a city inside a world). Tenebris isn't *inside* anything; it touches the world at a rift in Odverg.

**Feature.**
- **Planes as spaces without a footprint:** each can have its own maps, or none.
- **Portals** as a type with two ends (place and plane), and opening conditions: always, a moon phase, a date range, or free text. The map shows which are open at the cursor. Conditions based on the sky need feature 3.
- **Cosmology board:** planes, their gods, celestial bodies and metals, with inner, transitive and bubble planes laid out by kind. Reuses the board engine and could replace `Planetary Map.canvas`.
- **Echo planes** that reuse the parent's geography with changes, as the Shadow Plane does.
- **Planar bleed around portals:** the vault already has a `planar-bleed` zone type; a portal could create one with a strength and radius, so plants and creatures respond through `found-in`.
- **Connected travel and trade:** routes can pass through a portal, so planar metals have a traceable source.

**First slice.** The portal type, drawn on the map at its material end, plus the cosmology board.

### 5. Languages (already designed)

[LANGUAGES.md](LANGUAGES.md) is thorough and fits Avasar. The suggestion is only about order:

- **L1 (notes and map) is cheap here:** 15 of 18 languages already list regions.
- **L2 (sounds and name generator) helps most:** thin nations need names that sound right. Learn from existing Soldovin and Korinari names.
- **Bring forward an importer** for grammar tables and word lists in note bodies, since the two developed languages are written that way.
- **L4 (evolution) can wait** until at least one root language has a lexicon.

---

## 5. Build next

### 6. Finish geography (7c and 7d)

*Built: see [PHASE7C.md](PHASE7C.md) and [PHASE7D.md](PHASE7D.md). Avasar's equator is set at y = -2400; So'Dar's snow is magic.*

Designed in [GEOGRAPHY.md](GEOGRAPHY.md) §11. For Avasar, the order could be: thematic layers and data coverage, then terrain-aware travel, then climate fields and rules, then encounters. Only two biome zones exist today, so a way to get plausible climate and biomes from latitude and elevation would save much hand work. That needs a decision on where the equator lies.

### 7. Goods, trade and economy

**Problem.** The population model traces grain over roads, rivers and sea. Everything else Avasar trades (planar metals, dyes, ships) is text.

**Feature.**
- **Goods as links:** `exports` and `imports` point at material, plant and resource notes, with amounts optional. A migration turns "Metals, Lumber, Grain" into links where they resolve.
- **Trade network on the map:** who supplies whom, the routes used, and what happens when a war or siege closes one.
- **Currencies and prices:** parse `113.40gp` as a value, convert between currencies (gp, SAC), and vary price by distance and rarity.
- **Checks:** a city exporting something found nowhere near it, or a need no one supplies.
- **The three calculators already promised in the app:** army supply, trade routes, taxes and levies.

**First slice.** Goods as links and a supply-and-demand map layer, with no simulation.

### 8. Institutions, offices and laws

**Problem.** Avasar is full of councils, guilds and orders, but a government is one text field. Reigns cover a single ruler of a place, not thirteen council seats.

**Feature.**
- **Offices** within a faction or nation: a title, number of seats, how it is filled, and who held it when. This gives characters dated careers.
- **Organization chart** as a board layout, at any date: branches, ranks and chain of command.
- **Laws** with a start, an end, a jurisdiction and what they amend, so "what was legal here in 1260?" has an answer. Saxum already has four dated laws.
- **Diplomatic status** between nations over time, shown as a matrix (the relations matrix exists) and as map tint.
- **Checks:** a seat held by someone dead, or two holders of a single office.

**First slice.** Offices with dated holders, and the chart.

### 9. Chronicle and history gaps

The Chronicle (HISTORY-UX §6) is a readable, editable list of everything that happened. Extend it with:
- **Density strip:** events per century and nation, which would show the 859-year gap immediately.
- **Parallel columns:** nations side by side, to see what Ohkyr was doing during Saxum's reforms.
- **Cause and effect links** between events, with a chain view and a check that causes come first.
- **Eras per nation**, for periods that differ between regions.

### 10. Globe and projections

**Problem.** Avasar is a planet with a known radius and GPlates tectonic data, but its map is a flat plane in kilometres. Distances and shapes drift as continents are added.

**Feature.** A globe view, a chosen projection per map, import of `.gpml` plates and coastlines, and derived latitude, day length and climate bands. Day length and sun height would feed features 3 and 6.

**Risk.** This touches coordinates, measuring, snapping and rendering. Start with a read-only globe that shows existing maps, and settle the equator first. Do it before Belleros and the rest of the world are mapped, since moving things later costs more.

---

## 6. Later, or when the need appears

### 11. Campaign tools

Player view, secrets, sessions and battles exist. Missing for running a game: a **session prep board** (scenes, people, places and handouts to reveal), **quests and clues** with who knows what, **party tracking** on the map with travel days, **encounters** (7d), **fog of war**, and **stat blocks** (Avasar already has a 5e stat block plugin installed). Worth doing when Avasar gets its first session.

### 12. Collaboration and review

Several people work on Avasar through git. Worldbuilder could show **what changed since you last looked**, as facts ("Havdal: ruler changed") rather than text diffs; **assign notes and todos** using the `editors` and `todo` keys already there; keep **comments** on notes; and offer a **merge view** for conflicts. Live co-editing is not suggested.

### 13. Visual reference library

About 70 images, and 47 notes that still have placeholders. An **image browser** with tags, source and artist credit, "used in" links, and drag onto a note. Also **mood boards** per nation or culture, a list of notes that lack an image, and a **heraldry and flag maker** whose output can be used as map icons.

### 14. Plot threads and alternative futures

"A war is brewing" between So'Dar and Maulik, yet the future can only be written as fact. **Branches** would hold possible events, borders and rulers on top of the real timeline, to compare, discard or promote to canon. **Plot threads** would group events, people and secrets with a status. This also helps writers. The base-plus-changes model needs care, because every view reads the vault through one timeline.

### 15. Player website

Designed in DESIGN.md §10.4: a static, secrets-free export with maps and timelines. Avasar already has an HTML export plugin installed, which suggests the need is real. The secrets filter exists, so most of the work is page rendering and a lightweight map viewer.

### Smaller ideas

- **Culture sheets:** customs, food, dress, naming and festivals, compared side by side. Avasar has four culture notes, and city `races` is free text.
- **Magic systems:** sources, costs and limits as notes, with material properties feeding item effects.
- **Species and ecology:** food webs from `found-in` and diet, with checks for predators without prey.
- **Creature paths:** worldbeasts that wander, such as Hiosu carrying its city, shown as moving places over time.
- **Bulk editing** in Table: set a property on many notes at once.
- **Printable gazetteer:** a nation as a PDF chapter with its map, cities, people and history.

---

## 7. Suggested order

| Step | Work | Why then |
|---|---|---|
| 1 | Workbench first slice | Small, and it guides all later writing |
| 2 | Prose to structure, characters and factions | Makes the relation features useful for Avasar |
| 3 | Seasons and recurring events, then sky | Portals, farming and travel depend on it |
| 4 | Languages L1 and L2 | Names are needed for every new note |
| 5 | Planes and portals | Uses the sky model for opening conditions |
| 6 | Offices, chronicle, goods as links | Independent of each other, any order |
| 7 | Geography 7c and 7d (built), globe | The equator is settled |

The quick wins in [UX-REVIEW.md](UX-REVIEW.md) §11 are not repeated here, but the command palette and link-safe rename help every feature above and could go in between.

## 8. Questions to settle

1. **What is Avasar for next?** A campaign would move features 11 and 15 up; pure worldbuilding keeps this order.
2. **AI assistance:** is an opt-in pass wanted for feature 2, or rules only?
3. **Year length:** do ages in Avasar count 653-day years? "About 30 years old" would then be about 54 Earth years. Growth rates and age checks depend on it.
4. **Eclipses:** should the sky model calculate them, or should they be placed by hand?
5. **Equator:** which latitude is Elisus at? Climate, day length and the globe need this.
6. **Generic or Avasar-first?** Planes and the sky are written here as general features that other worlds can leave off.
