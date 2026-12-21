/**
 * Runs board layouts in a web worker, so a big board doesn't freeze the window. Where workers
 * aren't available (or the worker fails), the layout runs here instead: same function, same result.
 */
import { runLayout, type LayoutGraph, type LayoutOptions, type LayoutResult } from "@worldbuilder/core";

type Waiting = { resolve: (r: LayoutResult) => void; g: LayoutGraph; o: LayoutOptions };
let worker: Worker | null | undefined;
let seq = 0;
const waiting = new Map<number, Waiting>();

function fallBack() {
  worker = null;
  for (const [id, w] of waiting) { waiting.delete(id); w.resolve(runLayout(w.g, w.o)); }
}

function start(): Worker | null {
  if (worker !== undefined) return worker;
  try {
    worker = new Worker(new URL("./layout.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e: MessageEvent<{ id: number; result?: LayoutResult; error?: string }>) => {
      const w = waiting.get(e.data.id);
      if (!w) return;
      waiting.delete(e.data.id);
      w.resolve(e.data.result ?? runLayout(w.g, w.o));
    };
    worker.onerror = () => fallBack();
  } catch { worker = null; }
  return worker;
}

export function layoutAsync(g: LayoutGraph, o: LayoutOptions): Promise<LayoutResult> {
  const w = start();
  if (!w) return Promise.resolve(runLayout(g, o));
  return new Promise((resolve) => {
    const id = ++seq;
    waiting.set(id, { resolve, g, o });
    w.postMessage({ id, g, o });
  });
}
