// Modal dialogs opened from anywhere in the workspace.
import { memo } from "react";
import { AssetManager } from "../../AssetManager.tsx";
import { CalendarEditor } from "../../CalendarEditor.tsx";
import { ExportDialog } from "../../ExportDialog.tsx";
import { NewNoteDialog } from "../../NewNoteDialog.tsx";
import { QuickSwitcher } from "../../QuickSwitcher.tsx";
import { RegionChecks } from "../../RegionChecks.tsx";
import { SchemaEditor } from "../../SchemaEditor.tsx";
import { fromLL } from "../../mapcoords.ts";
import { useWs } from "../store.ts";

export const Dialogs = memo(function Dialogs() {
  const { allTypes, assets, calendarEditor, checksOpen, create, exportOpen, gm, gmVersion, info, mapCursor, mapHandle, mapInfo, newNote, newNoteKey, openNote, players, run, schemaEditor, setAssets, setCalendarEditor, setChecksOpen, setDismissTick, setExportOpen, setFlash, setFocus, setNewNote, setSchemaEditor, setStatus, setSwitcher, shapeList, space, switcher, vault, version } = useWs();
  return (
    <>
      {newNote && <NewNoteDialog key={newNoteKey} request={newNote} types={allTypes} exists={(p) => [...vault.notes.keys()].some((k) => k.toLowerCase() === p.toLowerCase())}
        templateFor={(t) => vault.schemas.resolve(t)?.template} isMap={(t) => vault.schemas.isA(t, "map")} onCreate={create} onCancel={() => { const done = newNote.onDone; setNewNote(null); done?.(); }} />}
      {switcher && <QuickSwitcher vault={vault} onOpen={(p) => { openNote(p); setFocus({ path: p, nonce: Date.now() }); }} onClose={() => setSwitcher(false)} />}
      {schemaEditor !== null && <SchemaEditor vault={vault} version={version} run={run} onClose={() => setSchemaEditor(null)} initial={schemaEditor || undefined} />}
      {exportOpen && mapInfo && <ExportDialog vault={gm} version={gmVersion} map={mapInfo} cursor={mapCursor} lens={players.lens}
        view={mapHandle && (mapHandle.map as any)._mapPane ? (() => { const b = mapHandle.map.getBounds(); const a = fromLL(b.getNorthWest()), c = fromLL(b.getSouthEast()); return [a, c] as [[number, number], [number, number]]; })() : null}
        onClose={() => setExportOpen(false)} onStatus={(text, kind) => setStatus({ text, kind: kind ?? "info" })} />}
      {checksOpen && <RegionChecks vault={vault} version={version} cursor={mapCursor} run={run} onOpen={(p) => { openNote(p); setFocus({ path: p, nonce: Date.now() }); }} onClose={() => setChecksOpen(false)}
        root={info.root} onDismissed={() => setDismissTick((k) => k + 1)} space={space} shapes={shapeList}
        onShow={(at, area) => { setChecksOpen(false); setFlash({ space, at, area, nonce: Date.now() }); }} />}
      {calendarEditor && <CalendarEditor vault={vault} version={version} run={run} onClose={() => setCalendarEditor(false)} onStatus={(text, kind) => setStatus({ text, kind: kind ?? "info" })} />}
      {assets && <AssetManager vault={vault} version={version} onClose={() => setAssets(false)} onStatus={(text, kind) => setStatus({ text, kind: kind ?? "info" })} />}
    </>
  );
});
