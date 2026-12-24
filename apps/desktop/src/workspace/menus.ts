// The dock's menus (DOCKING.md §6.3–§6.4, §7.1): a tab's menu, the Window menu and the Layout menu.
// Everything dragging does is also here, so docking works from the keyboard and a trackpad.
import { askConfirm } from "./ask.tsx";
import type { DockviewApi, IDockviewPanel } from "dockview-react";
import type { Ws } from "./model.ts";
import { dockBack, isPoppedOut, moveToEdge, newInstance, popOut, rememberPlace } from "./dock.ts";
import { SEP, type MenuItem } from "./Menu.tsx";
import { kindOf, PANEL_GROUPS, PANELS, type PanelKind } from "./panels.ts";
import { BUILTINS, chosenName, DEFAULT_LAYOUT, sortedLayouts } from "./layouts.ts";

/** Close a panel, remembering where it was. The Battle tab ends the battle; the Explorer can't be closed. */
export function closePanel(ws: Ws, p: IDockviewPanel) {
  if (p.id === "explorer") return;
  if (p.id === "battle") { ws.closeBattle(); return; }
  rememberPlace(p, ws.closedPlaces.current);
  p.api.close();
}

export function toggleMaximize(p: IDockviewPanel) {
  if (p.api.isMaximized()) p.api.exitMaximized(); else p.api.maximize();
}

const SHORTCUTS: Record<string, string> = { text: "Ctrl+Shift+E" };
const openable = () => Object.values(PANELS).filter((k) => k.kind !== "battle" && k.kind !== "checks");

/**
 * Open another panel of a multi kind. A Map is one of the map's panes (MapPanes), so the workspace
 * adds the pane and the dock follows; the others are added here.
 */
export function openAnother(ws: Ws, api: DockviewApi, k: PanelKind, near?: IDockviewPanel) {
  // none open yet: the first one, where it belongs
  if (!api.getPanel(k.kind)) { ws.reveal(k.kind, { focus: true }); return; }
  if (k.kind === "map") { ws.newMapPanel(); return; }
  const n = newInstance(api, k.kind, ws.closedPlaces.current, { near });
  n.api.setActive();
}

export function tabMenu(ws: Ws, api: DockviewApi, p: IDockviewPanel): MenuItem[] {
  const open = new Set(api.panels.map((x) => kindOf(x.id)));
  const add = openable().filter((k) => k.multi || !open.has(k.kind)).map((k): MenuItem => ({
    label: open.has(k.kind) ? "Another " + k.title : k.title, testid: "add-tab-" + k.kind,
    onClick: () => {
      if (open.has(k.kind)) openAnother(ws, api, k, k.kind === "map" ? undefined : p);
      else api.addPanel({ id: k.kind, component: k.kind, title: k.title, position: { referencePanel: p.id, direction: "within" } });
    },
  }));
  const others = api.groups.filter((g) => g !== p.group).map((g): MenuItem => ({
    label: g.panels.map((x) => x.title ?? x.id).join(" · "),
    onClick: () => p.api.moveTo({ group: g, position: "center" }),
  }));
  const max = p.api.isMaximized();
  const out = isPoppedOut(p);
  const here = p.group.panels;
  return [
    { label: max ? "Restore" : "Maximize", hint: "Shift+Space", testid: "tab-maximize", onClick: () => toggleMaximize(p) },
    out
      ? { label: "Dock back to the main window", testid: "tab-dock-back", onClick: () => dockBack(api, p, ws.closedPlaces.current) }
      : { label: "Pop out into a window", testid: "tab-pop-out", title: "A window of its own, for a second screen; closing the window closes its panels", onClick: () => void popOut(api, p) },
    ...(out && here.length > 1 ? [{ label: "Dock all back", testid: "group-dock-back", onClick: () => [...here].forEach((x) => dockBack(api, x, ws.closedPlaces.current)) }] : []),
    ...(p.id === "explorer" ? [] : [{ label: p.id === "battle" ? "Close the battle" : "Close tab", hint: "Ctrl+W", testid: "tab-close", onClick: () => closePanel(ws, p) }]),
    ...(PANELS[kindOf(p.id)]?.multi ? [{ label: "Another " + PANELS[kindOf(p.id)].title, testid: "tab-another", title: "A second panel of this kind, with its own state", onClick: () => openAnother(ws, api, PANELS[kindOf(p.id)], kindOf(p.id) === "map" ? undefined : p) }] : []),
    SEP,
    { label: "Add tab", items: add, disabled: !add.length },
    {
      label: "Move to", items: [
        { label: "Left of the window", testid: "move-left", onClick: () => moveToEdge(api, p, "left") },
        { label: "Right of the window", testid: "move-right", onClick: () => moveToEdge(api, p, "right") },
        { label: "Top of the window", testid: "move-top", onClick: () => moveToEdge(api, p, "above") },
        { label: "Bottom of the window", testid: "move-bottom", onClick: () => moveToEdge(api, p, "below") },
        ...(others.length ? [SEP, ...others] : []),
      ],
    },
  ];
}

