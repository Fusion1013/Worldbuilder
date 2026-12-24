// Battle: a history note's scenario on its map, in place of the centre.
import { memo } from "react";
import { BattleView } from "../../battle/BattleView.tsx";
import { MapEditor } from "../../MapEditor.tsx";
import { MapView } from "../../MapView.tsx";
import { useWs } from "../store.ts";

export const BattlePanel = memo(function BattlePanel() {
  const { battleAlone, setBattleAlone, battleHandle, setBattleHandle, battle, closeBattle, filter, firstMapOf, focus, goSpace, info, layers, links, mapCursor, mapHandle, mapInfo, match, onBattleT, onMove, onPlace, openBattle, openNote, run, selected, setChecksOpen, setMapCursor, setMapHandle, setSelected, setStatus, setTool, setWhere, sketchSel, space, target, tool, vault, version, windowDays } = useWs();
  if (!battle) return null;   // opened only while a battle is open
  return (
    <BattleView key={battle.path + battle.nonce} vault={vault} version={version} path={battle.path} handle={battleHandle} run={run} atWorld={battle.atWorld}
      map={<MapView vault={vault} version={version} target={target} selected={selected} match={match} filterMode={filter.mode} layers={layers} links={links} focus={focus}
        cursor={mapCursor} windowDays={windowDays} onSelect={setSelected} onMove={onMove} onCreateAt={() => {}} onDrill={goSpace} onPlace={onPlace}
        onReady={setBattleHandle} toolActive />}
      overlay={<MapEditor sketch={sketchSel} vault={vault} version={version} handle={battleHandle} space={space} info={mapInfo} cursor={mapCursor} match={match} filterMode={filter.mode}
        layers={layers} selected={selected} onSelect={setSelected} run={run} tool={{ kind: "none" }} setTool={() => {}} viewOnly
        onStatus={(text, kind) => setStatus({ text, kind: kind ?? "info" })} onChecks={() => setChecksOpen(true)} checks={0} />}
      alone={battleAlone} onAlone={setBattleAlone} onClose={closeBattle} onOpen={(p) => { closeBattle(); openNote(p); }} onOpenBattle={openBattle}
      onWorldTime={setMapCursor} onT={onBattleT} onStatus={(text, kind) => setStatus({ text, kind: kind ?? "info" })}
      onSpace={(sp) => setWhere({ space: sp, mapPath: firstMapOf(sp) })} />
  );
});
