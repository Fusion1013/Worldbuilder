---
title: Worldbuilder — Phase 0 report
date: 2026-12-14
tags: [worldbuilder, phase-0]
---

# Phase 0 report: technical spikes

Phase 0 tested the riskiest parts of the [design](DESIGN.md) before any product code is written. All spike code is in `spikes/`. Run the automated tests with `npm test` in that folder (27 tests).

**Verdict: every spike met its target; no fallback is needed.** The design changes the spikes call for are listed in [What changed in the design](#what-changed-in-the-design). Four checks need Obsidian itself and are waiting for you: see [Manual checks](#manual-checks-in-obsidian).

| Spike | Target | Result | Status |
|---|---|---|---|
| Lossless frontmatter editing | 50+ notes, edits change only their own lines | 112 notes (28 fixtures × 4 encodings), 300+ edits, 7,500 random edit sequences | ✅ Pass |
| Calendar engine | Exact date maths, Calendarium-compatible | Matches JavaScript's dates over 5,000 years; Calendarium's leap rule reproduced exactly | ✅ Pass |
| "What exists at date T" | < 16 ms per redraw for 10,000 notes | 0.005–0.009 ms per query | ✅ Pass |
| Image tiling | 16k × 16k map | 5,461 tiles in 3.6 s | ✅ Pass |
| Map with 5,000 markers | 60 fps pan/zoom | 60 fps pan, 57 fps zoom | ✅ Pass |
| Battle playback, 300 units | 60 fps, also scrubbing backwards | 60 fps playback and scrubbing; 57 fps while also panning | ✅ Pass |
| File watching and safe writes | No false alarms, no missed changes, no lost edits | 500/500 own writes recognised, 100/100 outside edits caught, 38 overwrites prevented | ✅ Pass |
| `@` in property names | Accepted by Obsidian and Dataview | Dataview: yes, with caveats. Obsidian's panel: manual check pending | ⏳ Partly verified |
| Sync of the Worldbuilder folder | Settle the default folder name | Obsidian Sync skips dot-folders: default changes to `_worldbuilder/` | ✅ Decided |

---

## 1. Lossless frontmatter editing (`spikes/yaml-roundtrip/`)

**Approach.** The note is parsed with the `yaml` package only to find *where* each property's value sits in the text; an edit replaces exactly that span. Nothing else is re-serialized.

**Key finding: Obsidian bundles the same `yaml` package** (its app bundle contains `YAMLParseError`, which only that library defines). Worldbuilder and Obsidian will therefore read every value identically: YAML 1.2 core schema.

**Corpus.** 28 fixture notes in `spikes/fixtures/notes/`, each in LF, CRLF, BOM+LF and BOM+CRLF: Obsidian Properties-panel style, flow lists with comments, Calendarium string and object dates, temporal keys, Templater, Dataview inline fields and queries, Excalidraw, block scalars, odd quoting, YAML scalar edge cases, no/empty/unclosed/EOF frontmatter, invalid YAML, duplicate keys, a horizontal rule in the body, trailing whitespace, anchors, nested objects, odd keys, empty values, a 50-key note, mixed line endings, secrets, sessions and a map note.

**Results**
- Splitting and re-joining reproduces all 112 notes byte for byte.
- Setting every property of every note (300+ edits): only that property's lines change, every other value stays identical, the body is untouched, CRLF stays CRLF, and undo restores the exact original bytes.
- Re-setting a property to its current value writes nothing (keeps `1190.0`, quoting and comments as they are).
- Obsidian's 2-space block lists stay block lists; flow lists stay flow, and trailing comments survive.
- Dated keys (`ruler@1020`) are inserted right after the base key in date order.
- Invalid YAML and duplicate keys are refused, never overwritten (other keys in a duplicate-key note can still be edited).
- Property-based test: 7,500 random notes in random styles with random sequences of set / delete / dated-set operations, LF and CRLF; the parsed result always matches the model.

**Bugs the tests found and fixed during the spike**: multi-line text values (now written as `|` block scalars), characters like `{` inside `[...]` lists (now quoted where flow syntax needs it), and rewriting unchanged values.

**YAML typing facts that affect Worldbuilder** (as Obsidian reads them):

| Written | Read as | Consequence |
|---|---|---|
| `fc-date: 1040-03-12` | string | Fine: full dates are always strings. |
| `fc-date: 1040` | number 1040 | Calendarium misreads it (see §2). Worldbuilder writes `"1040"`. |
| `padded: 0312` | number 312 | Zero padding is lost on bare years; another reason to quote them. |
| `flag: yes` | string "yes" | YAML 1.1 booleans are plain strings. |
| `version: 1.10` | number 1.1 | Schema hint should suggest quoting version-like text. |

## 2. Calendars and Calendarium (`spikes/calendar/`)

**Calendarium's date rules**, read from its source code (github.com/javalent/calendarium, `main` branch):
- Date keys: `fc-date`, or `fc-start` as an alias; `fc-end`; `fc-calendar` (matched case-insensitively by calendar name or id); `fc-category`; also `fc-display-name`, `fc-description`, `fc-img` and `fc-ignore`.
- String dates are always **year-month-day**. The calendar's own display format is not used for parsing (that code is commented out).
- Months are numbered from 1 **counting intercalary months**, or given by name prefix (`1040-Thaw-12`). Leap days can be named in the month position.
- A leading minus means a negative year. A fourth segment is an ordering key for events on the same day.
- `*` in any position, or `[a-b]` ranges, make a **repeating** event.
- Partial dates (`"1040"`, `"1040-03"`) are shown on the **first day** of the year or month.
- An object `{year, month, day}` is accepted, with the month numbered from 1.
- **An unquoted number is misread.** `fc-date: 1040` reaches Calendarium as a number. Calendarium then treats it as a date object with no fields, which it reads as a wildcard: a repeating event (or an error). Worldbuilder must write partial dates as quoted strings and warn when it finds bare numbers.

**Engine results**
- Gregorian set up the Calendarium way (leap day every 4 years, except every 100, except every 400) matches JavaScript's proleptic Gregorian dates for every tested day across 5,000 years (years -1000 to 4000).
- The leap-day function is a line-for-line reproduction of Calendarium's `testLeapDay`, checked over 300 years with offsets and exclusions.
- A deliberately awkward fantasy calendar works:
  - an intercalary festival month
  - a month that only exists every 7th year
  - a leap day with an exception rule
  - eras
- Every day from year -600 to 2600 round-trips, and the days run on without gaps or repeats.
- Canonical strings are zero-padded and round-trip: `0312-01-01`, `-0055-04-09`, `"0312"`, `1040-02`.
- Temporal properties resolve as designed:
  - a value is unknown before the first dated value;
  - a dated value takes effect from its date, stepwise;
  - numbers can be interpolated linearly;
  - a property with no dated values falls back to its plain value.
- Scenario times parse in both forms: clock times (`05:30`, `D2 06:00`) and rounds (`R3:2`).
- Speed: 0.1 µs per date conversion; 0.005–0.009 ms to find what exists at a date among 10,000 notes.

**Simplification to fix in Phase 1:** weekdays currently count intercalary days. Calendarium skips them.

## 3. Map, tiles and battle playback (`spikes/tiler/`, `spikes/map-perf/`)

**Tiling (Rust, `image` + `rayon`).** A procedurally generated 16,384 × 16,384 map decodes in 0.56 s and becomes a 7-level pyramid of 5,461 JPEG tiles (27 MB) in 3.6 s total.
*Finding:* the `image` crate refuses images over 512 MB decoded by default ("InsufficientMemory"); the tiler must lift that limit explicitly.
*Caveat:* the test PNG is only 8 MB because the noise compresses well; a painted map at this size is far larger on disk. Decoding works per pixel, so its time should be similar, but this hasn't been measured.

**Browser benchmark.** Leaflet with CRS.Simple, 5,000 canvas circle markers, and a PixiJS WebGL overlay animating a synthetic battle: 300 units with 60 keyframes each, trails and 100 morphing areas. It ran in the app's built-in Chromium browser (same engine family as Tauri's WebView2 on Windows) at 846 × 889 on a 60 Hz display. Results from the second run (the first showed one isolated 362 ms stall while scrubbing that didn't recur):

| Scenario | fps | p95 frame | Our work per frame (avg / p95) |
|---|---|---|---|
| Pan, 5,000 markers, zoomed out | 60 | 16.8 ms | 1.7 / 2.4 ms |
| Pan, 5,000 markers, zoom 4 | 60 | 16.8 ms | 0.9 / 1.2 ms |
| Continuous fractional zoom | 57 | 17.0 ms | 1.8 / 4.2 ms |
| Battle playback | 60 | 16.8 ms | 2.9 / 3.5 ms |
| Scrub backwards + random jumps | 60 | 16.8 ms | 2.9 / 3.3 ms |
| Playback while panning | 57 | 33.2 ms | 4.6 / 5.6 ms |

`stateAt` (the pure "battle at time T" function) takes 10–16 µs for 300 units and 100 areas. Scrubbing backwards gives exactly the same frames as playing forwards.

**Integration note:** the PixiJS layer follows the map with a single container transform per frame, which is cheap. Leaflet's *animated* zoom wasn't covered (the benchmark zoomed without animation). Phase 1 must sync the overlay to Leaflet's `zoomanim` event, or hide it during the animation.

## 4. File watching and safe writes (`spikes/watcher/`)

A Rust self-test using the `notify` crate (the same crate Tauri apps use), with batching of rapid changes (100 ms), echo suppression by content hash, atomic writes (temp file, flush, rename) and a read-before-write check. It ran on a 200-note test vault:

| Test | Result |
|---|---|
| 500 app writes | 0.8 ms each; 500/500 recognised as the app's own; 0 false "external change" alarms; 503 temp-file events filtered out |
| 100 outside in-place writes | 100/100 detected; median 109 ms, max 114 ms (including the 100 ms batching window) |
| App and an outside writer on the same 20 files at once | 362 app writes went through and 38 were refused because the file had changed since it was read; 0 half-written files read; index in sync with disk afterwards |
| 10 outside renames + 10 deletes | All seen; leftover temp files: 0 |

**Remaining gap:** the check before writing and the rename aren't one atomic step on Windows. A change landing in the sub-millisecond gap between them would be overwritten. Phase 1 should re-read after each write and offer a restore if the replaced content wasn't the expected version.

Not covered: the Tauri shell itself (the spike is plain Rust using the same crates), and behaviour while Obsidian has the file open (manual check 4).

## 5. `@` in property names, and syncing

**Dataview** (from its source, `src/util/normalize.ts`) keeps every frontmatter key under its original name **and** under a canonical name with `@` removed and the rest lower-cased:
- `ruler@1038` is also available as `ruler1038`.
- In queries, `@` can't appear in a plain identifier. Use `row["ruler@1038"]` or the canonical `ruler1038`.

The design's Dataview guidance should say so.

**Obsidian's Properties panel** with `@` keys: needs manual check 1.

**Sync.** Obsidian's help page (obsidian.md/help/sync/settings) says hidden files and folders are excluded from Obsidian Sync, except `.obsidian`. So `.worldbuilder/` would never reach a second device. Also:
- Sync's selective sync covers images, audio, video and PDFs by default. Other file types need **"Sync all other types"**.
- That page doesn't name `.json` or `.geojson`, so whether they count as "other types" is inferred, not confirmed. If they do, sidecar files (shapes, scenarios, map art) need that option turned on.
- git and Syncthing sync dot-folders unless told not to (their standard behaviour). Other tools weren't checked.

---

## What changed in the design

These findings are now in [DESIGN.md](DESIGN.md) (version 0.4):

1. **Worldbuilder folder** defaults to the visible `_worldbuilder/` (§4.1, §4.9). Worldbuilder adds it to Obsidian's "Excluded files", so it stays out of Obsidian's search and graph. The **cache moves out of the vault** into the app's own data folder, keyed by vault, so sync tools never carry it.
2. **Obsidian Sync users** get a first-run notice to turn on "Sync all other types" for sidecar files (§4.9).
3. **Dates** (§9.3): partial dates are always written as quoted strings. Bare numbers get a warning and a one-click fix. Month numbers count intercalary months, `*` and ranges mean repeating events, and `fc-start` is read as an alias. Partial dates show on the first day in Calendarium.
4. **Dataview** (§5.7, §9.4): dated keys are queried as `row["ruler@1038"]` or `ruler1038`.
5. **Writes** (§6.2): re-read after each write to close the check-then-rename gap.
6. **Rendering** (§7.1): sync the WebGL layer with Leaflet's zoom animation; lift the image decoder's memory limit.

## Manual checks in Obsidian

Open `spikes/obsidian-check-vault` as a vault in Obsidian and follow its `CHECKLIST.md`. It covers four things:
1. `@` keys in the Properties panel.
2. The Dataview column names.
3. Where Calendarium puts bare, quoted and full dates.
4. Whether Obsidian handles Worldbuilder's temp-file-and-rename writes cleanly while the note is open (`node touch.mjs`).

If check 1 fails, the fallback key syntax is `ruler__1038`. The frontmatter code only needs its separator changed.

## Reproducing

```text
cd spikes
npm install
npm test                                          # 27 tests: frontmatter, calendar, playback
cargo run --release --manifest-path tiler/Cargo.toml -- generate map-perf/.out/world-16k.png 16384
cargo run --release --manifest-path tiler/Cargo.toml -- tile map-perf/.out/world-16k.png map-perf/.out/tiles jpg
npx esbuild map-perf/app.ts --bundle --format=iife --outfile=map-perf/.out/app.js
node map-perf/serve.mjs                           # open http://127.0.0.1:5177/map-perf/ and press "Run benchmark"
cargo run --release --manifest-path watcher/Cargo.toml -- <path to an empty scratch folder>
```
