// Workbench: notes that are wanted, and notes that aren't finished (WORKBENCH.md §6).
import { memo } from "react";
import { WorkbenchView, type WorkbenchPrefs } from "../../workbench/WorkbenchView.tsx";
import type { PanelProps } from "../panels.ts";
import { useWs } from "../store.ts";

export const WorkbenchPanel = memo(function WorkbenchPanel({ params, setParams }: PanelProps) {
  const { match, openAt, openNote, run, selected, setNewNote, vault, version } = useWs((w) => ({ match: w.match, openAt: w.openAt, openNote: w.openNote, run: w.run, selected: w.selected, setNewNote: w.setNewNote, vault: w.vault, version: w.version }));
  return (
    <WorkbenchView vault={vault} version={version} match={match} selected={selected} run={run} onOpen={openNote} onWrite={openAt} onNewNote={setNewNote}
      prefs={(params.workbench as WorkbenchPrefs | undefined) ?? {}} onPrefs={(x) => setParams({ ...params, workbench: x })} />
  );
});
