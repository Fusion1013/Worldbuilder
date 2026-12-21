// Listeners on every window of the app (DOCKING.md §8.2, Phase 11d). A pop-out is a child window that
// shares this JavaScript context, but its events never reach the main window's `window` or `document`.
// Shortcuts and drags that listen there use `winOn`/`docOn` instead: the listener goes on each open
// window, pop-outs opened later included, so `e.target` and `preventDefault` stay right.

type Target = "window" | "document";
type Opts = boolean | AddEventListenerOptions | undefined;
interface Entry { target: Target; type: string; fn: EventListener; opts: Opts }

const entries: Entry[] = [];
const extra = new Set<Window>();
const each = (f: (w: Window) => void) => { f(window); extra.forEach(f); };
const on = (w: Window, e: Entry) => (e.target === "window" ? w : w.document).addEventListener(e.type, e.fn, e.opts);
const off = (w: Window, e: Entry) => { try { (e.target === "window" ? w : w.document).removeEventListener(e.type, e.fn, e.opts); } catch { /* window gone */ } };
const sameCapture = (a: Opts, b: Opts) => (typeof a === "object" ? !!a.capture : !!a) === (typeof b === "object" ? !!b.capture : !!b);

function add(target: Target, type: string, fn: EventListener, opts?: Opts) {
  if (entries.some((e) => e.target === target && e.type === type && e.fn === fn && sameCapture(e.opts, opts))) return;
  const e = { target, type, fn, opts };
  entries.push(e);
  each((w) => on(w, e));
}
function remove(target: Target, type: string, fn: EventListener, opts?: Opts) {
  const i = entries.findIndex((e) => e.target === target && e.type === type && e.fn === fn && sameCapture(e.opts, opts));
  if (i < 0) return;
  const [e] = entries.splice(i, 1);
  each((w) => off(w, e));
}

/** `window.addEventListener`, on every window. */
export function winOn<K extends keyof WindowEventMap>(type: K, fn: (e: WindowEventMap[K]) => void, opts?: Opts): void;
export function winOn(type: string, fn: (e: Event) => void, opts?: Opts) { add("window", type, fn as EventListener, opts); }
export function winOff<K extends keyof WindowEventMap>(type: K, fn: (e: WindowEventMap[K]) => void, opts?: Opts): void;
export function winOff(type: string, fn: (e: Event) => void, opts?: Opts) { remove("window", type, fn as EventListener, opts); }
/** `document.addEventListener`, on every window's document. */
export function docOn<K extends keyof DocumentEventMap>(type: K, fn: (e: DocumentEventMap[K]) => void, opts?: Opts): void;
export function docOn(type: string, fn: (e: Event) => void, opts?: Opts) { add("document", type, fn as EventListener, opts); }
export function docOff<K extends keyof DocumentEventMap>(type: K, fn: (e: DocumentEventMap[K]) => void, opts?: Opts): void;
export function docOff(type: string, fn: (e: Event) => void, opts?: Opts) { remove("document", type, fn as EventListener, opts); }

/** A pop-out opened: give it every listener. */
export function addAppWindow(w: Window) {
  if (w === window || extra.has(w)) return;
  extra.add(w);
  entries.forEach((e) => on(w, e));
}
/** A pop-out is closing. */
export function removeAppWindow(w: Window) {
  if (!extra.delete(w)) return;
  entries.forEach((e) => off(w, e));
}
/** The main window and the open pop-outs. */
export const appWindows = (): Window[] => [window, ...extra];
