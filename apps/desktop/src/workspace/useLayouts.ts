// Named layouts (DOCKING.md §7, Phase 11c): the built-ins and the user's own, shared by every vault
// (`wb.layouts`), and which one each vault last chose (`wb.dock.name:<root>`) for the asterisk.
import { useCallback, useEffect, useState, type MutableRefObject } from "react";
import type { DockviewApi } from "dockview-react";
import { download } from "../battle/common.ts";
import { applyBuiltin, ensureRequired, popOut, rememberPlace } from "./dock.ts";
import { getScreens } from "./popoutWindows.ts";
import { arrangementKey, builtin, clampBox, popoutPanels, chosenName, dockToBuiltin, layoutFile, nameProblem, parseLayoutFile, validateDock, type Chosen, type ClosedPlaces, type LayoutLibrary, type NamedLayout } from "./layouts.ts";
import { PANELS } from "./panels.ts";
import { store } from "./prefs.ts";
import { askConfirm, askText } from "./ask.tsx";

export const LIBRARY_KEY = "wb.layouts";
export const chosenKey = (root: string) => `wb.dock.name:${root}`;
const KNOWN = new Set(Object.keys(PANELS));

type Say = (text: string, kind?: "info" | "error") => void;

/** The current arrangement, as a layout to keep: pop-outs and floating groups aren't saved yet (11d). */
function snapshot(api: DockviewApi, closed: ClosedPlaces, name: string): NamedLayout {
  const dock = validateDock(api.toJSON(), KNOWN).dock!;
  return { version: 1, name, dock, closed: { ...closed }, saved: new Date().toISOString() };
}

