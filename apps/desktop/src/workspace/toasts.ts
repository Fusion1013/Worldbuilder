// Short messages in the corner of the window (UX review 2 §2.4): what was done, with Undo when it was an
// edit, for a few seconds; errors until they are dismissed. A plain store, so nothing is lost when two
// messages come in one go (an edit, then what to do next: they become one message that keeps its Undo).
import { useSyncExternalStore } from "react";
import { appWindows } from "./windows.ts";

export interface Message { text: string; kind: "info" | "error"; /** The undo step this message is about. */ undo?: string; /** What could be done next about it: "Also move its 4 parts". */ actions?: { label: string; run: () => void }[] }
export interface Toast extends Message { id: number; at: number; doc: Document }

/** How long a message that isn't an error stays. */
export const TOAST_MS = 5000;
/** With something to choose, there is time to read it. */
export const TOAST_ASK_MS = 12000;
/** A second message this soon after an edit is about the same edit. */
const SAME_MS = 400;
const MAX = 4;

let list: Toast[] = [], next = 1;
const listeners = new Set<() => void>();
const set = (l: Toast[]) => { list = l; for (const f of listeners) f(); };
const here = () => appWindows().find((w) => { try { return w.document.hasFocus(); } catch { return false; } })?.document ?? document;

export function dismissToast(id: number) { set(list.filter((t) => t.id !== id)); }
export function clearToasts() { if (list.length) set([]); }

/** Say something; null takes back what was only information. */
export function pushToast(m: Message | null, now = Date.now()) {
  if (!m) { set(list.filter((t) => t.kind === "error" || t.undo)); return; }
  if (m.kind === "error") { set([...list.filter((t) => t.text !== m.text), { ...m, id: next++, at: now, doc: here() }].slice(-MAX)); return; }
  const edit = list.find((t) => t.kind === "info" && t.undo && now - t.at < SAME_MS);
  // one message at a time says what was done: the newest
  set([...list.filter((t) => t.kind === "error"), { ...m, undo: m.undo ?? edit?.undo, ...((m.actions || edit?.actions) && { actions: [...(edit?.actions ?? []), ...(m.actions ?? [])] }), id: next++, at: now, doc: here() }].slice(-MAX));
}

const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
export const useToasts = () => useSyncExternalStore(subscribe, () => list);
export const toastList = () => list;
