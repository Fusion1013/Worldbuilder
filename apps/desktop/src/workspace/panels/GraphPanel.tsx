// Graph: relation boards (RELATIONS.md §5). With no board, "All notes": every note and how it links,
// with its settings and pins kept in the panel. With `params.board`, that board note.
import { memo, useEffect } from "react";
import type { BoardSettings, Positions, Vault } from "@worldbuilder/core";
import { BoardView } from "../../relations/BoardView.tsx";
import { TimeBar } from "../../TimeBar.tsx";
import type { PanelProps } from "../panels.ts";
import { useWs } from "../store.ts";

/** What a graph around one note starts with. */
export const AROUND: Partial<BoardSettings> = { hops: 2, mentions: false, card: "auto" };
/** The link a board's `center` names a note by. */
export const centerOf = (vault: Vault, path: string) => { const n = vault.get(path); return `[[${n && vault.resolve(n.title) === path ? n.title : path.replace(/\.md$/i, "")}]]`; };

type Local = Partial<BoardSettings> & { pins?: Positions };

export const GraphPanel = memo(function GraphPanel({ params, setParams, setTitle }: PanelProps) {
  const { mapCursor, match, onPlace, openNote, players, previewing, run, selected, setMapCursor, setSync, setWindowDays, sync, vault, version, windowDays } = useWs();
  const board = typeof params.board === "string" ? params.board : null;
  const local = (params.local ?? {}) as Local;
  const title = board ? vault.get(board)?.title : undefined;
  useEffect(() => { setTitle(board ? `Board: ${title ?? "gone"}` : "Graph"); }, [board, title, setTitle]);
  // the first time: around the selected note, since every note at once can't be read
  useEffect(() => {
    if (board || params.local !== undefined || !selected || !vault.get(selected)) return;
    setParams({ ...params, local: { ...AROUND, center: centerOf(vault, selected) } });
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="map-col">
      {board && !vault.get(board) && <div className="banner warn slim">The board note {board} is gone. <button className="linkish" onClick={() => setParams({ ...params, board: undefined })}>Show all notes</button></div>}
      <BoardView key={board ?? "all"} vault={vault} version={version} cursor={mapCursor} boardPath={board && vault.get(board) ? board : null}
        local={local} onLocal={(l) => setParams({ ...params, local: l })} match={board ? null : match}
        selected={selected} onSelect={openNote} run={run} readOnly={previewing} lens={players.lens} onPlace={previewing ? undefined : onPlace} onOpenBoard={(p) => setParams({ ...params, board: p })} />
      <TimeBar vault={vault} version={version} cursor={mapCursor} onChange={setMapCursor} sync={sync.map} onSync={(g) => setSync({ ...sync, map: g })}
        windowDays={windowDays} onWindow={setWindowDays} what="map" />
    </div>
  );
});
