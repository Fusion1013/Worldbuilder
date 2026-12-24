// Everything the app can be told to do, in one list (UX review 2 §3.1): the command palette (Ctrl+P)
// runs it, and the shortcut sheet (?) is the part of it that has keys. What the menus offer is taken
// from the menus, so a new item there is here as well.
import { compareDates, LAYOUTS, withLayout } from "../MapPanes.tsx";
import { pressMapKey, RAIL } from "../MapEditor.tsx";
import { EMPTY_FILTER } from "../FilterBar.tsx";
import { layoutMenu, pickLayoutFile, windowMenu, worldMenu } from "./menus.ts";
import type { MenuItem } from "./Menu.tsx";
import type { Ws } from "./model.ts";
import type { Command } from "./findCommands.ts";
import type { StepUnit } from "../timeui.ts";

/** A menu's items as commands; one in a submenu says which. */
function fromMenu(group: string, items: MenuItem[], prefix = ""): Command[] {
  return items.flatMap((it): Command[] => {
    if (it.label === "-" || it.heading || it.disabled) return [];
    if (it.items) return fromMenu(group, it.items, prefix + it.label + ": ");
    return [{ id: it.testid ?? group + ":" + prefix + it.label, group, label: prefix + it.label, about: it.about ?? it.title, keys: it.hint, checked: it.checked, run: it.onClick }];
  });
}

const STEPS: [StepUnit, string][] = [["day", "a day"], ["month", "a month"], ["season", "a season"], ["year", "a year"], ["decade", "10 years"], ["century", "100 years"], ["event", "to the next event"]];