/** Every panel kind: choosing one reveals it (§6.4). "New panel" opens another of a multi kind. */
export function windowMenu(ws: Ws): MenuItem[] {
  const api = ws.dockApi.current;
  const multi = openable().filter((k) => k.multi);
  return [
    ...PANEL_GROUPS.flatMap(([heading, kinds]) => [{ label: heading, heading: true }, ...kinds.map((x) => PANELS[x]).map((k): MenuItem => ({
      label: k.title, about: k.about, hint: SHORTCUTS[k.kind], checked: ws.dock.visible.some((id) => kindOf(id) === k.kind),
      testid: k.kind === "table" ? "view-table" : k.kind === "graph" ? "view-graph" : "window-" + k.kind,
      onClick: () => ws.reveal(k.kind, { focus: true }),
    }))]),
    SEP,
    {
      label: "New panel", testid: "window-new", disabled: !api, items: multi.map((k): MenuItem => ({
        label: k.title, testid: "window-new-" + k.kind, title: "Another " + k.title + " panel, with its own state",
        onClick: () => { if (api) openAnother(ws, api, k); },
      })),
    },
  ];
}

/** The Layouts menu (§7.1): built-ins, the user's layouts, save, rename, delete, export, import, reset. */
/** Choose a layout file, which is added and applied. */
export function pickLayoutFile(ws: Ws) {
  const input = Object.assign(document.createElement("input"), { type: "file", accept: ".json,application/json" });
  input.onchange = () => { const f = input.files?.[0]; if (f) void ws.importLayout(f); };
  input.click();
}

/** This world's own settings and what can be brought into it. */
export function worldMenu(ws: Ws): MenuItem[] {
  const off = ws.previewing, gm = (title: string) => (off ? "Not while previewing as a player" : title);
  return [
    { label: "World settings", heading: true },
    { label: "Types…", testid: "world-types", title: "Type schemas", onClick: () => ws.openWorld("types", ws.selected ? ws.vault.get(ws.selected)?.type ?? "" : "") },
    { label: "Icons…", testid: "world-icons", title: "Marker icons for this world", onClick: () => ws.openWorld("icons") },
    { label: "Calendars…", testid: "world-calendars", title: "Calendars of this world", onClick: () => ws.openWorld("calendars") },
    { label: "Environment…", testid: "world-environment", title: gm("Biomes, climates, heights: their values, the rules that work them out, and travel"), disabled: off, onClick: () => ws.openWorld("environment") },
    SEP,
    { label: "Import", items: [
      { label: "A canvas…", testid: "world-canvas", title: gm("Turn an Obsidian canvas of a family or of relations into notes"), disabled: off, onClick: () => ws.setCanvasImport(true) },
      { label: "A family tree…", testid: "world-gedcom", title: gm("Read a GEDCOM file from a genealogy program"), disabled: off, onClick: () => ws.setGedcomImport(true) },
    ] },
  ];
}

