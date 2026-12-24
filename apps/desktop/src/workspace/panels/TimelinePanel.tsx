// Timeline. It follows the window's date unless it has its own.
import { memo } from "react";
import { folderFor } from "@worldbuilder/core";
import { FilterButton } from "../../FilterButton.tsx";
import { PanelDate } from "../../TimeBar.tsx";
import { Timeline } from "../../Timeline.tsx";
import { useWs } from "../store.ts";

export const TimelinePanel = memo(function TimelinePanel() {
  const { focus, info, match, matchTl, newSession, openNote, run, selected, setNewNote, setTimelineCursor, timelineCursor, tlFocus, vault, version } = useWs();
  return (
    <div className="timeline-col">
      <Timeline filterControl={<FilterButton />} vault={vault} version={version} cursor={timelineCursor} onCursor={setTimelineCursor} match={matchTl} selected={selected} onSelect={openNote}
        run={run} onNewSession={newSession} storeKey={info.root} focus={tlFocus}
        onCreate={(type, fcDate, fcEnd) => setNewNote({ type, folder: folderFor(vault, type, selected ? [selected] : []) || "History", folderFor: (t, secret) => folderFor(vault, t, selected ? [selected] : [], secret) || "History", props: { "fc-date": fcDate, ...(fcEnd ? { "fc-end": fcEnd } : {}) }, what: fcEnd ? `from ${fcDate} to ${fcEnd}` : `on ${fcDate}` })} />
      <PanelDate of="timeline" />
    </div>
  );
});
