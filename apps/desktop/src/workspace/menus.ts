// The dock's menus (DOCKING.md §6.3–§6.4, §7.1): a tab's menu, the Window menu and the Layout menu.
// Everything dragging does is also here, so docking works from the keyboard and a trackpad.
import type { DockviewApi, IDockviewPanel } from "dockview-react";
import type { Ws } from "./model.ts";
import { moveToEdge, rememberPlace } from "./dock.ts";
import { SEP, type MenuItem } from "./Menu.tsx";
import { PANELS } from "./panels.ts";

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
const openable = () => Object.values(PANELS).filter((k) => k.kind !== "battle");

export function tabMenu(ws: Ws, api: DockviewApi, p: IDockviewPanel): MenuItem[] {
  const open = new Set(api.panels.map((x) => x.id));
  const add = openable().filter((k) => !open.has(k.kind)).map((k): MenuItem => ({
    label: k.title, testid: "add-tab-" + k.kind,
    onClick: () => api.addPanel({ id: k.kind, component: k.kind, title: k.title, position: { referencePanel: p.id, direction: "within" } }),
  }));
  const others = api.groups.filter((g) => g !== p.group).map((g): MenuItem => ({
    label: g.panels.map((x) => x.title ?? x.id).join(" · "),
    onClick: () => p.api.moveTo({ group: g, position: "center" }),
  }));
  const max = p.api.isMaximized();
  return [
    { label: max ? "Restore" : "Maximize", hint: "Shift+Space", testid: "tab-maximize", onClick: () => toggleMaximize(p) },
    ...(p.id === "explorer" ? [] : [{ label: p.id === "battle" ? "Close the battle" : "Close tab", hint: "Ctrl+W", testid: "tab-close", onClick: () => closePanel(ws, p) }]),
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

/** Every panel kind: choosing one reveals it (§6.4). */
export function windowMenu(ws: Ws): MenuItem[] {
  return openable().map((k) => ({
    label: k.title, hint: SHORTCUTS[k.kind], checked: ws.dock.visible.includes(k.kind),
    testid: k.kind === "table" ? "view-table" : k.kind === "graph" ? "view-graph" : "window-" + k.kind,
    onClick: () => ws.reveal(k.kind, { focus: true }),
  }));
}

/** Phase 11b: Reset to default. Named layouts come with Phase 11c. */
export function layoutMenu(ws: Ws): MenuItem[] {
  return [{
    label: "Reset to default", testid: "reset-layout", title: "Explorer, Map and Inspector, as when the app was first opened",
    onClick: () => { if (confirm("Reset the panels to the default layout? Open panels other than the Explorer, Map and Inspector close.")) ws.applyWorkspace("map"); },
  }];
}
