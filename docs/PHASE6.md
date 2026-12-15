# Phase 6 report: Players and polish

Date: 2026-12-15. Scope (from [DESIGN.md §15](DESIGN.md#15-roadmap)):
- The full secrets model: blocks, properties and scenario elements, revealed by session.
- Preview as player.
- A player view window that the GM controls.
- Table view and relationship graph.
- Map export, alongside Phase 5's battle diagram export.
- `.obsidian/types.json` sync.

*Done when* (set for this phase, since the roadmap gives none):
- A secret revealed in Session N shows in the player preview and the player window as of Session N, but not before.
- The player window has no secret in it, and follows the GM's map, time and battle.
- A leak scan over everything players get finds no secret.
- The table view and the graph work at the time cursor.
- Maps export as SVG and PNG, and a player export has no secrets in it.
- Obsidian gets the property types of the schemas.

**This works** in the web build with the sample world (see "Checked" below). The native window was not run, so the player window in Tauri (a second webview) is untested.

## What was built

| Part | Where | What it does |
|---|---|---|
| Secrets | `packages/core/src/secrets.ts` | One `Redactor` decides what players may see, through a **lens**: what they know as of a session, and optionally nothing after that session's in-world date. Secret notes are `secret: true` notes, notes in a `secret-folders` folder, and `type: gm`. A secret note with `revealed-in: "[[Session 3]]"` becomes visible from that session on. Blocks: `%% comments %%` and `<!-- -->` are always removed. A `> [!secret]` callout is removed, unless its title links a session the lens has reached (`> [!secret] Revealed in [[Session 5]]`); then it shows as a "Revealed" callout. Properties: schema fields marked `secret`, keys in the config's `secret-properties`, and their dated versions are dropped, along with inline `key:: value` fields for them. Links to hidden notes become their alias or "an unknown place", "someone" or "something", and embeds of them are removed. Under "hide the future", later notes, later `key@date` versions, and an `fc-end` after the cutoff go too. |
| What players get | `playerFiles`, `playerVault` | Builds the files players get. They hold redacted notes and the config (no bookmarks, saved filters, secret lists, or spaces anchored at hidden notes; `present` moves to the lens's date). Map art loses reference images, images from secret folders, and `gm` layers. Scenarios lose secret units, areas, annotations and moments; a `secret-until` unit starts at its reveal time. Sidecars and assets go only if a visible note uses them. `playerVault` loads these into a separate read-only `Vault` (`player: true`), so a secret is absent rather than hidden: nothing can show it by mistake. |
| Reveal controls | `NotePanel.tsx`, `PropertiesForm.tsx` | A secret note has a **Players** box: **Reveal in…** a session, or **Hide again**. A session note lists **Revealed this session** and **Preview as players saw it then**. Config `secret-properties` show a GM badge like secret schema fields. Map art layers have a **GM** toggle (`gm: true` in the art file). |
| Preview as player | `player/gm.tsx`, `App.tsx` | **Players ▾** in the header: **Preview as player in this window**, **What players know** (everything revealed so far, or as of a session), **Leave out what happens after that session**. While previewing, the whole window runs on the player vault, under a purple banner. The note panel is a read-only reading view (`player/ReadNote.tsx`, which renders Markdown and Dataview without HTML injection), and the map editing tools are off. |
| Player window | `player/PlayerApp.tsx`, `player/channel.ts` | **Open player window** opens a second window (a Tauri webview, or a browser window in the web build) for the screen the players see. It gets only redacted files, by Tauri events or a BroadcastChannel; it never holds the GM's vault. It follows the GM's map, center and zoom, time cursor, timeline and open battle (in presentation mode, at the GM's playhead), unless **follows my view** is off, in which case **Send this view** pushes one view. **Players can pan, zoom and open notes** unlocks it for the table. It updates as the GM edits, and reconnects if either window reloads. A view naming a map, battle or space players don't know falls back to the world map, so a name never leaks. |
| Table view | `TableView.tsx` | **Table** in the view switcher: notes of one type (with its subtypes) as rows. Columns are the schema's fields, then any other property in use; values are as they stand at the time cursor (dated values marked ◷). It respects the filter bar, can show only what exists at the cursor, and has sortable columns, a column picker and **Export CSV**. Double-click a cell to edit it; dated values are edited in the note panel instead. |
| Relationship graph | `GraphView.tsx` | **Graph** in the view switcher: notes as nodes coloured by type and sized by links, and their links at the time cursor as edges. Property links are solid with an arrow and labelled with the schema's relation ("ruled by"); mentions in text are dashed. Hover or select a note to highlight its relations. Drag a note to pin it, double-click to unpin; wheel to zoom, drag to pan, **Fit**, **Re-layout**. It respects the filter bar, with options for mentions, unlinked notes and only what exists at the cursor. |
| Map export | `mapexport.ts`, `ExportDialog.tsx` | **Export map** builds an SVG from the vault's data rather than the screen. It has the map image and art backgrounds, map art (land, terrain, rivers, roads, stamps, labels), region and route shapes, a war's control areas at the cursor, places and names, a title cartouche with the date, a scale bar and a legend. Choose **Players** (built from the player vault for the current lens) or **GM**, the current view or the whole map, and the width. PNG is the SVG drawn on a canvas. Images are inlined, so the SVG file stands alone. |
| Obsidian property types | `packages/core/src/obsidian.ts`, `SchemaEditor.tsx` | **Types → Obsidian property types** lists and adds entries to `.obsidian/types.json`: number fields as `number`, booleans as `checkbox`, multi-links as `multitext`, and other fields as `text`. That includes calendar dates, which Obsidian's date widget can't read and would otherwise infer as numbers ("1012"). Coordinates are left out, since a multitext widget would turn them into strings. Dated keys in use (`population@1030`) get their field's type. Only keys Obsidian doesn't type yet are added; differences and clashes between schemas are listed, not changed. A file that isn't valid JSON is never overwritten. `obsidian-types: false` in the config turns it off. |

## Format notes

- `revealed-in: "[[Session 4]]"` on a secret note. Sessions are ordered as `time.sessions` orders them (by `played-on`, then name).
- `> [!secret] Revealed in [[Session 5]]`: a callout that becomes visible from that session. A `> [!secret]` callout whose title links no session stays GM-only.
- `secret-properties: [gm-notes]` in `config.yaml`: keys that are GM-only on every note.
- `"gm": true` on an art layer.
- `obsidian-types: false` in `config.yaml` turns off the types.json sync.

## Sample world

`node scripts/make-sample-vault.mjs --force` now also adds:
- `revealed-in: "[[Session 3]]"` on Smugglers' Cove, which was secret until then;
- a second callout on Queen Isra, `> [!secret] Revealed in [[Session 5]]` (her twin), and a GM comment;
- `secret-agenda` (a secret schema field) and `gm-notes` (from `secret-properties`) on Varn.

## Checked

- **Core tests:** 66 pass, 4 of them new in `test/phase6.test.ts`:
  - The fixture marks every secret with "XS" plus a number. The leak scan runs at Session 1 (only the future coup, XS14, may appear; with "hide the future", nothing may), at Session 2 (what Session 2 reveals, plus the coup), and over the whole player vault.
  - Redaction of the config, map art and scenarios, and the placeholder text for hidden links.
  - The player vault is read-only.
  - The types.json plan and sync: adds only, keeps the user's types, never touches a broken file, and respects the config switch.
- **Typecheck and builds:** core and desktop typechecks are clean; the web build is fine. Rust tests: 7 pass (`cargo test`).
- **The real sample world**, checked through the redactor:
  - Session 2: no secret text in any of the 178 files players get.
  - Session 3: the cove appears.
  - Session 5 (everything revealed): the twin callout appears, and only it.
- **In the browser** (web build with the sample world):
  - Preview at Session 2: the GM folder and the cove are gone (129 notes, 16 places), and Queen Isra shows no callout or comment.
  - Preview at Session 5: the cove is back, and the queen's twin shows as a Revealed callout.
  - The player window (a second tab at `?player`) received the Session 5 files and the date. It followed the GM's zoom and center, and switched to the Battle of Greyford in presentation mode with the GM's caption. It came back after the GM window reloaded.
  - Table: cities at 1037 with dated values marked; editing Brannock's population wrote `population: 6500` to the file (then undone).
  - Graph: 40 notes and 91 links at the cursor; selecting Varn highlights "ruled by" and "located in".
  - Export: the players' SVG at Session 2 has 27 places and no Smugglers' Cove; the GM's has 28.
  - Obsidian sync wrote 79 entries (`fc-date: text`, `population: number`); the test file was removed afterwards.
  - Reveal: **Hide again** and **Reveal in Session 4** on the cove wrote and removed `revealed-in` (then undone), and Session 3 lists the cove under "Revealed this session".
  - No console errors on the final load.

## Not done / left for later

- **Not run natively:**
  - The Tauri player window: the capability has `core:webview:allow-create-webview-window`, but the second window has not been opened in the desktop build.
  - In Tauri, the map export reads images with `fetch` from the asset protocol. If that protocol doesn't allow it, the export is drawn without the image and says so.
- **Map export is vector, not a screenshot:**
  - Art stamps are simple symbols, not the editor's own drawings.
  - Marker icons are coloured dots.
  - Notes that only appear on other maps of the space are not in the export.
- **Interpolated values:** the table shows them rounded and doesn't let you edit them; dated values are edited in the note panel.
- **Graph size:** the graph keeps the 700 best-connected notes when there are more.
- **Revealed blocks:** a revealed `> [!secret]` callout shows as "Revealed" in every later session; there is no per-block "hide again" except editing the title.
- **Stretch items:** the stretch items from the roadmap (a read-only player website, fog of war) are not started.
