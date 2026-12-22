/** A board in Map mode: its notes and relations on a map, at their anchors. */
import { useCallback, useMemo, useState } from "react";
import { type BoardData, type BoardSettings, type MapInfo, type Mutation, type NoteRecord, type Vault } from "@worldbuilder/core";
import { type LayerState, type LinkSettings, MapView } from "../MapView.tsx";
import type { MapHandle } from "../mapcoords.ts";
import { MapRelations } from "./MapRelations.tsx";

const LAYERS: LayerState = { hidden: new Set(), opacity: {}, order: [], labels: true };
const LINKS: LinkSettings = { on: false, mode: "selected", hops: 1, body: false, properties: false, embeds: false };
const nothing = () => {};

/** The map a board is drawn on: the one it names, else the first map of the world's main space. */
export function boardMapInfo(vault: Vault, s: BoardSettings): MapInfo | undefined {
  const name = s.map?.replace(/^\[\[|\]\]$/g, "").split(/[|#]/)[0].trim();
  const path = name ? vault.resolve(name) : undefined;
  return vault.maps().find((m) => m.path === path) ?? vault.maps(vault.defaultSpace)[0] ?? vault.maps()[0];
}

export function BoardMap(p: { vault: Vault; version: number; settings: BoardSettings; data: BoardData; selected: string | null; onSelect: (path: string) => void; run: (label: string, ms: Mutation[]) => Promise<boolean>; onPlace?: (path: string, space: string, x: number, y: number) => void }) {
  const { vault, settings, data } = p;
  const info = useMemo(() => boardMapInfo(vault, settings), [vault, p.version, settings]);   // eslint-disable-line react-hooks/exhaustive-deps
  const target = useMemo(() => ({ space: info?.space ?? vault.defaultSpace, info }), [info, vault]);
  const [handle, setHandle] = useState<MapHandle | null>(null);
  // the board's places stay bright, the rest of the map is context
  const [key, setKey] = useState("");
  const onStacks = useCallback((paths: string[]) => setKey(paths.join("\n")), []);
  const match = useMemo(() => { const on = new Set(key.split("\n")); return (n: NoteRecord) => on.has(n.path); }, [key]);
  return (
    <div className="bv-map" data-testid="board-map">
      <MapView vault={vault} version={p.version} target={target} selected={p.selected} match={match} filterMode="dim" layers={LAYERS} links={LINKS} focus={null}
        cursor={data.at} windowDays={0} onSelect={p.onSelect} onMove={async () => false} onCreateAt={nothing} onDrill={nothing} onPlace={p.onPlace ?? nothing} onReady={setHandle}
        toolActive onMarkerDown={(path) => p.onSelect(path)} />
      <MapRelations vault={vault} version={p.version} handle={handle} space={target.space} data={data} selected={p.selected} mode="all" tint={settings.tint} bundle={settings.bundle} labels={settings.labels}
        onSelect={p.onSelect} run={p.onPlace && p.run} onPlace={p.onPlace} onStacks={onStacks} />
    </div>
  );
}
