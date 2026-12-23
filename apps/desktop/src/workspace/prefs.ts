// Small helpers the workspace shares: localStorage preferences, saved map layers, new-map defaults.
import type { MapInfo, Vault } from "@worldbuilder/core";
import type { LayerState, LinkSettings } from "../MapView.tsx";

export { RELATIONS_LAYER } from "../relations/layerState.ts";
export const DEFAULT_LINKS: LinkSettings = { on: false, mode: "selected", hops: 2, body: true, properties: true, embeds: false };

/** localStorage as JSON, never throwing. */
export const store = {
  get<T>(k: string, d: T): T { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k: string, v: unknown) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* full or disabled */ } },
};

export const layersKey = (root: string, map: string) => `wb.layers:${root}:${map}`;
export function loadLayers(root: string, map: string, info?: MapInfo, types: string[] = []): LayerState {
  const raw = store.get<{ hidden: string[]; opacity: Record<string, number>; order: string[]; labels: boolean; openOnly?: boolean; portalLinks?: boolean; noBleed?: boolean } | null>(layersKey(root, map), null);
  if (raw) return { hidden: new Set(raw.hidden), opacity: raw.opacity ?? {}, order: raw.order ?? [], labels: raw.labels ?? true, openOnly: raw.openOnly, portalLinks: raw.portalLinks, noBleed: raw.noBleed };
  // a map note's `layers` list names the types shown at first; "labels" switches names on
  const listed = info?.layers;
  return {
    hidden: new Set(listed ? types.filter((t) => !listed.includes(t)) : []),
    opacity: {}, order: [], labels: listed ? listed.includes("labels") || !listed.length : true,
  };
}

/** The frame a new map note starts with, until its image gives it a size. */
export const MAP_BOUNDS = [[0, 0], [1000, 1000]];

/** A space name for a new map, from its title, not used by the config or another map. */
export function newMapSpace(vault: Vault, title: string): string {
  const base = title.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "map";
  const taken = new Set([...Object.keys(vault.config.spaces), ...vault.maps().map((m) => m.space), vault.defaultSpace]);
  let name = base;
  for (let i = 2; taken.has(name); i++) name = `${base}-${i}`;
  return name;
}

/** An image's size in pixels, or null if it can't be loaded. */
export function imageSize(url: string): Promise<{ w: number; h: number } | null> {
  return new Promise((resolve) => {
    const im = new Image();
    im.onload = () => resolve(im.naturalWidth && im.naturalHeight ? { w: im.naturalWidth, h: im.naturalHeight } : null);
    im.onerror = () => resolve(null);
    im.src = url;
  });
}
