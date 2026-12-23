// Languages: every language by family, and where it is spoken at the map's date (LANGUAGES.md §12).
import { memo } from "react";
import { LanguagesView, type LanguagesPrefs } from "../../language/LanguagesView.tsx";
import type { PanelProps } from "../panels.ts";
import { useWs } from "../store.ts";

export const LanguagesPanel = memo(function LanguagesPanel({ params, setParams }: PanelProps) {
  const { previewing, setNewNote, run, editLanguage, ...w } = useWs((w) => ({ vault: w.vault, version: w.version, space: w.space, cursor: w.mapCursor, match: w.match, selected: w.selected, layer: w.langLayer, onLayer: w.setLangLayer, onOpen: w.openNote, setNewNote: w.setNewNote, run: w.run, editLanguage: w.editLanguage, previewing: w.previewing }));
  return <LanguagesView {...w} onNew={previewing ? undefined : setNewNote} onEdit={previewing ? undefined : editLanguage} run={previewing ? undefined : run} prefs={(params.languages as LanguagesPrefs | undefined) ?? {}} onPrefs={(x) => setParams({ ...params, languages: x })} />;
});