export function layoutMenu(ws: Ws, pickImport: () => void): MenuItem[] {
  const mine = sortedLayouts(ws.library);
  const isChosen = (kind: "builtin" | "user", id: string) => ws.chosen?.kind === kind && ws.chosen.id === id;
  const star = (kind: "builtin" | "user", id: string) => (isChosen(kind, id) && ws.layoutModified ? " (changed: choose it again to go back)" : "");
  const now = ws.layoutModified ? ws.chosen : null;
  return [
    // changed since it was chosen: keep the changes, or drop them
    ...(now ? [
      now.kind === "user" && ws.library[now.id]
        ? { label: `Save changes to "${now.id}"`, testid: "layout-save-changes", title: "Keep the panels as they are now under this name", onClick: () => ws.updateLayout() }
        : { label: "Save changes as…", testid: "layout-save-changes", title: `"${chosenName(now)}" is built in, so the changes are kept under a name of your own`, onClick: () => ws.saveLayout() },
      ...(now.kind === "builtin" || ws.library[now.id]
        ? [{ label: `Go back to "${chosenName(now)}"`, testid: "layout-go-back", title: "Put the panels back as this layout has them", onClick: () => (now.kind === "builtin" ? ws.applyWorkspace(now.id) : ws.applyLayout(now.id)) }] : []),
      SEP,
    ] : []),
    ...BUILTINS.map((b): MenuItem => ({ label: b.title + (b.id === DEFAULT_LAYOUT.id ? " (default)" : ""), checked: isChosen("builtin", b.id), testid: "layout-builtin-" + b.id, title: "Built-in" + star("builtin", b.id), onClick: () => ws.applyWorkspace(b.id) })),
    { label: "Battle", testid: "layout-builtin-battle", checked: ws.battleAlone, disabled: !ws.battle, title: ws.battle ? "The battlefield, its story and setup have the window to themselves; the other panels come back afterwards" : "For an open battle: open one from its note", onClick: () => ws.setBattleAlone(!ws.battleAlone) },
    ...(mine.length ? [SEP, ...mine.map((n): MenuItem => ({ label: n, checked: isChosen("user", n), testid: "layout-user-" + n, title: (ws.library[n]?.saved ? "Saved " + ws.library[n].saved!.slice(0, 10) : "") + star("user", n), onClick: () => ws.applyLayout(n) }))] : []),
    SEP,
    { label: "Save layout…", testid: "save-layout", title: "Keep the panels as they are now, under a name, for every vault", onClick: () => ws.saveLayout() },
    { label: "Rename layout", disabled: !mine.length, items: mine.map((n) => ({ label: n, testid: "rename-layout-" + n, onClick: () => ws.renameLayout(n) })) },
    { label: "Delete layout", disabled: !mine.length, items: mine.map((n) => ({ label: n, testid: "delete-layout-" + n, onClick: () => ws.deleteLayout(n) })) },
    SEP,
    { label: "Export layout…", testid: "export-layout", title: "The panels as they are now, as a .wblayout.json file", onClick: () => ws.exportLayout() },
    { label: "Import layout…", testid: "import-layout", title: "A .wblayout.json file: it's added to your layouts and applied", onClick: pickImport },
    SEP,
    {
      label: "Reset to default", testid: "reset-layout", title: "Explorer, Map and Inspector, as when the app was first opened. Your saved layouts are kept.",
      onClick: () => void askConfirm({ title: "Reset the panels to the default layout?", text: "Open panels other than the Explorer, Map and Inspector close. Your saved layouts are kept.", ok: "Reset" }).then((ok) => ok && ws.applyWorkspace(DEFAULT_LAYOUT.id)),
    },
  ];
}
