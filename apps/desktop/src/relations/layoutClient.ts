/**
 * Runs board layouts and map line bundling in a web worker, so a big board doesn't freeze the
 * window. Where workers aren't available (or the worker fails), the work runs here instead: same
 * function, same result.
 */
import { bundleLines, runLayout, type LayoutGraph, type LayoutOptions, type LayoutResult, type XY } from "@worldbuilder/core";

type Waiting = { resolve: (r: any) => void; here: () => unknown };
let worker: Worker | null | undefined;
let seq = 0;
const waiting = new Map<number, Waiting>();

function fallBack() {
  worker = null;
  for (const [id, w] of waiting) { waiting.delete(id); w.resolve(w.here()); }
}

function start(): Worker | null {
  if (worker !== undefined) return worker;
  try {
    worker = new Worker(new URL("./layout.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e: MessageEvent<{ id: number; result?: unknown; error?: string }>) => {
      const w = waiting.get(e.data.id);
      if (!w) return;
      waiting.delete(e.data.id);
      w.resolve(e.data.result ?? w.here());
    };
    worker.onerror = () => fallBack();
  } catch { worker = null; }
  return worker;
}

function ask<T>(job: object, here: () => T): Promise<T> {
  const w = start();
  if (!w) return Promise.resolve(here());
  return new Promise((resolve) => {
    const id = ++seq;
    waiting.set(id, { resolve, here });
    w.postMessage({ id, ...job });
  });
}

export const layoutAsync = (g: LayoutGraph, o: LayoutOptions): Promise<LayoutResult> => ask({ g, o }, () => runLayout(g, o));
export const bundleAsync = (lines: { a: XY; b: XY }[]): Promise<(XY[] | null)[]> => ask({ lines }, () => bundleLines(lines));
