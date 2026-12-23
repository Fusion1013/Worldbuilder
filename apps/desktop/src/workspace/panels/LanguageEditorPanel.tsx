// Language editor: a language's sounds, spelling and names (LANGUAGES.md §5).
import { memo } from "react";
import { LanguageEditor, type LanguageEditorPrefs } from "../../language/LanguageEditor.tsx";
import type { PanelProps } from "../panels.ts";
import { useWs } from "../store.ts";

export const LanguageEditorPanel = memo(function LanguageEditorPanel({ params, setParams }: PanelProps) {
  const { setStatus, setNewNote, ...w } = useWs((w) => ({ vault: w.vault, version: w.version, cursor: w.mapCursor, selected: w.selected, run: w.run, onOpen: w.openNote, setNewNote: w.setNewNote, setStatus: w.setStatus }));
  return <LanguageEditor {...w} onNew={setNewNote} onError={(text) => setStatus({ text, kind: "error" })} prefs={(params.editor as LanguageEditorPrefs | undefined) ?? {}} onPrefs={(x) => setParams({ ...params, editor: x })} />;
});
