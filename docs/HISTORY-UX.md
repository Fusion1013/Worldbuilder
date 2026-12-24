---
title: Worldbuilder — history editing review
status: built, except §7
version: 0.1
date: 2026-12-21
tags: [ux, review, time, timeline, history]
---

# Worldbuilder — history editing review

> A review of everything in the app that has a date: the Timeline view, the time bar, history notes (events, battles, wars, reigns, sessions), dates in the properties form, dated property values (`key@date`), the present date, bookmarks and eras. It builds on [UX-REVIEW.md §6](UX-REVIEW.md#6-time) and doesn't repeat it. Where an item here overlaps one there, it links to it.
>
> Each item gives the **problem**, what **changes**, what that **improves**, and **how to build it**. Items are tagged:
> - **P1**: hurts every session with the timeline, or makes a view hard to read.
> - **P2**: friction a regular user meets often, or a missing capability they'll ask for.
> - **P3**: polish and extensions.
>
> Size: **S** (under a day), **M** (a few days), **L** (a week or more).
>
> [§8](#8-summary-and-suggested-order) lists every item in a suggested order of work.

**How this was reviewed.** The web build (`worldbuilder-web`, the Erathis sample world) at 1024 × 768 and 1600 × 900: the Timeline view at full zoom and zoomed to the 1030s, scrolling the lanes, drag-to-create on the battle lane, the Time filter, the note panel for Battle of Greyford and Varn, and Varn's `ruler` history popover. Then a read of `Timeline.tsx`, `TimeBar.tsx`, `timeui.ts`, `NotePanel.tsx`, `PropertiesForm.tsx`, `PropertyInputs.tsx`, `App.tsx` (note creation, new session), `packages/core/src/time.ts`, `vault.ts` (`bookmarks`, `historyChecks`), `world.ts` and [DESIGN.md §9](DESIGN.md#9-time-and-history). No dates in the sample vault were changed.

**What already works well.** Dragging a bar keeps the date's precision: a year-precision date moves by whole years, and a month date by months (`shift()` in `Timeline.tsx`). Every edit is one undoable step with a readable label. Partial and approximate dates are drawn honestly (soft and hatched ends). The date input shows the parsed date in words and has a calendar-aware picker. The history checks in `vault.historyChecks()` cover most of DESIGN.md §9.10. The fixes below build on these pieces; none of them needs a new data format.

---

## 1. Reading the timeline

### 1.1 The date axis scrolls out of view (P1, S)

**Problem.** The axis (years, months), the era band and the cursor label are drawn inside the same SVG as the lanes, in `.tl-scroll`. Scroll down to the event, town or session lanes and the axis is gone, so there's no way to tell what year a bar is in without scrolling back up.

**Change.** Pin the axis, the era/reign band and the cursor's date label to the top of the timeline while the lanes scroll under them.

**Improves.** Every bar can be read against a date at any scroll position. This is the single biggest readability fix.

**How.** Split the SVG in `Timeline.tsx` into two: a fixed-height header SVG (`AXIS + BAND`, the tick labels, era names, reign labels, the cursor handle and label) above `.tl-scroll`, and the lanes SVG inside it. Both use the same `x()` and `width`, so nothing else changes. Pointer-down on the header SVG starts the `"cursor"` drag (today that's the `y < AXIS` test in the lanes SVG's `onPointerDown`). The tick lines and era tints that run down through the lanes stay in the lanes SVG. Alternatively, `position: sticky; top: 0` on a separate header `<div>` holding its own SVG works the same.

*Status: built* (2026-12-21) in [Timeline.tsx](../apps/desktop/src/Timeline.tsx): the axis, eras, reign labels and the cursor's date are a separate header SVG above `.tl-scroll`; dragging the header moves the cursor, and the wheel over it zooms.

### 1.2 Labels of bars that are off-screen pile up at the left edge (P1, S)

**Problem.** A bar's label is drawn at `Math.max(x0, 0) + 5` (`Timeline.tsx:318`), so it sticks to the left edge while the bar scrolls off, which is meant for long bars that are still visible. But the label is drawn even when the whole bar is off-screen to the left. Zoomed to 1032–1046 AE, *King Odran* and *Aldric the Founder* print over each other at the left edge though both lived long before, *Emberwood* shows with no bar, *Reign of Odran* and *Reign of Isra* overlap in the band, and the event lane starts with five unreadable overlapping titles.

**Change.** Draw nothing for items that end before the view starts or begin after it ends. Keep the sticky label only for bars that are actually visible.

**Improves.** Zoomed-in views become readable; the timeline stops showing things that aren't in the visible span.

**How.** In `bar()`, return `null` when `x1 < 0 || x0 > width` (cull). Do the same for reigns and eras (their labels at `Math.max(a, 0) + 4`). In the row packing (`layout`, around line 134), skip culled items too, so they don't reserve rows: rows are already rebuilt on every view change because `layout` depends on `view`. For a visible bar whose label would overflow its right end, clip the label with a `<clipPath>` to the bar, or move it outside the bar (see [UX-REVIEW §6.3](UX-REVIEW.md#63-timeline-labels-are-cut-off-p3)).

*Status: built* (2026-12-21). Items outside the view aren't drawn; a bar that starts before the view keeps its label at the left edge, cut at the bar's end, and era and reign labels are cut at their band's end. Row packing still uses all items, so rows don't jump while panning; the cost is that a lane can show empty rows for notes that are out of view.

### 1.3 Busy lanes turn into a staircase (P1, M)

**Problem.** Row packing reserves room for each instant event's full label (`it.label.length * charW`). At world zoom the 66 local events in Erathis are a few pixels apart but each label is about 150 px wide, so every event gets its own row: the *event* lane is 66 rows tall, a diagonal staircase that fills several screens. The same happens to sessions (one row each). The useful content (wars, characters, cities) is pushed far down.

**Change.** Give each lane a **density**: *Expanded* (today's behaviour), *Compact* (one row of markers, labels only where they fit, the rest on hover), and *Collapsed* (the lane header and a thin density strip, like the time bar's histogram). Default to Compact for lanes with more than about 15 items. Lane headers get a collapse arrow and show the schema's display name and colour (*Battles*, not *battle*), as UX-REVIEW §6.3 asks.

**Improves.** The whole of history fits on a screen or two. Lanes the user isn't working on get out of the way, and they stay that way between sessions.

**How.**
- Store the density per lane key in `localStorage` (`wb.timeline.lanes:<vault root>`), next to the existing `wb.timeline.group`.
- In `layout`, for a Compact lane, pack using only the marker's width (`14` px for instants, the bar's width for spans), not the label. After packing, decide per item whether its label fits before the next item on the same row; draw it only then. Unlabelled markers keep their `<title>` and get the hover card from [§1.7](#17-tooltips-are-the-browsers-and-slow-p3-s).
- A Collapsed lane renders one `BAND`-high row: a canvas or `<rect>` histogram of its items' `from` days, binned like `MiniTimeline` does. Clicking it expands the lane.
- Show a `+n` count at the end of a Compact row when more than a few items had no room for labels.

*Status: built* (2026-12-21). Each lane header has a collapse arrow and an *Expanded / Compact* switch, remembered per vault and lane mode (`wb.timeline.lanes:<root>`); lanes with more than 15 notes start compact. Collapsed lanes are a density strip that opens on click. The *+n* count is left out: hidden labels are in each marker's tooltip.

### 1.4 Month- and year-dated events look like spans, day-dated ones like diamonds (P2, S)

**Problem.** An item is drawn as an instant (a diamond) only if `from === to` or it's a history note with a **day**-precision start (`Timeline.tsx:85`). An event dated `0717-06` (a month) is drawn as a thin bar a month wide: at world zoom it's a 1–3 px sliver with a label, while the battle next to it is a diamond. Users read the two as different kinds of thing, though both are single events whose date is less precise.

**Change.** Draw every history note without an `fc-end` as a diamond. When its date is coarser than a day, add a faint bracket (or a soft halo) under the diamond spanning the month or year it could fall in, the same visual language the bars use for fuzzy ends.

**Improves.** One shape means *an event*, and the precision is shown as uncertainty, not as duration.

**How.** Change `instant` to `!!t.start && t.history && !t.end` (keep `from === to` for non-history notes). In the instant branch of `bar()`, when `it.start.precision !== "day"`, draw a `<rect>` from `x(it.start.from)` to `x(it.start.to + 1)` at low opacity behind the diamond, and place the diamond at the start of that range (Calendarium's reading, per DESIGN.md §9.3) or at its middle; pick one and say it in the tooltip (*sometime in Midsummer 717*).

*Status: built* (2026-12-21). Every history note without an end is a diamond at the start of its date; a month or year date adds a faint halo over the month or year, and the tooltip says *sometime in …*.

### 1.5 A war and its battles are in different lanes (P2, M)

**Problem.** DESIGN.md §9.8 says nested history notes (war → battles) are drawn as nested bars. Today, in Type lanes, *The Salt War* is one bar in the *war* lane, with its parts as a 3 px strip inside it (`childStrips`), and the battles are in the *battle* lane far above. The *Part of* lane mode groups battles under the war's name, but then the war's own bar is in another lane. Neither view shows *the war, and inside it, its battles in order*.

**Change.** A parent history note (anything others are `part-of`) gets a ▸ toggle on its bar. Expanded, its parts are drawn in rows directly under it, indented, in the same lane as the parent, and removed from their own type's lane (with a note there: *4 battles shown under The Salt War*). Collapsed, today's thin strip stays.

**Improves.** Wars, campaigns and reigns read as stories; the battle lane stops duplicating them.

**How.** `childrenOf` already maps parent → children. In `layout`, after grouping, for each expanded parent move its children out of their group into a sub-row list attached to the parent's row (recursively, with a depth cap, since `part-of` can cycle; `vault.ts` already guards cycles in `partsOf`). Keep the set of expanded parents in state, persisted per vault. Draw a 1 px bracket on the left joining the parent to its children.

*Status: built* (2026-12-24). [Timeline.tsx](../apps/desktop/src/Timeline.tsx) nests an opened parent's parts under it, recursively, with a bracket; which parents are open is remembered per vault. The lane the parts came from says how many are shown elsewhere.

### 1.6 The timeline forgets where it was, and doesn't follow the cursor (P2, S)

**Problem.**
- The zoom and scroll position live in component state and `fitted` (`Timeline.tsx:54`), so switching to the Map view and back resets the timeline to *Fit all*.
- Moving the cursor from the time bar (typing *1037-09-14*, stepping, playing, picking a bookmark) moves the yellow line, but the view doesn't scroll: the cursor walks off the right edge during playback.
- Selecting a note in the Explorer, on the map or via **Go to…** doesn't bring it into view on the timeline. The note panel has **Show on map** but no **Show on timeline**.

**Change.** Remember the view per vault; keep the cursor in view (scroll by a page when it leaves the visible span, smoothly during playback); scroll to and pulse the selected note when it's selected from outside the timeline; add **Show on timeline** next to **Show on map**.

**Improves.** The map, timeline and time bar feel like one tool instead of three.

**How.**
- Store `view` in `localStorage` (`wb.timeline.view:<root>`) on change (debounced), and read it in the `useState` initialiser; fall back to fitting.
- A `useEffect` on `cursor`: if `x(cursor) < 0 || x(cursor) > width`, set `start` so the cursor sits at 10 % (going forward) or 90 % (going back) of the width.
- A `focus?: { path: string; nonce: number }` prop, like the map already gets in `App.tsx` (`setFocus`): when it changes, centre the view on the note's span (zooming out if it's wider than the view), scroll `.tl-scroll` vertically to its row, and flash the bar. `NotePanel` gets an `onShowOnTimeline` callback that switches to Timeline (or Both) and sets the focus.

*Status: built* (2026-12-21). The view is remembered per vault (`wb.timeline.view:<root>`), the timeline pages to the cursor when it leaves the view, a note selected outside the timeline is scrolled into view and flashed (opening its lane if collapsed), and the note panel's Timeline section has **Show on timeline** (it keeps Both if that's the current view).

### 1.7 Tooltips are the browser's, and slow (P3, S)

**Problem.** Bars, diamonds, ticks and era bands explain themselves only through SVG `<title>`, which shows after a delay, can't be styled, and gives one line: *Battle of Greyford · 14 Harvest 1037 AE · drag to move, drag an end to resize*.

**Change.** A hover card, as DESIGN.md §9.5 describes for map markers: title, type chip, the date in words (and in other calendars), duration for spans, place, participants, `part-of`, and the first line of the note, plus any history check warnings ([§2.8](#28-history-checks-arent-shown-on-the-timeline-p2-s)).

**How.** Track `hover: { path, x, y } | null` on `pointerenter`/`pointerleave` of `.tl-item`, render an absolutely positioned `<div>` over the scroll area. Reuse `spanLabel` and the map's marker card if one exists; otherwise make one `HistoryCard` component used by both.

*Status: built* (2026-12-24). [HistoryCard.tsx](../apps/desktop/src/history/HistoryCard.tsx) replaces the browser tooltips on bars, diamonds and reigns, with the date in other calendars and any contradictions. Ticks inside a bar keep the browser's tooltip, and the map keeps its own marker card.

### 1.8 Small inconsistencies (P3, S)

- The time bar's mini-timeline labels years as `0550`, `0600` (`TimeBar.tsx:181`, `String(y).padStart(4, "0")`), while the timeline axis says `600 AE`. Use `cals.format(..., "year")` in both, or a short form without the epoch for the mini-timeline only.
- The era names in the band overlap (*First Empire* over *Kingdom of Aldor* at world zoom). Hide an era label when the next one starts less than its text width later, and show it on hover.
- *War* in dark red on near-black is hard to read as a lane header. Lane headers should use the type colour as a dot or underline, with the text in the normal foreground colour.
- The toolbar hint *110 dated notes · drag on a lane to add* doesn't say how (see [§2.1](#21-the-editing-gestures-are-hidden-p1-s)).

*Status: built* (2026-12-21), except the toolbar hint (that's part of 2.1). The mini-timeline labels years like the axis (`600 AE`); era labels are cut at their band's end instead of overlapping; lane headers use the schema's name (*Battle*) in the normal text colour, with the type colour as a dot.

---

## 2. Editing on the timeline

### 2.1 The editing gestures are hidden (P1, S)

**Problem.** The timeline supports moving, resizing and creating, but finding out how is hard:
- **Create** works only in *Type* lanes, and only by dragging in the thin strip below a lane's last row (`tl-add-lane`) or by Shift-dragging inside it (`Timeline.tsx:366–367`). Anywhere else, dragging pans. Nothing on screen marks the strip, and Shift-drag isn't mentioned.
- **Zoom** with the wheel only works with Ctrl or Alt held when the lanes can scroll vertically (`onWheel`): plain wheel scrolls lanes. The map zooms on plain wheel, so users try that first. In the review, Ctrl+wheel was also caught by the browser's page zoom in the web build.
- **Resize**: the end handles are 6 px wide and invisible until hovered; instants (diamonds) have no handles at all.

**Change.**
- A **+** button on every lane header (in any lane mode, see [§2.2](#22-you-can-only-create-in-type-lanes-p2-s)) that starts a create at the cursor date; the existing drag still works for a span.
- Show the add-strip with a dashed outline and the text *Drag to add a battle* when the lane is hovered.
- Make the zoom gesture match the map: wheel zooms around the pointer, Shift+wheel pans in time, and the lanes scroll with the scrollbar, the vertical drag of the empty area, or the wheel over the lane headers. Pinch on a trackpad (`ctrlKey` wheel events) zooms too.
- Show the end handles on the selected bar all the time, as small grips.
- Replace the toolbar's hint with the gestures that apply to what's under the pointer, as UX-REVIEW §2.1 proposes for the map.

**Improves.** Users find out they can edit history on the timeline, and the gestures match the map's.

**How.** All in `Timeline.tsx`: a header button per group; CSS for `.tl-add-lane:hover`; reorder the branches in `onWheel`; draw the handles with a visible style when `sel`. Add the shortcuts to the shortcut sheet and command palette from [UX-REVIEW §1.5](UX-REVIEW.md#15-no-command-palette-p2).

*Status: built* (2026-12-24). **+** on every lane header, a dashed strip under each lane, wheel zoom, grips on the selected bar, and a hint that follows the pointer. The + uses the date in the middle of the view, not the cursor, so what is added is always in sight. On a very short bar the grips stand beside it, so the bar itself can still be dragged.

### 2.2 You can only create in Type lanes (P2, S)

**Problem.** In *Region*, *Faction*, *Part of*, *Character* or *Property* lanes the toolbar says *group by type to add by dragging*. Those are exactly the views where a GM plans history (*what happened in the Marches in the 900s?*), and the lane already says what the new note is about.

**Change.** Allow create in every lane mode. The new note gets the lane's value as a property and asks only for the type:
- Region lane → `region: "[[The Marches]]"`.
- Faction lane → `participants: ["[[House Aldor]]"]`.
- Part of lane → `part-of: "[[The Salt War]]"`, and the type suggested from the schema's `part-of` targets (`battle` for a war).
- Character lane → `participants: ["[[Queen Isra]]"]`.
- Property lane → that property set to the lane's value.

**Improves.** The grouping the user picked becomes a fast way to add history in context.

**How.** `onCreate(type, fcDate, fcEnd)` becomes `onCreate({ type?, props, fcDate, fcEnd })`. In `commit()` for `"create"`, build `props` from `mode` and `d.group` (the group key is already the link target's name; wrap it as `[[...]]`). In `App.tsx`, pass `props` into `setNewNote({ ... props })` and let the New note dialog's type field start empty with history types suggested first ([UX-REVIEW §5.1](UX-REVIEW.md#51-type-and-folder-are-free-text-p2)).

*Status: built* (2026-12-24). Every lane mode but *Languages* and *Sessions* can create; the lane gives the property and history types are offered as buttons.

### 2.3 The New note dialog drops what a history note needs (P1, M)

**Problem.** After a drag on the battle lane, the dialog says *New note from 1037-12 to 1041-05* and asks for name, type and folder (fixed to *History*). The dates can't be adjusted there, and there's no place, `part-of` or participants. The new battle is created with no `at` or `coords`, so it isn't on any map until the user finds the right properties, and with no `part-of` it isn't nested or checked against its war.

**Change.** When the type is a history type (`isA(type, "event")` or `session`), the dialog shows a short **History** section:
- **When**: the two dates as `DateInput`s (with the picker), prefilled from the drag, with a *c.* (approximate) toggle and a *single date* toggle that clears the end.
- **Where**: a link field for `at` with place completion, plus *Pick on map* (the `onPickWhere` flow the properties form already has).
- **Part of**: link field, suggested from history notes whose span contains the date (*The Salt War* for a battle in 1037).
- **Participants**: link chips.
- The folder suggestion follows the type ([UX-REVIEW §5.2](UX-REVIEW.md#52-no-way-to-set-key-properties-at-creation-p3)).

**Improves.** One step creates a history note that is dated, placed, nested and linked, so it shows on the map, the timeline and in the checks immediately.

**How.** `NewNoteDialog.tsx` gets an optional `history` section rendered from the type's schema: reuse `DateInput`, `LinkInput` and `LinkChips` from `PropertyInputs.tsx`. The *Part of* suggestion is `vault.time.noteTime(n)` for notes whose type is in the schema's `part-of` targets, filtered by `from <= day <= to`. Everything goes into `req.props`, which `create()` in `App.tsx` already writes.

*Status: built* (2026-12-24). The **History** section of [NewNoteDialog.tsx](../apps/desktop/src/NewNoteDialog.tsx): when, where (with *Pick on map*), part of (suggested by date) and participants.

### 2.4 Drags can't change an event's shape, and the preview is vague (P2, S)

**Problem.**
- An instant (a diamond) has no handles, so it can't be turned into a span by dragging; that needs typing an `fc-end`. A span can't be turned back into an instant on the timeline either.
- While dragging, the label shows only the offset (*+3 yr*, `fmtDuration`). The user has to drop and read the note panel to see the date they landed on. The bar moves pixel by pixel during the drag, but the write snaps to the date's precision, so a year-precision event can land somewhere other than where it was dropped.

**Change.**
- Alt-drag a diamond (or drag the small grip shown on the selected diamond's right) to pull out an end date. A context-menu entry *Make it a single date* removes `fc-end`.
- The drag label shows the resulting date or span in words, *14 Harvest 1037 → 2 Frostmere 1038 (+3 mo)*, and the bar snaps during the drag to what will be written.

**Improves.** The preview matches the result; spans and instants can be edited where they're seen.

**How.** In `bar()`'s instant branch, add an end handle (`down(e, "end", ...)`) when `sel`. `commit()` already handles `"end"` without an existing `t.end` (it writes `cals.fc(tAt(d.x), ...)`). For the preview, compute the would-be value with `shift()` in render (it's pure) and draw the bar from the parsed result instead of `dragDx`.

*Status: built* (2026-12-24). Alt-drag or the grip of a selected diamond pulls out an end; the drag shows the resulting date and snaps to what will be written.

### 2.5 No context menu, keyboard or multi-select on the timeline (P2, M)

**Problem.** A click selects, a drag moves or resizes, and that's all. Deleting an event, duplicating one (*another market charter, 40 years later*), setting its date to the cursor, or opening it in the Text view all need the note panel. Items can't be focused or moved with the keyboard, and several events can't be moved at once.

**Change.**
- Right-click an item: *Open*, *Open in Text view*, *Show on map*, *Move cursor here*, *Set date to cursor*, *Make it a single date / Add an end*, *Approximate (c.)*, *Duplicate…* (opens the dialog with the same props and the cursor's date), *Delete*.
- Keyboard, when the timeline has focus: Tab / arrow keys move between items (by time within a row, up and down between rows), ← → nudge the selected item by one unit of its precision, Shift+← → move its end, Enter opens it, Delete trashes it.
- Shift-click and a drag-select rectangle (Ctrl+drag on the empty area) select several items; dragging one moves all, as one undo step.

**Improves.** Everyday changes take one gesture where the item is, and the timeline becomes usable without a mouse.

**How.** Selection becomes `selected: Set<path>` local to the timeline (the app-level `selected` stays the primary one). In `commit()` for `"move"`, loop over the selected paths and collect all mutations into one `run()` call. The context menu can be the same component as the Explorer's context menu ([UX-REVIEW §3.1](UX-REVIEW.md#31-no-context-menu-rename-or-move-p1)). Give `.tl-item` `tabIndex`, `role="button"` and an `aria-label` with `spanLabel`.

*Status: built* (2026-12-24). Context menu, keyboard and multi-select. Selecting several (Shift+click, Ctrl+drag) doesn't open notes; dragging one of them moves all in one undo step.

### 2.6 Moving a war leaves its battles behind (P2, M)

**Problem.** Dragging *The Salt War* three years later rewrites its `fc-date` and `fc-end`, but its battles stay where they were, now outside the war. The history check then reports four *outside The Salt War* warnings. Fixing it means dragging each battle the same distance by hand. The same goes for a character whose life is moved: the events they took part in don't follow, nor do the note's own dated values (`ruler@1038-04-02`).

There's also no bulk tool for the common worldbuilding fix *everything in this region happened 50 years earlier than I wrote*.

**Change.**
- When a parent with parts is moved, offer, in the drop toast, *Also move its 4 parts* (one undoable step, the same offset, each part keeping its own precision). Holding Alt while dragging moves the parent alone without asking.
- A **Shift dates…** command (context menu on a selection, and in the command palette) for the selected notes, or for everything matching the current filter: an offset (*−50 years*, *+3 months*), and checkboxes for *start and end*, *dated property values (`key@date`)*, *parts*. It shows a preview count (*12 notes, 31 keys*) before applying.

**Improves.** Large changes to history are one action, and they keep the world consistent instead of creating warnings.

**How.** A core helper `shiftDates(vault, paths, offset, { parts, dated })` in `packages/core/src/edit` that returns `Mutation[]`: for each note, `setProperty` for `fc-date`/`fc-start`/`fc-end` using the same precision-preserving logic as `shift()` in `Timeline.tsx` (move `shift()` into core so both use it), and for each `key@date` a `deleteProperty` + `setProperty` with the shifted date key (as `HistoryPopover`'s `rename` does). Parts come from `vault.partsOf()`. Unit tests next to `phase9*.test.ts`.

*Status: built* (2026-12-24). `shiftDates` in [history.ts](../packages/core/src/history.ts) is behind the *Also move its parts* button of the drop toast, and behind **Shift dates…** (context menu, Chronicle, command palette) in [forms.tsx](../apps/desktop/src/history/forms.tsx). Alt-dragging a war moves it alone without asking.

### 2.7 Undated history notes can't be put on the timeline (P2, S)

**Problem.** A history note with no date (a battle stub written in the Text view, a note imported from another vault) isn't on the timeline at all. The toolbar counts only repeating dates (*n repeating not shown*). To date it, the user has to know it's missing, open it, and type an `fc-date`.

**Change.** An **Undated** tray at the bottom of the timeline (collapsed by default, with a count: *Undated history · 7*) listing history notes with no `fc-date`/`fc-start`, filtered by the current filter. Drag one onto a lane to date it at the drop point, at the zoom's precision (`zoomPrecision`). This is the timeline's version of the map's *Unplaced* list ([UX-REVIEW §3.3](UX-REVIEW.md#33-no-unplaced-list-p2)).

**Improves.** Nothing falls off the timeline silently; dating a note is a drag.

**How.** `items` already skips `!t.dated`; collect those with `t.history` into a second list. The tray is HTML below the scroll area; on drop, compute `tAt(px)` and run a `setProperty` for `fc-date`. Use the same drag payload format the Explorer uses for placing notes on the map, so a note can also be dragged from the Explorer onto the timeline.

*Status: built* (2026-12-24). The **Undated history** tray; notes can be dragged from it or from the Explorer onto a date.

### 2.8 History checks aren't shown on the timeline (P2, S)

**Problem.** `vault.historyChecks()` finds participants who were dead, battles outside their war, events at places that didn't exist, and overlapping sessions. Those checks are only reachable from the **Checks** button on the map. On the timeline, where the problems are made and fixed, nothing marks a bar that has one, and a drag that causes a new problem gives no feedback.

**Change.**
- A small ⚠ on bars and diamonds that have a history issue, with the issue text in the hover card and a *Show in Checks* link.
- A **Checks (n)** button in the timeline toolbar, counting history issues only, opening the existing `RegionChecks` panel filtered to history.
- After a move or resize, if the change added issues, say so in the status/toast: *Moved Battle of Greyford · now outside The Salt War · Undo*.

**Improves.** Consistency problems are visible where they're caused, while the user still remembers why.

**How.** Build a `Map<path, HistoryIssue[]>` from `vault.historyChecks()` (it's already memoised in `App.tsx` as `historyCount`; memoise the list itself and pass it down). In `bar()`, draw the ⚠ glyph when the map has the path. In `commit()`, compare the issue ids for the moved notes before and after `run()` (`issueId` from `RegionChecks.tsx`).

*Status: built* (2026-12-24). ⚠ on bars and in the hover card, **Checks (n)** in the toolbar (opens *Problems › Dates* in the Workbench), and new contradictions are named in the toast after a move, with *Show in Checks*.

---

## 3. Dates in the note panel

### 3.1 Approximate dates and precision are hidden in raw keys (P2, S)

**Problem.** A date's precision is set by how it's typed (`1040`, `1040-03`, `1040-03-12`), and *approximate* is a separate key, `date-precision: approximate`, which the user has to know about and type as a new property. The start and end are two unrelated rows (`fc-date` *Began*, and further down `fc-end` *Ended*), and nothing shows how long the span is.

**Change.** Show a note's dates as one **Dates** row at the top of the properties: *Began [1037-09-14 📅] → Ended [ … 📅]*, with a *c.* toggle (writes or removes `date-precision: approximate`), and the span in words underneath: *14 Harvest 1037 AE, one day* or *May 1036 – 20 Harvest 1039 (3 years 4 months)*. The date picker gets three buttons, *Day*, *Month*, *Year*, that write the picked date at that precision (it already has `write(p)`).

**Improves.** Precision and certainty, which are central to history writing, become visible controls instead of syntax.

**How.** In `PropertiesForm.tsx`, pull `fc-date`/`fc-start`, `fc-end` and `date-precision` out of the general list into a `DatesRow` component that reuses `DateInput`. Duration: the difference of `noteTime(n).from` and `.to`, formatted with a helper next to `fmtDuration` that uses calendar years and months. This fits the grouped form in [UX-REVIEW §4.2](UX-REVIEW.md#42-the-form-shows-every-key-in-one-list-p2).

*Status: built* (2026-12-24). The **Dates** row in [PropertiesForm.tsx](../apps/desktop/src/PropertiesForm.tsx), and *Day / Month / Year* in the date picker.

### 3.2 The history popover uses plain text boxes (P2, S)

**Problem.** The ⏱ popover for a dated property (Varn's `ruler`: 0562, 0601, 0790, 1012-01-20) is a table of raw text inputs. The value column shows `[[Aldric the Founder]]` as text, without the link chips and completion the main field has; a number has no formatting; the date column has no picker and no words (only a `title`). There's no quick way to add a value *at the time cursor*, which is what a user scrubbing through history wants.

**Change.**
- Use the same inputs as the main row: `LinkInput` for link fields, `NumberInput` for numbers, `DateInput` (with picker and the date in words underneath) for the date column.
- An **Add at cursor** button that prefills the new row's date with the cursor's date at the zoom's precision.
- Highlight the row in force at the cursor (the `now` class exists) and show *before 0562: unknown* as a first, greyed row, so the resolution rule in DESIGN.md §9.4 is visible.
- When the plain value differs from the value in force at the present, show the existing warning here, with *Use 1012-01-20's value as the plain value*.

**Improves.** Editing a property's history feels like editing the property; scrubbing and recording change go together.

**How.** `HistoryRow` in `PropertiesForm.tsx` takes the field's kind (the `kindOf` helper already exists) and renders the matching input from `PropertyInputs.tsx`. *Add at cursor* uses `vault.calendars.fc(Math.floor(cursor), precision, cal)`.

*Status: built* (2026-12-24). The ⏱ popover uses the main row's inputs, marks the value in force, says what is unknown before the first one, and adds a value *At the cursor*.

### 3.3 The note's Timeline section is read-only (P2, S)

**Problem.** The **Timeline** section of the note panel lists the note's span, its dated changes (*ruler → Queen Isra*) and the history it took part in, each as a link that moves the cursor. Nothing in it can be edited, and there's no way to add a change from there, though that's where the user is looking at the note's history.

**Change.**
- A **Record a change…** button: pick a property (from the schema's fields, temporal ones first), a value, and a date (default: the cursor). Writes `key@date`.
- Each change row gets an edit (opens the property's ⏱ popover at that row) and a delete.
- *Add event here…*: a new history note with `participants` or `at` set to this note and the cursor's date, via the dialog from [§2.3](#23-the-new-note-dialog-drops-what-a-history-note-needs-p1-m).
- **Show on timeline** ([§1.6](#16-the-timeline-forgets-where-it-was-and-doesnt-follow-the-cursor-p2-s)).

**Improves.** The section becomes the place to tell one note's story: *in 1012 Isra was crowned, in 1038 the harbour fell*.

**How.** `NotePanel.tsx` around line 169. The change dialog is a small popover with `PropertyInputs`; it runs one `setProperty` with key `${base}@${date}`.

*Status: built* (2026-12-24). **Record a change…**, edit and remove on each change, and **Add event here…** (*Add a part…* on history, which starts within the note's own dates).

### 3.4 No relative dates (P3, M)

**Problem.** History is often thought of relative to other events: *the burning of Greyford, three weeks after the battle*, *Isra crowned the spring after Odran's death*. Today the user works out the absolute date by hand, and if the battle moves later, the burning doesn't follow.

**Change.** The date picker gets a **Relative to…** tab: pick a note, *start* or *end*, and an offset (*+3 weeks*). It writes the absolute date as usual (so Calendarium and Dataview still read it), and records the anchor in an optional `fc-anchor: "[[Battle of Greyford]] +3w"` key. When an anchor note's date changes, the drop toast offers *Also move 2 notes dated relative to it*. A history check flags anchored dates that no longer match their anchor.

**Improves.** Chains of events can be planned and moved together, without a new date format.

**How.** Parse `fc-anchor` in `TimeEngine.noteTime` (link + `duration()` already exist in `CalendarSet`), expose `anchoredTo(path)` on the vault, and reuse the `shiftDates` helper from [§2.6](#26-moving-a-war-leaves-its-battles-behind-p2-m) for the follow-up move. Add `fc-anchor` to `DATE_KEYS` so it's not a dated property.

*Status: built* (2026-12-24). **Relative to…** is a link under the dates, not a tab of the picker. `fc-anchor` is read in [history.ts](../packages/core/src/history.ts); moving the other note offers to move this one too, a check flags dates that no longer match, and players never see the key.

---

## 4. The world's present, bookmarks and eras

### 4.1 Present and bookmarks can only be set in config.yaml (P1, S)

**Problem.** The world's present (`present: "1040-04-15"`) and the bookmarks (*The Founding*, *Isra's exile*, *Salt War begins*) drive the **Present** button, the Bookmarks menu, the plain-value checks and the green ticks on the mini-timeline. But they can only be changed by editing `_worldbuilder/config.yaml` by hand. A GM moving the campaign forward a month, or marking *the night of the coup* while scrubbing, has to leave the app or know the file.

**Change.**
- In the time bar's overflow menu ([UX-REVIEW §6.1](UX-REVIEW.md#61-the-time-bar-takes-three-rows-p2)): **Set present to this date**, and **Bookmark this date…** (asks for a name).
- The Bookmarks menu gets a **Manage bookmarks** entry: a small list to rename, re-date (with `DateInput`) or delete bookmarks.
- Bookmarks and the present are drawn on the timeline axis as small flags you can click to jump to and drag to re-date.

**Improves.** The two named dates every campaign uses are managed where they're used.

**How.** `CalendarEditor.tsx` already writes `config.yaml` (it has `CONFIG` and parses it with `yaml`'s `parseDocument`, which keeps comments). Move that into a core helper `setConfigKey(vault, path: string[], value)` returning a `Mutation`, and use it for `present` and `bookmarks.<name>`. `vault.bookmarks()` already returns kinds (`present`, `session`, `config`), so the axis can draw them with different flags; only `config` ones are draggable.

*Status: built* (2026-12-24). In the time bar's **⋯** menu and the axis's context menu, with **Manage bookmarks…**; flags on the axis can be clicked and dragged. `setConfigKey` rewrites only the entry that changes in `config.yaml`.

### 4.2 Eras are edited in another place than they're seen (P3, M)

**Problem.** There are two kinds of era: calendar eras (`eras:` in the calendar file, drawn as alternating background tints with a name) and era or reign *notes* (drawn as coloured bands). Calendar eras can only be changed in the **Calendars** dialog, as year numbers. On the timeline they can't be selected, moved or renamed, and their labels overlap at world zoom.

**Change.** Click a calendar era's label on the timeline to select it (a hover card says *Era of the Imperial Reckoning calendar · edit in Calendars*); drag its boundary to change where one era ends and the next begins (writes the calendar file, one undo step); right-click the axis for *New era from here…*. Reign notes keep working as they do, but get the same edge-drag as bars.

**Improves.** The large-scale structure of history can be shaped on the timeline, next to what happens in it.

**How.** Era bands are drawn in the eras block of `Timeline.tsx`; give the boundary a 6 px handle. On commit, build the new `CalendarDef` (`fromYear` of the next era, `toYear` of this one) and write it with `writeCalendarText` the way `CalendarEditor` saves. Eras use whole years, so snap to years regardless of zoom.

*Status: built* (2026-12-24). Click an era's name for its menu (go to its start, rename, edit in Calendars), drag its start, or right-click the axis for **New era from here…**. Reigns can be dragged by their ends.

### 4.3 Repeating events are invisible (P3, M)

**Problem.** Calendarium repeating dates (`fc-date: "*-06-21"` for a midsummer festival) are counted in the toolbar (*n repeating not shown*) and flagged in the properties form as *not on the timeline*, and that's all. Festivals, holy days and annual fairs are a big part of a setting's calendar.

**Change.** A **Recurring** lane, collapsed by default, that draws each repeating note's occurrences inside the visible span when zoomed in to a few years or less (at wider zoom, one label: *Midsummer · every year*). The time bar's date tooltip already lists weekday and moons; add *Midsummer Festival* when the cursor is on an occurrence.

**Improves.** The calendar's rhythm shows in the app, and festivals can be found and edited like other notes.

**How.** `TimeEngine.noteTime` sets `recurring` but discards the pattern. Keep the parsed recurring date from `Calendar.parse` (`"recurring" in r`) on `NoteTime`, and add `occurrences(n, from, to)` to the engine, expanding `*` and `[a-b]` ranges year by year within the span (with a cap on the count). The Recurring lane draws them as diamonds, not draggable (a repeating date has no single position to move).

*Status: built* (before 2026-12-24). A collapsed **Recurring** lane at the top of the timeline.

---

## 5. Sessions

### 5.1 A session's in-world end has to be typed (P3, S)

**Problem.** **New session** creates *Session n* with `session`, `played-on` and `fc-date` set to the previous session's end (`newSession` in `App.tsx`), which is a good start. But the session's in-world end, which is what *Played through*, the party's position and the *Last session* bookmark use, has to be typed as `fc-end` after play. Sessions also take one row each in their lane ([§1.3](#13-busy-lanes-turn-into-a-staircase-p1-m)).

**Change.**
- On a session note, an **End session here** button in the note panel's Timeline section that writes the cursor's date as `fc-end` (the GM scrubs to where the party stopped and clicks it).
- New session opens the new note in the Text view, where session notes are written, not just selects it.
- The session lane packs sessions on one row in order, since they shouldn't overlap (the check flags it when they do).

**How.** `NotePanel.tsx`: a button when `isSession`; `setProperty fc-end`. `newSession()` in `App.tsx`: after `create`, switch the view mode to `text` for that path (the Text view's tab logic already opens a note).

*Status: built* (2026-12-24). **End session here** in the note's Timeline section; **New session** opens the note in Text; sessions share one row.

### 5.2 The session strip isn't built (P3, M)

**Problem.** DESIGN.md §9.11 describes a **session strip**, a real-world view of sessions by `played-on` with their in-world dates (*we played 12 sessions over 4 months; the party lived 3 weeks*). It doesn't exist; `played-on` is stored and used only for sort order.

**Change.** A *Sessions* lane mode in the timeline toolbar, or a small panel, with two axes: real-world dates on top (Gregorian, from `played-on`), in-world dates below, and a line joining each session's two positions. Flashbacks are drawn as lines going back. Clicking a session opens it; *Preview as players saw it then* is in its context menu.

**How.** The real-world axis uses the built-in `GREGORIAN` calendar from `calendar.ts`. The data is `vault.time.sessions()`. Draw it as its own small SVG component, `SessionStrip.tsx`, shown in place of the lanes when the mode is picked.

*Status: built* (2026-12-24). *Sessions: played and in-world* in the lane menu, drawn by [SessionStrip.tsx](../apps/desktop/src/history/SessionStrip.tsx). The in-world axis is scaled without flashbacks, which stand at its edge with their date when they lie outside it.

---

## 6. A chronicle: history as a list (P2, L)

**Problem.** The timeline is the only overview of history, and it's visual: good for shape and overlap, poor for reading what happened in order, checking a decade in detail, editing many dates in a row, or working with the keyboard or a screen reader. Dated property changes appear only as 2 px white ticks on their note's bar, with the change text in a tooltip. There's no way to read *everything that happened in 1036–1039* as a list, or to export it for players.

**Change.** A **Chronicle** mode for the Timeline view (a toggle next to *Lanes*): one chronological list of every dated thing that matches the filter:
- note starts and ends (*Founded Varn*, *Died King Odran*, using the schema's `dates` labels),
- history notes with their span, place and participants,
- dated property changes (*Varn: ruler → Queen Isra*),
- sessions, bookmarks and the present as dividers.

Rows are grouped by era, century or year (pick one), the row at the cursor is highlighted, and the list scrolls with the cursor. Each row's date is an inline `DateInput` and its value is editable in place; selecting rows and pressing Delete or using *Shift dates…* works as on the timeline. **Copy as Markdown** puts the visible list on the clipboard as a dated outline, and players' chronicles can be exported through the existing player filter so secrets stay out.

**Improves.** A second way to read and edit history that suits writing, review and accessibility, and a cheap source for handouts.

**How.** A `Chronicle.tsx` component next to `Timeline.tsx`, with the same props. Build the rows from `vault.time.noteTime(n)` (start, end) and `vault.time.changesOf(n)`, sorted by day; virtualise the list (Erathis already gives a few hundred rows; real vaults will have thousands). Editing uses the same mutations as `HistoryPopover` and the properties form. Export uses the player vault (`gm.tsx`) when *For players* is ticked.

*Status: built* (2026-12-24). **Lanes | Chronicle** in the Timeline's toolbar, in [Chronicle.tsx](../apps/desktop/src/history/Chronicle.tsx): grouping, editing in place, multi-select with Delete and *Shift dates…*, **Copy as Markdown**, and *For players*, which is read-only.

---

## 7. Gaps against DESIGN.md §9

These are planned in the design and not yet in the app. They're listed for completeness, not as UX friction:

| Design | What's missing | Note |
|---|---|---|
| §9.8 | Calendar labels at fine zoom: intercalary days, moon phases on the axis | The time bar's tooltip shows moons; the axis doesn't. |
| §9.8 | Character lifelines with the character's location over time | Lifelines show events only. `placeAt()` could add a coloured strip per place. |
| §9.9 | Step by era | The step menu has day to century and *next event*; no *era*. Add it using `cals.default.def.eras`. |
| §9.11 | Party route from sessions' `places` | Partly in `MapView.tsx` (sessions up to the cursor); not linked from the timeline. |
| §9.10 | An army's track arrives after the battle began | Depends on scenario timing; not in `historyChecks()`. |

---

## 8. Summary and suggested order

| § | Change | Area | Priority | Size |
|---|---|---|---|---|
| [1.1](#11-the-date-axis-scrolls-out-of-view-p1-s) | Pin the axis and era band | Timeline | P1 | S |
| [1.2](#12-labels-of-bars-that-are-off-screen-pile-up-at-the-left-edge-p1-s) | Cull off-screen items and their labels | Timeline | P1 | S |
| [1.3](#13-busy-lanes-turn-into-a-staircase-p1-m) | Lane density (expanded, compact, collapsed) | Timeline | P1 | M |
| [2.1](#21-the-editing-gestures-are-hidden-p1-s) | Visible create, map-like zoom, visible handles | Timeline editing | P1 | S |
| [2.3](#23-the-new-note-dialog-drops-what-a-history-note-needs-p1-m) | History section in the New note dialog | Creation | P1 | M |
| [4.1](#41-present-and-bookmarks-can-only-be-set-in-configyaml-p1-s) | Set present and bookmarks in the app | World time | P1 | S |
| [1.4](#14-month--and-year-dated-events-look-like-spans-day-dated-ones-like-diamonds-p2-s) | One marker for events, precision as a halo | Timeline | P2 | S |
| [1.5](#15-a-war-and-its-battles-are-in-different-lanes-p2-m) | Expandable parents (war → battles) | Timeline | P2 | M |
| [1.6](#16-the-timeline-forgets-where-it-was-and-doesnt-follow-the-cursor-p2-s) | Remember view, follow cursor, Show on timeline | Timeline | P2 | S |
| [2.2](#22-you-can-only-create-in-type-lanes-p2-s) | Create in every lane mode | Timeline editing | P2 | S |
| [2.4](#24-drags-cant-change-an-events-shape-and-the-preview-is-vague-p2-s) | Instant ↔ span, snapped drag preview | Timeline editing | P2 | S |
| [2.5](#25-no-context-menu-keyboard-or-multi-select-on-the-timeline-p2-m) | Context menu, keyboard, multi-select | Timeline editing | P2 | M |
| [2.6](#26-moving-a-war-leaves-its-battles-behind-p2-m) | Move with parts; Shift dates… | Timeline editing | P2 | M |
| [2.7](#27-undated-history-notes-cant-be-put-on-the-timeline-p2-s) | Undated tray, drag to date | Timeline editing | P2 | S |
| [2.8](#28-history-checks-arent-shown-on-the-timeline-p2-s) | Checks on bars and after drags | Timeline editing | P2 | S |
| [3.1](#31-approximate-dates-and-precision-are-hidden-in-raw-keys-p2-s) | Dates row with *c.* toggle and duration | Note panel | P2 | S |
| [3.2](#32-the-history-popover-uses-plain-text-boxes-p2-s) | Typed inputs and *Add at cursor* in ⏱ popover | Note panel | P2 | S |
| [3.3](#33-the-notes-timeline-section-is-read-only-p2-s) | Record a change, add event here | Note panel | P2 | S |
| [6](#6-a-chronicle-history-as-a-list-p2-l) | Chronicle list mode with export | New view | P2 | L |
| [1.7](#17-tooltips-are-the-browsers-and-slow-p3-s) | Hover card | Timeline | P3 | S |
| [1.8](#18-small-inconsistencies-p3-s) | Year labels, era labels, lane header colours | Timeline | P3 | S |
| [3.4](#34-no-relative-dates-p3-m) | Relative dates with `fc-anchor` | Dates | P3 | M |
| [4.2](#42-eras-are-edited-in-another-place-than-theyre-seen-p3-m) | Edit eras on the timeline | World time | P3 | M |
| [4.3](#43-repeating-events-are-invisible-p3-m) | Recurring lane | Timeline | P3 | M |
| [5.1](#51-a-sessions-in-world-end-has-to-be-typed-p3-s) | End session here; open new session in Text | Sessions | P3 | S |
| [5.2](#52-the-session-strip-isnt-built-p3-m) | Session strip | Sessions | P3 | M |

**Suggested order.**

1. **Make the timeline readable** (about a week): 1.1, 1.2, 1.8, 1.4, 1.6, then 1.3. The first two are small and fix what a user sees in the first minute; 1.3 is the largest readability gain.
2. **Make editing discoverable and complete** (about two weeks): 2.1, 2.2, 2.4, 2.8, 4.1, 3.1, 3.2, 3.3. Mostly small, each removes a trip to raw YAML or a hidden gesture.
3. **Create and restructure in bulk** (about two weeks): 2.3, 2.5, 2.6 (with the core `shiftDates` helper and its tests), 2.7, 1.5.
4. **Extensions**: 6 (Chronicle), then 3.4, 4.2, 4.3, 5.1, 5.2 as the campaign needs them.

The UX-REVIEW time items fit in alongside: [§6.1](UX-REVIEW.md#61-the-time-bar-takes-three-rows-p2) (one-row time bar) before 4.1, since 4.1 puts its commands in that bar's overflow menu, and [§6.2](UX-REVIEW.md#62-no-keyboard-control-of-time-p2) (time shortcuts) together with 2.5.
