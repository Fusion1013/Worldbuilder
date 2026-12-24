// The platform side of pop-out windows (DOCKING.md §8.2): the screens a pop-out may go on, closing a
// pop-out's native window, and the main window closing. In Tauri a pop-out is a real window labelled
// `main-created-N` (made in src-tauri/src/lib.rs, `open_main_window`), sharing this JavaScript context.
import { isTauri } from "../platform.ts";
import type { Box } from "./layouts.ts";

/** The work areas of the screens, in CSS pixels; empty when they can't be known (a plain browser). */
export async function getScreens(): Promise<Box[]> {
  if (!isTauri()) return [];
  try {
    const { availableMonitors, primaryMonitor } = await import("@tauri-apps/api/window");
    const [all, primary] = await Promise.all([availableMonitors(), primaryMonitor()]);
    // Tauri gives physical pixels; one scale for all screens keeps them side by side as they are
    // (each screen's own scale would open gaps and overlaps). With mixed scaling this is approximate,
    // which is enough to tell whether a window is on a screen.
    const k = window.devicePixelRatio || 1;
    const box = (m: (typeof all)[number]): Box => {
      const a = m.workArea ?? { position: m.position, size: m.size };
      return { left: a.position.x / k, top: a.position.y / k, width: a.size.width / k, height: a.size.height / k };
    };
    const first = all.findIndex((m) => primary && m.name === primary.name && m.position.x === primary.position.x && m.position.y === primary.position.y);
    const sorted = first > 0 ? [all[first], ...all.filter((_, i) => i !== first)] : all;
    return sorted.map(box);
  } catch {
    return [];
  }
}

/**
 * A pop-out's box as it may be asked of the webview. WebView2 hands a new window's left and top to
 * Tauri as unsigned numbers, so a negative one (a screen left of or above the main one, or a tab let go
 * past the top-left corner) wraps to about 4.29 billion and Tauri's window placement aborts the app
 * (tao `position_on_monitor`, an add overflow). In Tauri the window opens at 0 or more and is moved
 * to the wanted place afterwards (`moveWindow`).
 */
export const openableBox = (b: Box): Box => (isTauri() ? { ...b, left: Math.max(0, b.left), top: Math.max(0, b.top) } : b);

/** Move a pop-out's window so its frame's top left is at a point on the screen (CSS pixels). Tauri only. */
export async function moveWindow(w: Window, left: number, top: number) {
  const label = labelOf(w);
  if (!isTauri() || !label?.startsWith("main-created")) return;
  try {
    const [{ getAllWebviewWindows }, { LogicalPosition }] = await Promise.all([import("@tauri-apps/api/webviewWindow"), import("@tauri-apps/api/dpi")]);
    await (await getAllWebviewWindows()).find((x) => x.label === label)?.setPosition(new LogicalPosition(left, top));
  } catch { /* gone, or not allowed: it stays where it opened */ }
}

/** The Tauri label of a pop-out's window, from the script Tauri puts in every webview it makes. */
const labelOf = (w: Window): string | undefined => {
  try { return (w as unknown as { __TAURI_INTERNALS__?: { metadata?: { currentWindow?: { label?: string } } } }).__TAURI_INTERNALS__?.metadata?.currentWindow?.label; } catch { return undefined; }
};

/**
 * Close a pop-out's window. In a desktop webview `window.close()` from the opener may do nothing, so
 * Tauri is told too, by the window's label. Only pop-outs (`main-created-*`), never the main or player window.
 */
export async function closeWindow(w: Window) {
  const label = labelOf(w);
  try { w.close(); } catch { /* gone */ }
  if (!isTauri() || !label?.startsWith("main-created")) return;
  try {
    const { getAllWebviewWindows } = await import("@tauri-apps/api/webviewWindow");
    await (await getAllWebviewWindows()).find((x) => x.label === label)?.close();
  } catch { /* already gone */ }
}

/** Close every pop-out window Tauri has open, whether dockview still knows it or not (at start: left from a reload). */
export async function closeAllPopoutWindows(known: Window[]) {
  known.forEach((w) => { try { w.close(); } catch { /* gone */ } });
  if (!isTauri()) return;
  try {
    const { getAllWebviewWindows } = await import("@tauri-apps/api/webviewWindow");
    const left = async () => (await getAllWebviewWindows()).filter((x) => x.label.startsWith("main-created"));
    for (const x of await left()) await x.close();
    // a new pop-out may get the same label, so wait until these are really gone (at most 2 s)
    for (let i = 0; i < 20 && (await left()).length; i++) await new Promise((r) => setTimeout(r, 100));
  } catch { /* nothing open */ }
}

/**
 * Run `before` when the user closes the main window (Tauri's close request), then let it close.
 * A reload or a browser tab closing is `beforeunload`, which the dock listens to itself, ahead of
 * dockview's own listener. Returns a function that stops listening.
 */
export function onMainWindowCloseRequested(before: () => Promise<void> | void): () => void {
  if (!isTauri()) return () => {};
  let stop: (() => void) | undefined, stopped = false;
  void import("@tauri-apps/api/window").then(async ({ getCurrentWindow }) => {
    const w = getCurrentWindow();
    if (w.label !== "main") return;
    const un = await w.onCloseRequested(async () => { await before(); });
    if (stopped) un(); else stop = un;
  });
  return () => { stopped = true; stop?.(); };
}

/**
 * How far a pop-out's outer frame sits from what `screenX`/`screenY` report. Tauri opens a window with
 * its frame at the left and top it was given, while in WebView2 `screenX`/`screenY` give the content's
 * place, which dockview saves; without this every restart moves a pop-out down by its title bar.
 * Zero outside Tauri.
 */
export async function frameOffset(w: Window): Promise<{ dx: number; dy: number }> {
  const label = labelOf(w);
  if (!isTauri() || !label) return { dx: 0, dy: 0 };
  try {
    const { getAllWebviewWindows } = await import("@tauri-apps/api/webviewWindow");
    const tw = (await getAllWebviewWindows()).find((x) => x.label === label);
    if (!tw) return { dx: 0, dy: 0 };
    const [pos, scale] = await Promise.all([tw.outerPosition(), tw.scaleFactor()]);
    return { dx: Math.round(pos.x / scale - w.screenX), dy: Math.round(pos.y / scale - w.screenY) };
  } catch {
    return { dx: 0, dy: 0 };
  }
}
