/**
 * How notes look on the map: colour, icon, size and zoom range per type, from the type schemas
 * (falling back to built-in colours), and icon images with per-world overrides.
 */
import type { NoteRecord, Vault } from "@worldbuilder/core";
import { BUILTIN_ICONS, builtinIconUrl, ICON_FOLDER, iconNameOf } from "./icons.ts";
import { typeColor } from "./util.ts";

export interface TypeStyle {
  color: string;
  icon?: string;
  /** Fixed radius, or a property to scale by ("population"). */
  size: number | { by: string };
  minZoom?: number;
  maxZoom?: number;
  labelZoom?: number;
}

const DEFAULT_TYPE_ICONS: Record<string, string> = {
  capital: "crown", city: "city", town: "house", village: "house", region: "flag", fortress: "castle", ruin: "ruin",
  landmark: "tower", dungeon: "skull", character: "person", faction: "banner", event: "star", battle: "swords", map: "map",
};

export function typeStyle(vault: Vault, type: string): TypeStyle {
  const s = vault.schemas.resolve(type);
  const size = s?.marker.size;
  let sz: TypeStyle["size"] = 7;
  if (typeof size === "number" && size > 0) sz = Math.min(size, 30);
  else if (typeof size === "string") { const m = /^by\s+(\S+)/.exec(size.trim()); if (m) sz = { by: m[1] }; }
  return {
    color: s?.color ?? typeColor(type),
    icon: s?.marker.icon ?? s?.icon ?? DEFAULT_TYPE_ICONS[type],
    size: sz, minZoom: s?.marker.minZoom, maxZoom: s?.marker.maxZoom, labelZoom: s?.label.showAtZoom,
  };
}

/** Colour for a type, schema first. Used by lists and badges outside the map too. */
export const colorOf = (vault: Vault, type: string) => vault.schemas.resolve(type)?.color ?? typeColor(type);

/** Radius in pixels for a note, scaling "by <property>" between 5 and 14 using the largest value on the map. */
export function radiusOf(st: TypeStyle, n: NoteRecord, maxBy: Map<string, number>): number {
  if (typeof st.size === "number") return st.size;
  const v = n.data[st.size.by];
  const max = maxBy.get(st.size.by) ?? 0;
  if (typeof v !== "number" || v <= 0 || max <= 0) return 6;
  return 5 + 9 * Math.sqrt(v / max);
}

export interface IconEntry { name: string; url: string; override?: string; builtin: boolean }

/** Icons available in this world: built-ins plus files in `_worldbuilder/assets/icons/`. */
export function iconEntries(vault: Vault): IconEntry[] {
  const out = new Map<string, IconEntry>();
  for (const name of Object.keys(BUILTIN_ICONS)) out.set(name, { name, url: builtinIconUrl(name)!, builtin: true });
  for (const path of vault.assetMtime.keys()) {
    if (!path.startsWith(ICON_FOLDER + "/") || !/\.(svg|png|webp|jpe?g)$/i.test(path)) continue;
    const name = iconNameOf(path);
    const prev = out.get(name);
    out.set(name, { name, url: vault.assetUrl(path), override: path, builtin: !!prev?.builtin });
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Loaded icon images for the canvas renderer. Images load asynchronously; `onLoad` fires so the
 * map can redraw. Entries are keyed by URL, so replacing an override (new mtime) loads it again.
 */
export class IconImages {
  private cache = new Map<string, HTMLImageElement>();
  private urls = new Map<string, string>();
  private onLoad: () => void;
  constructor(onLoad: () => void) { this.onLoad = onLoad; }

  /** Refresh name -> URL from the vault (call when assets change). */
  update(vault: Vault) {
    this.urls.clear();
    for (const e of iconEntries(vault)) this.urls.set(e.name, e.url);
  }

  get(name: string | undefined): HTMLImageElement | null {
    if (!name) return null;
    const url = this.urls.get(name) ?? this.urls.get("pin");
    if (!url) return null;
    let img = this.cache.get(url);
    if (!img) {
      img = new Image();
      img.decoding = "async";
      img.onload = () => this.onLoad();
      img.src = url;
      this.cache.set(url, img);
    }
    return img.complete && img.naturalWidth > 0 ? img : null;
  }
}
