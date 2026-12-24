// Modal dialogs opened from anywhere in the workspace.
import { memo } from "react";
import { folderForNew } from "@worldbuilder/core";
import { AssetManager } from "../../AssetManager.tsx";
import { CalendarEditor } from "../../CalendarEditor.tsx";
import { EnvironmentEditor } from "../../geography/EnvironmentEditor.tsx";
import { labelNames } from "../../language/layerState.ts";
import { ExportDialog } from "../../ExportDialog.tsx";
import { NewNoteDialog } from "../../NewNoteDialog.tsx";
import { CommandPalette, ShortcutSheet } from "../../CommandPalette.tsx";
import { SetPropertyForm } from "../../SetProperty.tsx";
import { QuickSwitcher } from "../../QuickSwitcher.tsx";
import { SchemaEditor } from "../../SchemaEditor.tsx";
import { CanvasImport } from "../../relations/CanvasImport.tsx";
import { GedcomImport } from "../../relations/GedcomImport.tsx";
import { fromLL } from "../../mapcoords.ts";
import { useWs } from "../store.ts";
import { MenuList, SEP, type MenuItem } from "../Menu.tsx";
import { PlaceNoteForm } from "../../PlaceNote.tsx";
import { HistoryForms } from "../../history/forms.tsx";

export const Dialogs = memo(function Dialogs() {
  const { historyEdits, matchTl, palette, setPalette, shortcuts, setShortcuts, envLayer, allTypes, worldAt, setWorldAt, openWorld, canvasImport, gedcomImport, setGedcomImport, create, exportOpen, gm, gmVersion, info, langLayer, mapCursor, mapHandle, mapInfo, newNote, newNoteKey, openBoard, openNote, players, previewing, recentNotes, run, selected, setCanvasImport, setExportOpen, setFocus, setNewNote, setStatus, setSwitcher, setting, setSetting, copyText, mapMenu, setMapMenu, placing, setPlacing, startPlacing, onPlace, setToolMode, setInspect, space, switcher, vault, version } = useWs();
  // a request that names no folder gets the one its type usually goes in, near the open note
  const newNoteRequest = newNote && (newNote.folder === undefined && !newNote.folderFor
    ? { ...newNote, folderFor: (t: string, secret: boolean) => folderForNew(vault, t, selected, secret) } : newNote);
  const closeWorld = () => setWorldAt(null);
  /** The menu of a right-click on the map. */
  const mapItems = (): MenuItem[] => {
    const { space: sp, x, y, at, doc } = mapMenu!, xy = { space: sp, x, y };
    return [
      ...(previewing ? [] : [
        { label: "New note here…", testid: "map-new", onClick: () => setNewNote(xy) },
        { label: "Place an existing note…", testid: "map-place", onClick: () => setPlacing({ at, doc, to: xy }) }, SEP]),
      { label: "Inspect", testid: "map-inspect", title: "What is at this point: terrain, biome, who rules it, what happened there", onClick: () => { setToolMode({ kind: "inspect" }); setInspect({ space: sp, at: [x, y] }); } },
      { label: "Measure from here", testid: "map-measure", onClick: () => setToolMode({ kind: "measure", from: { space: sp, pt: [x, y] } }) },
      { label: "Copy coordinates", testid: "map-copy", hint: `${x}, ${y}`, onClick: () => void copyText(`${x}, ${y}`) },
    ];
  };
  return (
    <>
      {newNote && <NewNoteDialog key={newNoteKey} request={newNoteRequest!} types={allTypes} exists={(p) => [...vault.notes.keys()].some((k) => k.toLowerCase() === p.toLowerCase())}
        templateFor={(t) => vault.schemas.resolve(t)?.template} isMap={(t) => vault.schemas.isA(t, "map")} vault={vault} cursor={mapCursor} onPickPlace={historyEdits.pickPlace} onCreate={(path, name, type, secret, own, newType, another) => {
          const { secret: _, ...props } = newNote.props ?? {};
          const all = Object.fromEntries(Object.entries({ ...props, ...own, ...(secret && { secret: true }) }).filter(([, v]) => v !== null));
          void create(path, name, type, { ...newNote, props: all }, newType).then((ok) => {
            // the next one is the same kind of note in the same folder; a place on the map is only the first one's
            if (ok && another) setNewNote({ type: another.type, folder: another.folder, props: newNote.props, suggest: newNote.suggest, what: newNote.what, describe: newNote.describe });
          });
        }} onCancel={() => { const done = newNote.onDone; setNewNote(null); done?.(); }} />}
      {setting && <SetPropertyForm key={setting.paths.join("\n")} vault={vault} paths={setting.paths} initial={setting.key} run={run} onClose={() => setSetting(null)} />}
      {!previewing && <HistoryForms vault={vault} cursor={mapCursor} edits={historyEdits} match={matchTl} />}
      {mapMenu && <MenuList label="Map" at={mapMenu.at} doc={mapMenu.doc} onClose={() => setMapMenu(null)} items={mapItems()} />}
      {placing && <PlaceNoteForm vault={vault} at={placing.at} doc={placing.doc} here={!!placing.to} onClose={() => setPlacing(null)}
        onPick={(p) => (placing.to ? onPlace(p, placing.to.space, placing.to.x, placing.to.y) : startPlacing(p))}
        onNew={(name) => (placing.to ? setNewNote({ ...placing.to, name: name || undefined }) : startPlacing({ name }))} />}
      {palette && <CommandPalette onClose={() => setPalette(false)} />}
      {shortcuts && <ShortcutSheet onClose={() => setShortcuts(false)} />}
      {switcher && <QuickSwitcher vault={vault} recent={recentNotes()} current={selected} onCreate={previewing ? undefined : (name) => setNewNote({ name })} onOpen={(p) => { openNote(p); setFocus({ path: p, nonce: Date.now() }); }} onClose={() => setSwitcher(false)} />}
      {worldAt?.at === "types" && <SchemaEditor vault={vault} version={version} run={run} onClose={closeWorld} onGo={openWorld} initial={worldAt.type || undefined} />}
      {exportOpen && mapInfo && <ExportDialog vault={gm} version={gmVersion} map={mapInfo} cursor={mapCursor} lens={players.lens} names={labelNames(langLayer)} layer={envLayer}
        view={mapHandle && (mapHandle.map as any)._mapPane ? (() => { const b = mapHandle.map.getBounds(); const a = fromLL(b.getNorthWest()), c = fromLL(b.getSouthEast()); return [a, c] as [[number, number], [number, number]]; })() : null}
        onClose={() => setExportOpen(false)} onStatus={(text, kind) => setStatus({ text, kind: kind ?? "info" })} />}
      {worldAt?.at === "calendars" && <CalendarEditor vault={vault} version={version} run={run} onClose={closeWorld} onGo={openWorld} onStatus={(text, kind) => setStatus({ text, kind: kind ?? "info" })} />}
      {worldAt?.at === "environment" && <EnvironmentEditor vault={vault} version={version} space={space} cursor={mapCursor} run={run} onOpen={(p) => { closeWorld(); openNote(p); }} onClose={closeWorld} onGo={openWorld} onStatus={(text, kind) => setStatus({ text, kind: kind ?? "info" })} />}
      {gedcomImport && <GedcomImport vault={vault} version={version} run={run} onClose={() => setGedcomImport(false)} />}
      {canvasImport && <CanvasImport vault={vault} version={version} run={run} onOpen={openBoard} onClose={() => setCanvasImport(false)} />}
      {worldAt?.at === "icons" && <AssetManager vault={vault} version={version} onClose={closeWorld} onGo={openWorld} onStatus={(text, kind) => setStatus({ text, kind: kind ?? "info" })} />}
    </>
  );
});