export function useLayouts(root: string, dockApi: MutableRefObject<DockviewApi | null>, closedPlaces: MutableRefObject<ClosedPlaces>, say: Say) {
  const [library, setLibraryRaw] = useState<LayoutLibrary>(() => store.get<LayoutLibrary>(LIBRARY_KEY, {}));
  const [chosen, setChosenRaw] = useState<Chosen | null>(() => store.get<Chosen | null>(chosenKey(root), null));
  const setChosen = useCallback((c: Chosen | null) => { setChosenRaw(c); store.set(chosenKey(root), c); }, [root]);
  const setLibrary = useCallback((f: (l: LayoutLibrary) => LayoutLibrary) => {
    // re-read first: another window (another vault) may have saved one since
    const next = f(store.get<LayoutLibrary>(LIBRARY_KEY, {}));
    store.set(LIBRARY_KEY, next);
    setLibraryRaw(next);
  }, []);
  // layouts saved in another window show up here too
  useEffect(() => {
    const on = (e: StorageEvent) => { if (e.key === LIBRARY_KEY) setLibraryRaw(store.get<LayoutLibrary>(LIBRARY_KEY, {})); };
    addEventListener("storage", on);
    return () => removeEventListener("storage", on);
  }, []);


  /** A built-in from the Layouts menu. Choosing it again reverts any changes. */
  const applyWorkspace = useCallback((id: string) => {
    const api = dockApi.current, b = builtin(id);
    if (!api || !b) return;
    applyBuiltin(api, b, (p) => rememberPlace(p, closedPlaces.current));
    setChosen({ kind: "builtin", id, key: arrangementKey(api.toJSON()) });
  }, [dockApi, closedPlaces, setChosen]);

  /** One of the user's layouts: the panels that are open move into place rather than reopening. */
  const applyLayout = useCallback((name: string) => {
    const api = dockApi.current, l = store.get<LayoutLibrary>(LIBRARY_KEY, {})[name];
    if (!api) return;
    if (!l) { say(`There's no layout called "${name}" any more.`, "error"); return; }
    const v = validateDock(l.dock, KNOWN);
    if (!v.dock) { say(`The layout "${name}" couldn't be read, so nothing changed.`, "error"); return; }
    const pops = popoutPanels(v.dock);
    try {
      // panels bound for pop-outs wait as tabs of the first panel, so applying the grid keeps them open
      const b = dockToBuiltin(v.dock, "user:" + name, name);
      const anchor = b.slots[0].kind;
      for (const pv of pops) for (const k of pv.views) b.slots.push({ kind: k, ref: anchor, dir: "within" });
      applyBuiltin(api, b, (p) => rememberPlace(p, closedPlaces.current));
      Object.assign(closedPlaces.current, l.closed);
      ensureRequired(api, closedPlaces.current);
    } catch (e) {
      say(`The layout "${name}" couldn't be applied: ${e instanceof Error ? e.message : String(e)}. Use Layout → Reset to default if the panels look wrong.`, "error");
      return;
    }
    setChosen({ kind: "user", id: name, key: arrangementKey(api.toJSON()) });
    if (pops.length) void getScreens().then(async (screens) => {
      for (const pv of pops) {
        const first = api.getPanel(pv.views[0]);
        if (!first || !(await popOut(api, first, pv.position ? clampBox(pv.position, screens) : undefined))) continue;
        for (const k of pv.views.slice(1)) api.getPanel(k)?.api.moveTo({ group: api.getPanel(pv.views[0])!.group, position: "center" });
      }
      setChosen({ kind: "user", id: name, key: arrangementKey(api.toJSON()) });
    });
    if (v.dropped.length) say(`"${name}" had panels this version doesn't know (${[...new Set(v.dropped)].join(", ")}); they were left out.`);
  }, [dockApi, closedPlaces, setChosen, say]);

  /** Save the current arrangement under a name; asks before overwriting one. */
  const saveLayout = useCallback(async (suggested?: string) => {
    const api = dockApi.current;
    if (!api) return;
    const lib = store.get<LayoutLibrary>(LIBRARY_KEY, {});
    const raw = await askText({ title: "Name for this layout", text: "All your vaults share it.", value: suggested ?? (chosen?.kind === "user" ? chosen.id : ""), ok: "Save", check: (x) => nameProblem(x, lib).error });
    if (raw === null) return;
    const n = nameProblem(raw, lib);
    if (n.exists && !(await askConfirm({ title: `Replace the layout "${n.name}" with the current one?`, ok: "Replace" }))) return;
    const l = snapshot(api, closedPlaces.current, n.name);
    setLibrary((x) => ({ ...x, [n.name]: l }));
    setChosen({ kind: "user", id: n.name, key: arrangementKey(l.dock) });
    say(`Saved the layout "${n.name}".`);
  }, [dockApi, closedPlaces, chosen, setLibrary, setChosen, say]);

  /** Save the panels as they are now over the user's layout chosen last. */
  const updateLayout = useCallback(() => {
    const api = dockApi.current;
    if (!api || chosen?.kind !== "user") return;
    const l = snapshot(api, closedPlaces.current, chosen.id);
    setLibrary((x) => ({ ...x, [chosen.id]: l }));
    setChosen({ kind: "user", id: chosen.id, key: arrangementKey(l.dock) });
    say(`Saved the changes to the layout "${chosen.id}".`);
  }, [dockApi, closedPlaces, chosen, setLibrary, setChosen, say]);

  const renameLayout = useCallback(async (from: string) => {
    const lib = store.get<LayoutLibrary>(LIBRARY_KEY, {});
    if (!lib[from]) return;
    const others = Object.fromEntries(Object.entries(lib).filter(([k]) => k !== from));
    const raw = await askText({ title: `New name for the layout "${from}"`, value: from, ok: "Rename", check: (x) => nameProblem(x, others).error });
    if (raw === null) return;
    const n = nameProblem(raw, others);
    if (n.name === from) return;
    if (n.exists && !(await askConfirm({ title: `There's already a layout called "${n.name}". Replace it?`, ok: "Replace", danger: true }))) return;
    setLibrary((x) => { const { [from]: l, ...rest } = x; return l ? { ...rest, [n.name]: { ...l, name: n.name } } : x; });
    if (chosen?.kind === "user" && chosen.id === from) setChosen({ ...chosen, id: n.name });
  }, [chosen, setLibrary, setChosen]);

  const deleteLayout = useCallback(async (name: string) => {
    if (!(await askConfirm({ title: `Delete the layout "${name}"?`, text: "Every vault loses it, and it can't be undone. The panels as they are now stay.", ok: "Delete", danger: true }))) return;
    setLibrary((x) => { const { [name]: _, ...rest } = x; return rest; });
    if (chosen?.kind === "user" && chosen.id === name) setChosen(null);
    say(`Deleted the layout "${name}".`);
  }, [chosen, setLibrary, setChosen, say]);

  /** The current arrangement as a `.wblayout.json` file. */
  const exportLayout = useCallback(() => {
    const api = dockApi.current;
    if (!api) return;
    const name = chosen ? chosenName(chosen) : "Layout";
    const file = (name.replace(/[^\w\- ]+/g, "").trim() || "layout") + ".wblayout.json";
    download(file, new Blob([layoutFile(snapshot(api, closedPlaces.current, name))], { type: "application/json" }));
    say(`Exported the current layout as ${file}.`);
  }, [dockApi, closedPlaces, chosen, say]);

  /** Read a `.wblayout.json` file into the library and apply it. */
  const importLayout = useCallback(async (f: File) => {
    let text: string;
    try { text = await f.text(); } catch { say(`Couldn't read ${f.name}.`, "error"); return; }
    const r = parseLayoutFile(text, KNOWN);
    if (!r.layout) { say(`${f.name}: ${r.error}`, "error"); return; }
    const lib = store.get<LayoutLibrary>(LIBRARY_KEY, {});
    let n = nameProblem(r.layout.name, lib);
    if (n.error || n.exists) {
      const raw = await askText({ title: "Name for the imported layout", text: n.error ?? `There's already a layout called "${n.name}". Keep the name to replace it.`, value: n.error ? `${r.layout.name} (imported)` : n.name, ok: "Import", check: (x) => nameProblem(x, lib).error });
      if (raw === null) return;
      n = nameProblem(raw, lib);
    }
    setLibrary((x) => ({ ...x, [n.name]: { ...r.layout!, name: n.name, saved: new Date().toISOString() } }));
    applyLayout(n.name);
    if (r.dropped.length) say(`Imported "${n.name}" without the panels this version doesn't know (${r.dropped.join(", ")}).`);
    else say(`Imported the layout "${n.name}".`);
  }, [setLibrary, applyLayout, say]);

  return { library, chosen, setChosen, applyWorkspace, applyLayout, saveLayout, updateLayout, renameLayout, deleteLayout, exportLayout, importLayout };
}
