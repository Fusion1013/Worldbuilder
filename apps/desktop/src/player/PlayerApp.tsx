/**
 * The player window (design §10.3): a map, the timeline, a battle or a relation board, as players know them.
 * It holds only what the GM window sends: files already stripped of secrets. Nothing here can
 * reach the GM's vault, so nothing here can leak it.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PlayerFileService, Vault } from "@worldbuilder/core";
import { MapView, type LayerState, type LinkSettings } from "../MapView.tsx";
import { MapEditor } from "../MapEditor.tsx";
import { Timeline } from "../Timeline.tsx";
import { BoardView } from "../relations/BoardView.tsx";
import { BattleView } from "../battle/BattleView.tsx";
import { InlinePlayback } from "../battle/InlinePlayback.tsx";
import { useVaultVersion } from "../util.ts";
import { toLL, type MapHandle } from "../mapcoords.ts";
import { playerChannel, type Channel, type PlayerMessage, type PlayerViewState } from "./channel.ts";
import { ReadNote } from "./ReadNote.tsx";

const LAYERS: LayerState = { hidden: new Set(), opacity: {}, order: [], labels: true };
const LINKS: LinkSettings = { on: false, mode: "selected", hops: 1, body: true, properties: true, embeds: false };
const noop = () => {};
const NO_LOCAL = {};
const refuse = async () => false;

export function PlayerApp() {
  const [vault, setVault] = useState<Vault | null>(null);
  const [view, setView] = useState<PlayerViewState | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [handle, setHandle] = useState<MapHandle | null>(null);
  const [closed, setClosed] = useState(false);
  const files = useRef(new Map<string, string>());
  const assets = useRef(new Map<string, string>());
  const chan = useRef<Channel<PlayerMessage> | null>(null);
  const rebuild = useRef<ReturnType<typeof setTimeout> | null>(null);
  const version = useVaultVersion(vault);

  const build = useCallback(() => {
    if (rebuild.current) clearTimeout(rebuild.current);
    rebuild.current = setTimeout(async () => {
      const urls = new Map(assets.current);
      const v = new Vault(new PlayerFileService(new Map(files.current), new Set(urls.keys()), (p) => urls.get(p) ?? ""), { player: true });
      await v.load();
      setVault(v);
    }, 60);
  }, []);

  useEffect(() => {
    let lastHello = 0;
    const hello = () => { lastHello = performance.now(); c.send({ type: "hello" }); };
    const c = playerChannel((m) => {
      if (m.type === "files") {
        if (m.full) files.current = new Map();
        for (const [p, t] of m.set) files.current.set(p, t);
        for (const p of m.remove) files.current.delete(p);
        for (const [p, u] of m.assets) assets.current.set(p, u);
        build();
      } else if (m.type === "view") {
        setView(m.view);
        if (!files.current.size && performance.now() - lastHello > 1000) hello();
      } else if (m.type === "ready") hello();   // the GM window opened (or reloaded) after this one
      else if (m.type === "close") { setClosed(true); window.close(); }
    });
    chan.current = c;
    hello();
    const bye = () => c.send({ type: "bye" });
    window.addEventListener("beforeunload", bye);
    return () => { window.removeEventListener("beforeunload", bye); bye(); c.close(); };
  }, [build]);

  useEffect(() => { document.title = "Worldbuilder: players' view" + (view?.lensLabel ? ` (${view.lensLabel})` : ""); }, [view?.lensLabel]);
  useEffect(() => { if (!view?.controls) setSelected(null); }, [view?.controls]);

  const mode = view?.mode ?? "map";
  const space = view?.space ?? vault?.defaultSpace ?? "world";
  const mapInfo = useMemo(() => (vault ? (view?.mapPath ? vault.maps().find((m) => m.path === view.mapPath) : undefined) ?? vault.maps(space)[0] : undefined), [vault, version, view?.mapPath, space]);
  const target = useMemo(() => ({ space: mapInfo?.space ?? space, info: mapInfo }), [mapInfo, space]);
  const cursor = view?.cursor ?? null;

  // follow the GM's viewport
  const live = handle && (handle.map as any)._mapPane;
  useEffect(() => {
    if (!live || !view?.center || mode !== "map") return;
    handle!.map.setView(toLL(view.center[0], view.center[1]), view.zoom ?? handle!.map.getZoom(), { animate: true });
  }, [live, view?.center?.[0], view?.center?.[1], view?.zoom, mode, mapInfo?.path]);   // eslint-disable-line react-hooks/exhaustive-deps

  if (closed) return <div className="center muted">The GM closed the player view.</div>;
  if (!vault || !view) return <div className="center muted player-wait" data-testid="player-waiting">Waiting for the GM's window…</div>;

  const onOpen = (p: string | null) => { if (view.controls && p) setSelected(p); };
  const map = <MapView vault={vault} version={version} target={target} selected={selected} match={null} filterMode="hide" layers={LAYERS} links={LINKS} focus={null}
    cursor={cursor} windowDays={null} onSelect={onOpen} onMove={refuse} onCreateAt={noop} onDrill={noop} onPlace={noop} onReady={setHandle} toolActive />;
  const overlay = <MapEditor vault={vault} version={version} handle={handle} space={target.space} info={mapInfo} cursor={cursor} match={null} filterMode="hide"
    layers={LAYERS} selected={selected} onSelect={onOpen} run={refuse} tool={{ kind: "none" }} setTool={noop} viewOnly onStatus={noop} onChecks={noop} checks={0} />;
  const date = cursor === null ? "" : vault.calendars.format(Math.floor(cursor));

  return (
    <div className="app player-app" data-testid="player-app">
      <header className="toolbar player-head">
        <strong>{(mode === "board" && view.board ? vault.get(view.board)?.title : undefined) ?? mapInfo?.title ?? vault.maps(space)[0]?.title ?? "The world"}</strong>
        {date && <span className="player-date" data-testid="player-date">{date}</span>}
        <div className="spacer" />
        <span className="muted">Players' view{view.lensLabel ? ` · ${view.lensLabel}` : ""}</span>
      </header>
      <main className={"panes player-panes" + (selected ? " with-note" : "")}>
        <div className={"center-pane player-center" + (view.controls ? "" : " locked")}>
          {mode === "battle" && view.battle && vault.get(view.battle.path)
            ? <BattleView key={view.battle.path} vault={vault} version={version} path={view.battle.path} handle={handle} map={map} overlay={overlay} run={refuse}
                viewer={{ T: view.battle.T }} onClose={noop} onOpen={onOpen} onOpenBattle={noop} onWorldTime={noop} onStatus={noop} onSpace={noop} />
            : mode === "board" && view.board && vault.get(view.board)
              ? <BoardView key={view.board} viewer vault={vault} version={version} cursor={cursor} boardPath={view.board} local={NO_LOCAL} onLocal={noop} match={null} selected={selected} onSelect={onOpen} run={refuse} />
            : mode === "timeline"
              ? <div className="timeline-col"><Timeline vault={vault} version={version} cursor={cursor} onCursor={noop} match={null} selected={selected} onSelect={onOpen} run={refuse} onCreate={noop} onNewSession={noop} /></div>
              : <div className="map-col"><div className="map-pane">{map}{overlay}
                  <InlinePlayback vault={vault} version={version} handle={handle} space={target.space} cursor={cursor} player onOpenBattle={noop} /></div></div>}
          {!view.controls && <div className="player-lock" aria-hidden />}
        </div>
        {selected && <ReadNote vault={vault} path={selected} cursor={cursor} onOpen={onOpen} onClose={() => setSelected(null)} />}
      </main>
    </div>
  );
}
