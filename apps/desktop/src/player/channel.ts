/**
 * GM window <-> player window. The GM window sends files already redacted for players
 * (core secrets.ts) and what to show; the player window never sees the GM's vault.
 * Desktop: Tauri events between the two windows. Browser: a BroadcastChannel (same origin).
 */
import { isTauri } from "../platform.ts";

export interface PlayerViewState {
  mode: "map" | "timeline" | "battle" | "board";
  space: string;
  mapPath?: string;
  /** Map view (space coordinates) when following the GM's viewport. */
  center?: [number, number];
  zoom?: number;
  cursor: number | null;
  battle?: { path: string; T: number };
  /** The board note shown (mode `board`). */
  board?: string;
  /** Players can pan, zoom and open notes themselves. */
  controls: boolean;
  /** Shown in the player window's title bar: what players know ("as of Session 4"). */
  lensLabel: string;
}

export type GmMessage =
  | { type: "files"; full: boolean; set: [string, string][]; remove: string[]; assets: [string, string][] }
  | { type: "view"; view: PlayerViewState }
  | { type: "close" }
  /** The GM window started (or reloaded): an open player window should say hello. */
  | { type: "ready" };
export type PlayerMessage = { type: "hello" } | { type: "bye" };

const GM_TO_PLAYER = "wb-player-gm", PLAYER_TO_GM = "wb-player-pl";

export interface Channel<Out> { send(m: Out): void; close(): void }

function open<In, Out>(listenOn: string, sendOn: string, onMessage: (m: In) => void): Channel<Out> {
  if (isTauri()) {
    let un: (() => void) | null = null, closed = false;
    const ev = import("@tauri-apps/api/event");
    void ev.then((e) => e.listen<In>(listenOn, (x) => onMessage(x.payload))).then((u) => { if (closed) u(); else un = u; });
    return {
      send: (m) => { void ev.then((e) => e.emit(sendOn, m)); },
      close: () => { closed = true; un?.(); },
    };
  }
  const inC = new BroadcastChannel(listenOn), outC = new BroadcastChannel(sendOn);
  inC.onmessage = (e) => onMessage(e.data as In);
  return { send: (m) => outC.postMessage(m), close: () => { inC.close(); outC.close(); } };
}

export const gmChannel = (onMessage: (m: PlayerMessage) => void) => open<PlayerMessage, GmMessage>(PLAYER_TO_GM, GM_TO_PLAYER, onMessage);
export const playerChannel = (onMessage: (m: GmMessage) => void) => open<GmMessage, PlayerMessage>(GM_TO_PLAYER, PLAYER_TO_GM, onMessage);

/** Opens (or brings forward) the player window. */
export async function openPlayerWindow(): Promise<void> {
  if (isTauri()) {
    const { WebviewWindow } = await import("@tauri-apps/api/webviewWindow");
    const existing = await WebviewWindow.getByLabel("player");
    if (existing) { await existing.setFocus(); return; }
    const w = new WebviewWindow("player", { url: "index.html?player", title: "Worldbuilder: players' view", width: 1280, height: 800 });
    await new Promise<void>((res, rej) => { void w.once("tauri://created", () => res()); void w.once("tauri://error", (e) => rej(new Error(String(e.payload)))); });
    return;
  }
  const w = window.open(location.origin + location.pathname + "?player", "wb-player", "width=1280,height=800");
  if (!w) throw new Error("The browser blocked the window: allow pop-ups for this page.");
  w.focus();
}