export function commands(ws: Ws): Command[] {
  const { clock, previewing, time, vault } = ws;
  const c = (group: string) => (id: string, label: string, run?: () => void, rest: Partial<Command> = {}): Command => ({ id, group, label, run, ...rest });
  const notes = c("Notes"), map = c("Map"), tool = c("Map tools"), at = c("Time"), filter = c("Filter"), players = c("Players"), panel = c("Panels"), text = c("Writing"), battle = c("Battles"), history = c("History");
  const onMap = (f: () => void) => () => { ws.reveal("map", { focus: true }); f(); };
  /** A tool, which needs edit mode on first; the map takes a moment to have it. */
  const withTool = (key: string, edit: boolean) => onMap(() => { if (edit && !ws.editMode) ws.setEditMode(true); setTimeout(() => pressMapKey(key), 120); });
  const main = { space: ws.space, mapPath: ws.mapInfo?.path };
  const gm = (list: Command[]) => (previewing ? [] : list);
  const seasons = !!vault.calendars.default.def.seasons?.length;
  return [
    notes("go", "Go to a note…", () => ws.setSwitcher(true), { keys: "Ctrl+O" }),
    notes("search", "Search all text", () => ws.setSearchNonce(Date.now()), { keys: "Ctrl+Shift+F" }),
    ...gm([notes("new", "New note…", () => ws.setNewNote({}))]),
    ...(vault.canUndo() ? [notes("undo", `Undo: ${vault.undoLabel()}`, () => void ws.undo(), { keys: "Ctrl+Z" })] : [notes("undo", "Undo", undefined, { keys: "Ctrl+Z" })]),
    ...(vault.canRedo() ? [notes("redo", `Redo: ${vault.redoLabel()}`, () => void ws.redo(), { keys: "Ctrl+Shift+Z" })] : [notes("redo", "Redo", undefined, { keys: "Ctrl+Shift+Z" })]),
    notes("k-list", "In the Explorer: move, open and close folders", undefined, { keys: "Arrows" }),
    notes("k-open", "In the Explorer: open the note", undefined, { keys: "Enter" }),
    notes("k-rename", "Rename the note or folder", undefined, { keys: "F2" }),
    notes("k-pick", "In the Explorer: select several notes", undefined, { keys: "Ctrl+click, Shift+click" }),
    notes("k-delete", "In the Explorer: delete the note", undefined, { keys: "Delete" }),
    notes("k-table", "In the Table: move, edit, go on, select the row", undefined, { keys: "Arrows, Enter, Tab, Space" }),
    ...(ws.selected ? [notes("show-map", `Show ${ws.title(ws.selected)} on the map`, () => ws.showOnMap(ws.selected!)), notes("show-timeline", `Show ${ws.title(ws.selected)} on the timeline`, () => ws.showOnTimeline(ws.selected!)), notes("around", `Show what is related to ${ws.title(ws.selected)}`, () => ws.openAround(ws.selected!))] : []),

    c("Help")("palette", "Commands", undefined, { keys: "Ctrl+P" }),
    c("Help")("shortcuts", "Keyboard shortcuts", () => ws.setShortcuts(true), { keys: "?" }),

    ...fromMenu("Panels", windowMenu(ws)),
    panel("k-max", "Make the panel under the pointer as large as the window, and back", undefined, { keys: "Shift+Space" }),
    panel("k-tab", "The next tab in this group", undefined, { keys: "Ctrl+Tab" }),
    panel("k-close", "Close this tab", undefined, { keys: "Ctrl+W" }),
    // a layout can have a panel's name
    ...fromMenu("Layouts", layoutMenu(ws, () => pickLayoutFile(ws))).map((x) => (/^layout-(builtin|user)-/.test(x.id) ? { ...x, label: "Layout: " + x.label } : x)),
    ...fromMenu("World", worldMenu(ws)),
    ...gm([c("World")("starters", "Add starter types", () => ws.openWorld("types"), { about: "In the Types window, when some are missing" })]),

    ...ws.allMaps.map((m) => map("map:" + m.path, `Open the map ${m.title}`, onMap(() => ws.goMap(m.path)), { checked: m.path === ws.mapInfo?.path })),
    ...LAYOUTS.map(([k, label, about]) => map("panes:" + k, `Map panes: ${label}`, onMap(() => ws.setPanes(withLayout(vault, ws.panes, k, main))), { about, checked: ws.layout === k })),
    map("panes:compare", "Compare dates", onMap(() => ws.setPanes(compareDates(vault, ws.panes, main, time.present ?? ws.mapCursor))), { about: "This map twice, with what changed hands between the two dates" }),
    map("links", "Links on the map", () => ws.setLinks({ ...ws.links, on: !ws.links.on }), { keys: "L", checked: ws.links.on }),
    map("relations", "Relations on the map", onMap(() => ws.setRelLayer({ ...ws.relLayer, on: !ws.relLayer.on })), { checked: ws.relLayer.on }),
    map("environment", "Environment on the map", onMap(() => ws.setEnvLayer({ ...ws.envLayer, on: !ws.envLayer.on })), { about: "Colours for biome, climate, height…", checked: ws.envLayer.on }),
    map("languages", "Languages on the map", onMap(() => ws.setLangLayer({ ...ws.langLayer, on: !ws.langLayer.on })), { checked: ws.langLayer.on }),
    ...(ws.mapInfo && !ws.battle ? [map("export", "Export map…", () => ws.setExportOpen(true), { about: "As SVG or PNG, for the GM or for players" })] : []),
    map("k-pan", "Move the map, whatever the tool", undefined, { keys: "Space+drag" }),
    map("k-art", "Move the map art under the pointer (with Shift: the map's image)", undefined, { keys: "Ctrl+Alt+drag" }),

    ...gm([tool("edit", "Edit mode", onMap(() => ws.setEditMode(!ws.editMode)), { keys: "E", about: "Select and reshape features, draw new ones", checked: ws.editMode })]),
    ...RAIL.filter((r) => !previewing || r.tool === "inspect").map((r) => {
      const [name, ...what] = r.title.split(": ");
      return tool("tool:" + r.tool, name, withTool(r.key, r.tool !== "measure" && r.tool !== "inspect"), { keys: r.key, about: what.join(": ") || undefined });
    }),
    ...gm([tool("place", "Place a note on the map…", onMap(() => ws.setPlacing({ at: null, doc: document })), { about: "One that isn't on it yet, or a new one" })]),
    ...gm([tool("hinterland", "Hinterland", onMap(() => ws.setHinterland({ ...ws.hinterland, on: !ws.hinterland.on, probe: null, fit: ws.hinterland.on ? undefined : Date.now() })), { about: "The land a settlement needs, as rings", checked: ws.hinterland.on })]),
    tool("k-size", "A smaller or larger brush", undefined, { keys: "[ and ]" }),
    tool("k-next", "While painting: the next feature", undefined, { keys: "Tab" }),
    tool("k-finish", "Finish what is being drawn", undefined, { keys: "Enter" }),
    tool("k-back", "Take back the last point", undefined, { keys: "Backspace" }),
    tool("k-stop", "Put the tool away", undefined, { keys: "Esc" }),
    tool("k-dup", "Duplicate the selected feature", undefined, { keys: "Ctrl+D" }),

    at("play", time.playing ? "Pause" : "Play through history", () => time.toggle(time.playing ?? clock), { keys: "Space" }),
    at("back", "Step back", () => time.step(clock, -1), { keys: "," }),
    at("forward", "Step forward", () => time.step(clock, 1), { keys: "." }),
    ...(time.present !== null ? [at("present", "Go to the present", () => time.go(clock, time.present), { keys: "Home" })] : []),
    at("timeless", "Timeless", () => time.go(clock, null), { about: "Show everything, whatever its dates" }),
    at("earliest", "Go to the earliest date", () => time.go(clock, time.range[0])),
    ...vault.bookmarks().map((b) => at("bookmark:" + b.name, `Go to ${b.name}`, () => time.go(clock, b.day), { about: vault.calendars.format(b.day) })),
    ...STEPS.filter(([u]) => u !== "season" || seasons).map(([u, label]) => at("step:" + u, `Step ${label} at a time`, () => time.setUnit(u), { checked: time.unit === u })),
    ...gm([
      at("set-present", "Set the present to the current date", ws.cursors.main !== null ? () => ws.historyEdits.setPresent(ws.cursors.main!) : undefined, { about: ws.cursors.main === null ? "Go to a date first" : vault.calendars.format(Math.floor(ws.cursors.main)) }),
      at("bookmark", "Bookmark the current date…", ws.cursors.main !== null ? () => void ws.historyEdits.addBookmark(ws.cursors.main!) : undefined),
      at("bookmarks", "Manage bookmarks…", () => ws.historyEdits.setBookmarksOpen(true)),
      history("shift", "Shift dates…", () => ws.historyEdits.setShifting({ paths: ws.selected ? [ws.selected] : [] }), { about: "Move the dates of the open note, or of everything the filter shows, by years, months or days" }),
      ...(ws.selected && vault.get(ws.selected) ? [history("record", `Record a change of ${ws.title(ws.selected)}…`, () => ws.historyEdits.setRecording({ path: ws.selected! }))] : []),
      history("session", "New session", () => ws.newSession(), { about: "The next session note, opened to write in" }),
      history("checks", "Contradictions in history", () => ws.openDateChecks()),
    ]),
    history("lanes", "Timeline as lanes", () => { ws.setTimelineView("lanes"); ws.reveal("timeline", { focus: true }); }, { checked: ws.timelineView === "lanes" }),
    history("chronicle", "Timeline as a chronicle", () => { ws.setTimelineView("chronicle"); ws.reveal("timeline", { focus: true }); }, { about: "Everything with a date, as a list", checked: ws.timelineView === "chronicle" }),
    history("k-zoom", "On the timeline: zoom, and go through time", undefined, { keys: "Wheel, Shift+wheel" }),
    history("k-move", "On the timeline: the next note, the row above or below", undefined, { keys: "Tab, ↑ and ↓" }),
    history("k-nudge", "On the timeline: move the note in time, or its end", undefined, { keys: "← and →, Shift+← and →" }),
    history("k-many", "On the timeline: select several", undefined, { keys: "Shift+click, Ctrl+drag" }),
    history("k-alt", "On the timeline: move a war without its battles; pull an end out of a single date", undefined, { keys: "Alt+drag" }),
    history("k-add", "On the timeline: add history anywhere in a lane", undefined, { keys: "Shift+drag" }),
    at("bar", "Time bar", () => ws.setTimeBar(!ws.timeBar), { checked: ws.timeBar }),
    at("own-none", "One date for every panel", () => ws.setOwnDate("none"), { checked: ws.ownDate === "none" }),
    at("own-timeline", "Give the Timeline its own date", () => ws.setOwnDate("timeline"), { checked: ws.ownDate === "timeline" }),
    at("own-map", "Give the Map, Table and Graph their own date", () => ws.setOwnDate("map"), { checked: ws.ownDate === "map" }),

    filter("clear", "Clear the filter", () => ws.setFilter({ ...EMPTY_FILTER, mode: ws.filter.mode, useMapDefault: false })),
    filter("secret", "Leave out GM-only notes", () => ws.setFilter({ ...ws.filter, hideSecret: !ws.filter.hideSecret }), { checked: ws.filter.hideSecret }),
    filter("now", "Only what is there at the current date", () => ws.setFilter({ ...ws.filter, timeActive: !ws.filter.timeActive }), { checked: !!ws.filter.timeActive }),
    filter("dim", "Fade what the filter leaves out, instead of hiding it", () => ws.setFilter({ ...ws.filter, mode: ws.filter.mode === "dim" ? "hide" : "dim" }), { checked: ws.filter.mode === "dim" }),
    ...Object.entries(vault.config.filters).map(([k, v]) => filter("saved:" + k, `Use the saved filter ${k}`, () => ws.setFilter({ ...ws.filter, advanced: v, text: "" }), { about: v })),

    players("preview", "Preview as a player", () => ws.setPlayers({ ...ws.players, preview: !ws.players.preview }), { checked: ws.players.preview }),
    ...(ws.link.connected ? [players("hold", ws.players.follow ? "Hold the players' window as it is" : "Let the players' window follow again", () => ws.setPlayers({ ...ws.players, follow: !ws.players.follow }), { keys: "Ctrl+Shift+H" })]
      : [players("hold", "Hold the players' window as it is, and let it go", undefined, { keys: "Ctrl+Shift+H" })]),

    ...(ws.textShown ? [text("focus", "Focus mode", () => ws.setFocusMode(!ws.focusMode), { keys: "F11", about: "Only the text", checked: ws.focusMode })] : [text("focus", "Focus mode: only the text", undefined, { keys: "F11" })]),
    text("k-back", "The note before, and the one after", undefined, { keys: "Alt+← and Alt+→" }),
    text("k-bold", "Bold, italic", undefined, { keys: "Ctrl+B, Ctrl+I" }),
    text("k-link", "Link the selected words", undefined, { keys: "Ctrl+K" }),
    text("k-head", "Heading 1 to 6, or none", undefined, { keys: "Ctrl+1 … Ctrl+6, Ctrl+0" }),
    text("k-list", "Bulleted, numbered and task list", undefined, { keys: "Ctrl+Shift+8, Ctrl+Shift+7, Ctrl+L" }),
    text("k-find", "Find in this note", undefined, { keys: "Ctrl+F" }),
    text("k-size", "Larger and smaller text", undefined, { keys: "Ctrl+=, Ctrl+-" }),

    ...(ws.battle ? [battle("alone", "Battle layout: only the battle", () => ws.setBattleAlone(!ws.battleAlone), { checked: ws.battleAlone })] : []),
    battle("k-play", "Play and pause", undefined, { keys: "Space" }),
    battle("k-rec", "Record movements while editing", undefined, { keys: "R" }),
    battle("k-step", "While presenting: the next or last moment", undefined, { keys: "← and →" }),
  ];
}
