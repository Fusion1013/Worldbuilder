# Phase 5 report: Scenarios and battles

Date: 2026-12-15. Scope (from [DESIGN.md §15](DESIGN.md#15-roadmap)):
- The scenario format, its validation, and the playback engine.
- The battle view: playback bar, phases, moments, narrative sync, statistics, trails and automatic arrows.
- The dope-sheet editor, with record mode, path drawing and groups.
- Summary mode (PNG/SVG export) and presentation mode.
- Inline playback on the world map.
- Unit symbol styles: fantasy, NATO and custom.
- Skirmish scale: tokens, grid, rounds and turns, and an initiative panel.
- Wars: armies, control areas and commit-to-borders. Journeys and spreads as scenarios.
- History consistency checks.

*Done when:* a user can build the Battle of Greyford from scratch, scrub it phase by phase with the narrative following along, and see it in context inside the Salt War on the world map; and can record a skirmish at the mill turn by turn and open it from inside the battle.

**This works** in the web build with the sample world (see "Checked" below). The native window was not run.

## What was built

| Part | Where | What it does |
|---|---|---|
| Scenario format | `packages/core/src/scenario.ts` | A `*.scenario.json` file next to the note, linked by `scenario: "[[battle-of-greyford.scenario.json]]"`. It holds sides, phases, units with keyframe tracks, points of interest, areas with keyframed shapes, annotations, moments and camera keys. `parseScenario` returns errors (the file can't be used) and warnings (it can, but something is off: unknown units in the initiative, keys out of order, unknown statuses). `writeScenario` is stable, one keyframe per line, so diffs stay readable. |
| Time | `makeClock` | Field battles use clock times ("06:30", "D2 07:00" or full dates for multi-day fights), anchored to the note's `fc-date`. Skirmishes use "R3:2" (round 3, turn 2), with a round length in seconds; turns come from the initiative list. Wars use dates in the world's calendar. Every clock also converts to world time, which is how a battle plays in place on the world map. |
| Playback | `stateAt` | A pure function: units move along their path between keys (`path` waypoints, or straight), turn, gain or lose strength and hp linearly, and change status in steps; anything not keyed holds its last value. Area shapes morph between keys (rings are resampled to match). The camera eases between keys. In the player view, secret units, areas and moments are left out until `secret-until` or until their `hidden` status ends. |
| Derived data | `trail`, `autoArrows`, `strengthSeries`, `sideTotals` | Trails behind moving units, one arrow per unit per phase for its main move, and strength over time per unit and per side for the statistics. |
| Editing | `setKey`, `retime`, `followPath`, `moveUnits`, `holdUntil`, `retreat`, `copyPreviousPhase`, `phasesFromHeadings`, `addUnit`, … | Pure functions from scenario to scenario. The app saves each result as one undo step. |
| Notes and checks | `vault.ts`, `schema.ts` | `scenarioFor(note)` compiles a note's scenario, cached by file hash. `scenarios(space)` lists every scenario in a space. New types: `skirmish` (part of a battle or war) and `unit` (an army or company with its own note). `battle` gained `battle-map`, `sides`, `victor` and `casualties`. `historyChecks()` finds contradictions; see below. |
| Battle view | `apps/desktop/src/battle/BattleView.tsx`, `scenariodraw.ts` | Opens from the note's **⚔ Open battle view** button, or **Open** on the world map. The map shows the battlefield's art, the scenario drawn on its own canvas, a playback bar with coloured phases, keyframe ticks, moments and a draggable playhead. Play, step to the next key, speed, loop a phase; Space plays, the arrow keys step. Units are formation blocks sized in metres when you're close enough, and symbols when you aren't. Trails, phase arrows and labels can be turned off. **GM view / Player view** hides secrets. **↑ <parent>** goes up to the war; a skirmish's marker (or the "Inside this battle" list) opens it. |
| Story panel | `BattlePanel.tsx` | The note's level-2 headings are the phases. The current one is highlighted and scrolls into view while the battle plays, and clicking a heading jumps to it. Moments of the phase are listed with links to their notes. **Statistics** charts strength per side, with a table; skirmishes chart hp. |
| Editing | `BattleView.tsx`, `DopeSheet.tsx` | **Edit** shows the tools and the dope sheet. **Rec** (R) records drags at the playhead: drag to move, drag the handle to turn, select several (Shift) to move them together. Tools: Unit, Path (click points, Enter or double-click, then the arrival time or blank for marching speed), Area, Arrow, Moment, Point and Camera here. The dope sheet has one lane per unit, grouped by side and then by `group`, and lanes for areas. Drag diamonds to retime them, Shift to select several, Delete to remove. The inspector edits the selected unit at the playhead (strength, status, facing, formation, conditions) and has **Hold until…**, **Retreat…**, **Promote to note** (a `unit` note, linked back) and **Remove**. **Setup** edits sides, phases (or makes them from the headings), copies the previous phase's end positions, and lists moments, points, arrows and camera keys. |
| Summary | `summary.ts` | **Summary** draws one phase, or the whole battle, as a parchment diagram: terrain from the battlefield's shapes, landmarks, areas, start outlines, numbered phase arrows, final positions, moments, a legend and a scale bar. Download it as SVG or PNG, or save the SVG in the vault. The player view leaves secrets out. |
| Presentation | `BattleView.tsx` | **Present** fills the window, follows the camera keys and shows the phase text and the latest moment as a caption. The arrow keys move between moments and phases; Esc leaves. |
| Inline playback | `InlinePlayback.tsx` | On the world map, any battle or war active at the time cursor is drawn in place: battlefield units are projected from their battlefield onto the world map. Wars follow the time cursor. Battles get a card with **▶ Play here**, a scrubber and **Open**, which keeps the time. |
| Skirmishes | `BattleView.tsx`, `BattlePanel.tsx` | Tokens (with portraits from the unit's note, when it has an `image`) with hp rings and condition marks. Drags snap to the map's grid and show the distance in squares and feet. **Turns** lists the initiative, with **Next turn** to move the playhead, and the round. A skirmish placed on a battlefield (`part-of` the battle, on a map anchored inside it) shows as a marker in the battle at its time. |
| Wars | `BattleView.tsx` | World-scale scenarios: armies as units, control areas keyframed over months. **Commit to borders** writes the area's shape at the playhead as a new dated version of the region it names, with Phase 4's `shape@date`. Journeys and spreads use the same world scale: travellers as units, a plague or a fire as an area. |
| Unit symbols | `scenariodraw.ts` | Fantasy icons, NATO frames (APP-6 style, friendly and hostile), or custom images from `assets/units/custom/<kind>.png` or `.svg`. Stored as `unit-symbols` in `config.yaml`. |
| New battles | `BattleView.tsx`, `battle/common.ts` | **Create scenario…** on a battle, skirmish, war, journey or spread note picks the scale and the map. **New battlefield** adds a space to `config.yaml` anchored at the note's place, a map note for it and `battle-map` on the note, then the scenario file and the note's `scenario` property, all as one undo step. |
| History checks | `vault.historyChecks()`, `RegionChecks.tsx` | The **Checks** dialog has a **History** tab. It finds: a plain value that disagrees with the latest dated one (with a fix); participants who weren't alive yet or were already gone; an event outside the war or battle it's part of; an `at` place that doesn't exist yet; scenario warnings and broken links; an army that isn't at a battle of its war that lists it; one person or unit in two places at once (nested events don't count); sessions that overlap. Each issue can be dismissed; dismissals are kept per world in local storage. |

## Format notes

- **Unit keys:**
  - Each key may set `pos`, `facing`, `strength`, `hp`, `status`, `formation`, `width`, `depth`, `path` (waypoints to reach `pos`), and `conditions`.
  - A key's `t` is in the scenario's clock.
- **Statuses:** `holding`, `marching`, `engaged`, `routing`, `retreating`, `hidden`, `destroyed`. `hidden` and `secret` both hide a unit from the player view; `secret-until` reveals it at a time.
- **Kinds:** infantry, cavalry, archers, artillery, ships, command, supply, hero and monster. Each has a default formation size and speed. Hero and monster are tokens.
- **Where a scenario lives:**
  - The space comes from the scenario's `space`.
  - Otherwise it comes from the note's place, then the note's `space`, then the default space.
  - A battlefield is a normal space anchored at the battle's place, so Phase 3's `pointIn` projects it onto the world map.

## Sample world

`node scripts/make-sample-vault.mjs --force` now writes 135 notes. The Phase 5 additions are:
- **The Battle of Greyford** (1037-09-14), on its own battlefield (`greyford-field`, in metres):
  - 9 units in two sides, with a reserve group;
  - river fog, the hidden Coral Reach Lancers (secret until 08:10), 2 arrows, 5 moments and camera keys;
  - three headings that match the phases.
- **The Fight at the Mill**, a skirmish inside the battle, on `mill-map` (in feet, with a 5 ft grid):
  - 6 tokens, initiative over 4 rounds;
  - a fire and a flooded yard as areas.
- **The Salt War:**
  - a world-scale scenario with the Army of Aldor and the Concord Host;
  - a "Concord-held Marches" control area tied to The Marches, and 6 moments.
- **New notes:**
  - people: Lord Cerrin, Marshal Vey, Sergeant Brask;
  - units: Army of Aldor, Concord Host, Varn Pikes;
  - landmarks: Greyford Mill, Hollow Ridge;
  - map notes for both battle maps;
  - `unit-symbols: fantasy` in `config.yaml`.
- **Data fixes:** Greyford's and Duskmere's population, which the new history checks flagged.

## Checked

- **Tests:**
  - 62 core tests pass, 7 of them new: format round trip, times, playback, derived data, editing, skirmish turns, and history checks against a small vault.
  - Both projects type-check.
  - `vite build` passes.
  - `cargo test` passes (7 tests).
- **Sample check script:** all three scenarios compile with no errors or warnings, and the player view at 07:00 has no Lancers. History checks find nothing in the sample.
- **Web build, by hand:**
  - **Inline playback:** at 1037-09-14 the Erathis map shows the war's armies and the Battle of Greyford in place. **▶ Play here** plays it on the world map; **Open** opens the battle view.
  - **Scrubbing:** going through the phases highlights the right heading and lists the phase's moments. At 08:10 the Lancers appear with their flank arrow. Close up, units draw as formation blocks.
  - **Editing:** with Rec on, dragging the Royal Horse saved one undo step, "Move Royal Horse at 08:10". Dragging its diamond retimed it by +32 min, and both edits undid cleanly.
  - **Summary:** draws phase 2 with arrows, units and annotations.
  - **Presentation:** fills the window, follows the camera and shows the caption; → goes to the next moment.
  - **The mill skirmish:**
    - It opens from the battle's "Inside this battle" list, with tokens, grid and "Round 1, turn 1".
    - In the Turns tab, **Next turn** moved to Sergeant Brask. Dragging his token with Rec on saved "Move Sergeant Brask at R1:2", snapped to the grid.
    - **↑ Battle of Greyford** returns to the battle at 09:40, where the skirmish's marker and moment show.
  - **The Salt War:** opens at world scale with armies, phases by date and the control area. **Commit to borders** wrote a new border version of The Marches dated 1037-09-14 (undone afterwards).
  - **History tab:** shows no contradictions in the sample. Moving the battle to 1040 gave 4 rows (Lord Cerrin taking part after their end, outside the war, the mill outside the battle, the Army of Aldor late), and undo cleared them.
  - **From scratch:**
    1. A new `battle` note, dated and dropped on the map.
    2. **Create scenario…**, with a new battlefield anchored there.
    3. A unit placed with the Unit tool.
    4. A route drawn with the Path tool, arriving at 07:00.
    5. The unit marches along it at 06:31, facing its way, with a trail.
- **Bugs found and fixed while checking:**
  - **Layout:** the battle map had no height because of the page layout; the shell is now a flex column.
  - **Stale map handle:** the art layer, region shapes and the battle view could use the previous map after it was replaced, which blanked the screen. They now check that the map is still live.
  - **Map art in the battle view:** it wasn't drawn; it is now, without the editing tools.
  - **Double save:** a drag was saved twice in development builds, giving a "changed elsewhere" error.
  - **Inline playback:** it didn't redraw after the map was replaced.
  - **Create scenario:** with an unplaced note, it defaulted to an unrelated map.
  - **Control areas:** they were too faint on the world map.

## Not done / left for later

- **Not run:**
  - The native window.
  - PNG download (the SVG part of the summary was checked).
  - Custom unit images (the code path is there; the sample has no images for it).
- **`prompt()` dialogs:** naming a new unit, moment or point, and a path's arrival time, use the browser's `prompt()`. macOS's webview in Tauri doesn't show those, so they need in-app dialogs before a Mac build.
- **Esc and the Checks dialog:** Esc doesn't close it (the dialog dates from Phase 4).
- **Not built:**
  - Video or GIF export of playback (still a stretch idea).
  - Fog of war beyond secrets.
  - Rules enforcement for skirmishes. This is on purpose: it records what happened.
- **Phase 6:** the player view here only hides secret scenario elements; session reveals come with Phase 6's full secrets model.
