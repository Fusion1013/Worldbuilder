import { useEffect, useSyncExternalStore } from "react";
import type { Vault } from "@worldbuilder/core";

/** Re-render whenever the vault changes (local edits, external edits, undo). */
export function useVaultVersion(vault: Vault | null): number {
  return useSyncExternalStore(
    (cb) => { if (!vault) return () => {}; const un = vault.subscribe(cb); return () => { un(); }; },
    () => vault?.version ?? 0,
  );
}

const TYPE_COLORS: Record<string, string> = {
  capital: "#d1495b", city: "#edae49", town: "#e9c46a", village: "#a3b18a", region: "#66a182",
  fortress: "#8d99ae", ruin: "#9c6644", landmark: "#00798c", dungeon: "#6d597a", character: "#3d8bd9",
  faction: "#b56576", event: "#f4a261", battle: "#e63946", map: "#adb5bd", note: "#ced4da",
};

export function typeColor(type: string): string {
  if (TYPE_COLORS[type]) return TYPE_COLORS[type];
  let h = 0;
  for (const c of type) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return `hsl(${h % 360} 55% 60%)`;
}

/** Characters Obsidian doesn't allow (or that break links) in note names. */
export const BAD_NAME = /[\\/:*?"<>|#^[\]]/;

export function roundCoord(v: number, zoom: number): number {
  const d = zoom >= 3 ? 2 : zoom >= 0 ? 1 : 0;
  const f = 10 ** d;
  return Math.round(v * f) / f;
}

/** Close a dialog with Escape, wherever the focus is. */
export function useEscape(onClose: () => void) {
  useEffect(() => {
    const f = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  }, [onClose]);
}
