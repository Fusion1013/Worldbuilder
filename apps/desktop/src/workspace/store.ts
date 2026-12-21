// The workspace store (DOCKING.md §5.1): what more than one panel needs, readable from any panel,
// in any window, without props. The Workspace component owns the state (useWorkspaceModel) and
// publishes each render's snapshot here; panels subscribe with selectors.
import { createContext, useContext, useRef, useSyncExternalStore } from "react";
import type { Ws } from "./model.ts";

export interface WorkspaceStore {
  getState(): Ws;
  /** Called by the Workspace after each render; panels never set it. */
  publish(ws: Ws): void;
  subscribe(f: () => void): () => void;
}

export function createWorkspaceStore(initial: Ws): WorkspaceStore {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    getState: () => state,
    publish(ws) { if (ws === state) return; state = ws; for (const f of [...listeners]) f(); },
    subscribe(f) { listeners.add(f); return () => { listeners.delete(f); }; },
  };
}

export const WorkspaceContext = createContext<WorkspaceStore | null>(null);

export function useWorkspaceStore(): WorkspaceStore {
  const s = useContext(WorkspaceContext);
  if (!s) throw new Error("useWs outside a Workspace");
  return s;
}

function shallowEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b || Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => Object.is((a as any)[k], (b as any)[k]));
}

/**
 * Read the workspace. With no selector, the whole snapshot (the panel re-renders on every change);
 * with one, only when the selected value changes (compared shallowly, so `(w) => ({ a: w.a, b: w.b })` is fine).
 */
export function useWs(): Ws;
export function useWs<T>(select: (ws: Ws) => T): T;
export function useWs<T>(select?: (ws: Ws) => T): Ws | T {
  const store = useWorkspaceStore();
  const last = useRef<{ snap: Ws; value: T } | null>(null);
  const get = () => {
    const snap = store.getState();
    if (!select) return snap;
    const prev = last.current;
    if (prev && prev.snap === snap) return prev.value;
    const value = select(snap);
    last.current = { snap, value: prev && shallowEqual(prev.value, value) ? prev.value : value };
    return last.current.value;
  };
  return useSyncExternalStore(store.subscribe, get);
}
