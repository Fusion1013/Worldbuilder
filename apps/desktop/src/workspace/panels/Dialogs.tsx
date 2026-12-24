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
import { QuickSwitcher } from "../../QuickSwitcher.tsx";
import { SchemaEditor } from "../../SchemaEditor.tsx";
import { CanvasImport } from "../../relations/CanvasImport.tsx";
import { GedcomImport } from "../../relations/GedcomImport.tsx";
import { fromLL } from "../../mapcoords.ts";
import { useWs } from "../store.ts";

export const Dialogs = memo(function Dialogs() {
  const { palette, setPalette, shortcuts, setShortcuts, envLayer, environmentEditor, setEnvironmentEditor, allTypes, assets, calendarEditor, canvasImport, gedcomImport, setGedcomImport, create, exportOpen, gm, gmVersion, info, langLayer, mapCursor, mapHandle, mapInfo, newNote, newNoteKey, openBoard, openNote, players, previewing, recentNotes, run, schemaEditor, selected, setAssets, setCalendarEditor, setCanvasImport, setExportOpen, setFocus, setNewNote, setSchemaEditor, setStatus, setSwitcher, space, switcher, vault, version } = useWs();
  // a request that names no folder gets the one its type usually goes in, near the open note
  const newNoteRequest = newNote && (newNote.folder === undefined && !newNote.folderFor
    ? { ...newNote, folderFor: (t: string, secret: boolean) => folderForNew(vault, t, selected, secret) } : newNote);
  return (
    <>
      {newNote && <NewNoteDialog key={newNoteKey} request={newNoteRequest!} types={allTypes} exists={(p) => [...vault.notes.keys()].some((k) => k.toLowerCase() === p.toLowerCase())}
        templateFor={(t) => vault.schemas.resolve(t)?.template} isMap={(t) => vault.schemas.isA(t, "map")} vault={vault} cursor={mapCursor} onCreate={(path, name, type, secret, own, newType) => {
          const { secret: _, ...props } = newNote.props ?? {};
          void create(path, name, type, { ...newNote, props: { ...props, ...own, ...(secret && { secret: true }) } }, newType);
        }} onCancel={() => { const done = newNote.onDone; setNewNote(null); done?.(); }} />}
      {palette && <CommandPalette onClose={() => setPalette(false)} />}
      {shortcuts && <ShortcutSheet onClose={() => setShortcuts(false)} />}
      {switcher && <QuickSwitcher vault={vault} recent={recentNotes()} current={selected} onCreate={previewing ? undefined : (name) => setNewNote({ name })} onOpen={(p) => { openNote(p); setFocus({ path: p, nonce: Date.now() }); }} onClose={() => setSwitcher(false)} />}
      {schemaEditor !== null && <SchemaEditor vault={vault} version={version} run={run} onClose={() => setSchemaEditor(null)} initial={schemaEditor || undefined} />}
      {exportOpen && mapInfo && <ExportDialog vault={gm} version={gmVersion} map={mapInfo} cursor={mapCursor} lens={players.lens} names={labelNames(langLayer)} layer={envLayer}
        view={mapHandle && (mapHandle.map as any)._mapPane ? (() => { const b = mapHandle.map.getBounds(); const a = fromLL(b.getNorthWest()), c = fromLL(b.getSouthEast()); return [a, c] as [[number, number], [number, number]]; })() : null}
        onClose={() => setExportOpen(false)} onStatus={(text, kind) => setStatus({ text, kind: kind ?? "info" })} />}
      {calendarEditor && <CalendarEditor vault={vault} version={version} run={run} onClose={() => setCalendarEditor(false)} onStatus={(text, kind) => setStatus({ text, kind: kind ?? "info" })} />}
      {environmentEditor && <EnvironmentEditor vault={vault} version={version} space={space} cursor={mapCursor} run={run} onOpen={(p) => { setEnvironmentEditor(false); openNote(p); }} onClose={() => setEnvironmentEditor(false)} onStatus={(text, kind) => setStatus({ text, kind: kind ?? "info" })} />}
      {gedcomImport && <GedcomImport vault={vault} version={version} run={run} onClose={() => setGedcomImport(false)} />}
      {canvasImport && <CanvasImport vault={vault} version={version} run={run} onOpen={openBoard} onClose={() => setCanvasImport(false)} />}
      {assets && <AssetManager vault={vault} version={version} onClose={() => setAssets(false)} onStatus={(text, kind) => setStatus({ text, kind: kind ?? "info" })} />}
    </>
  );
});
