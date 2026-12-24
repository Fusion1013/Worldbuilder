// Timeline: the world's history as lanes, or as a list (the Chronicle). It follows the window's date
// unless it has its own.
import { memo, useMemo, useState } from "react";
import type { HistoryIssue } from "@worldbuilder/core";
import { FilterButton } from "../../FilterButton.tsx";
import { issueId, loadDismissed } from "../../RegionChecks.tsx";
import { PanelDate } from "../../TimeBar.tsx";
import { Timeline } from "../../Timeline.tsx";
import { Chronicle } from "../../history/Chronicle.tsx";
import { useWs } from "../store.ts";

export const TimelinePanel = memo(function TimelinePanel() {
  const { copyText, dismissTick, gm, gmVersion, players, timelineView, setTimelineView, historyEdits, historyIssues, info, matchTl, newSession, openNote, previewing, selected, setSelected, setTimelineCursor, timelineCursor, tlFocus, vault, version } = useWs();
  const issues = useMemo(() => {
    const off = loadDismissed(info.root), m = new Map<string, HistoryIssue[]>();
    for (const i of historyIssues) if (!off.has(issueId(i))) m.set(i.note.path, [...(m.get(i.note.path) ?? []), i]);
    return m;
  }, [historyIssues, info.root, dismissTick]);   // eslint-disable-line react-hooks/exhaustive-deps
  const edits = previewing ? undefined : historyEdits;
  const viewControl = (
    <span className="seg" role="group" aria-label="Show history as" data-testid="timeline-view">
      <button className={timelineView === "lanes" ? "on" : ""} aria-pressed={timelineView === "lanes"} onClick={() => setTimelineView("lanes")} title="History drawn on a time axis">Lanes</button>
      <button className={timelineView === "chronicle" ? "on" : ""} aria-pressed={timelineView === "chronicle"} onClick={() => setTimelineView("chronicle")} title="History as a list, in order" data-testid="view-chronicle">Chronicle</button>
    </span>
  );
  const select = (p: string | null) => (p ? openNote(p) : setSelected(null));
  return (
    <div className="timeline-col">
      {timelineView === "chronicle"
        ? <Chronicle viewControl={viewControl} filterControl={<FilterButton />} vault={vault} version={version} cursor={timelineCursor} onCursor={setTimelineCursor} match={matchTl} selected={selected} onSelect={select}
            edits={edits} issues={edits && issues} storeKey={info.root} focus={tlFocus} gm={gm} gmVersion={gmVersion} lens={players.lens} onCopy={(text, n) => void copyText(text, `${n} ${n === 1 ? "entry" : "entries"}`)} />
        : <Timeline viewControl={viewControl} filterControl={<FilterButton />} vault={vault} version={version} cursor={timelineCursor} onCursor={setTimelineCursor} match={matchTl} selected={selected} onSelect={select}
        edits={edits} issues={edits && issues} onNewSession={edits && newSession} storeKey={info.root} focus={tlFocus} />}
      <PanelDate of="timeline" />
    </div>
  );
});
