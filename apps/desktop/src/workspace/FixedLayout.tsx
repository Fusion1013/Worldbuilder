// Phase 11a: the panels in today's fixed three-column grid, from a hard-coded tree.
// It chooses panels by the same rules the workspace used before; Phase 11b replaces it with dockview.
import { memo } from "react";
import type { Ws } from "./model.ts";
import { PANELS } from "./panels.ts";
import { useWs } from "./store.ts";

/** Which centre panels the View switch shows. */
function centerKinds(w: Pick<Ws, "viewMode">): string[] {
  switch (w.viewMode) {
    case "text": return ["text"];
    case "calc": return ["calculators"];
    case "table": return ["table"];
    case "graph": return ["graph"];
    case "map": return ["map"];
    case "timeline": return ["timeline"];
    case "split": return ["map", "timeline"];
  }
}

/** The right column: the context-sensitive panel (DOCKING.md §4.3). */
function rightKind(w: Pick<Ws, "viewMode" | "inspect" | "tool" | "paneInfos" | "editMode" | "previewing" | "editPanel" | "selected">): string {
  if (w.viewMode === "text") return "outline";
  if (w.inspect && w.tool.kind === "inspect" && w.paneInfos.some((x) => x.space === w.inspect!.space)) return "locality";
  if (w.editMode && !w.previewing && (w.editPanel === "features" || !w.selected)) return "features";
  return "inspector";
}

const Panel = ({ kind }: { kind: string }) => { const C = PANELS[kind].component; return <C />; };

export const FixedLayout = memo(function FixedLayout() {
  const w = useWs((s) => ({ viewMode: s.viewMode, battle: !!s.battle, inspect: s.inspect, tool: s.tool, paneInfos: s.paneInfos, editMode: s.editMode, previewing: s.previewing, editPanel: s.editPanel, selected: s.selected }));
  return (
    <main className="panes">
      <Panel kind="explorer" />
      {w.battle ? <Panel kind="battle" /> : <>
        <div className={"center-pane view-" + w.viewMode}>
          {centerKinds(w).map((kind) => <Panel key={kind} kind={kind} />)}
        </div>
        <Panel key={rightKind(w)} kind={rightKind(w)} />
      </>}
    </main>
  );
});
