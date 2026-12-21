// Timeline, with its own time bar unless it follows the map's.
import { memo } from "react";
import { TimeBar } from "../../TimeBar.tsx";
import { Timeline } from "../../Timeline.tsx";
import { useWs } from "../store.ts";

export const TimelinePanel = memo(function TimelinePanel() {
  const { focus, info, match, matchTl, newSession, openNote, run, selected, setNewNote, setSync, setTimelineCursor, setWindowDays, sync, timelineCursor, tlFocus, vault, version, viewMode, windowDays } = useWs();
  return (
    <div className="timeline-col">
      <Timeline vault={vault} version={version} cursor={timelineCursor} onCursor={setTimelineCursor} match={matchTl} selected={selected} onSelect={openNote}
        run={run} onNewSession={newSession} storeKey={info.root} focus={tlFocus}
        onCreate={(type, fcDate, fcEnd) => setNewNote({ type, folder: "History", props: { "fc-date": fcDate, ...(fcEnd ? { "fc-end": fcEnd } : {}) }, what: fcEnd ? `from ${fcDate} to ${fcEnd}` : `on ${fcDate}` })} />
      {(viewMode === "timeline" || sync.timeline === "none") && (
        <TimeBar vault={vault} version={version} cursor={timelineCursor} onChange={setTimelineCursor} sync={sync.timeline} onSync={(g) => setSync({ ...sync, timeline: g })}
          windowDays={windowDays} onWindow={setWindowDays} what="timeline" />
      )}
    </div>
  );
});
