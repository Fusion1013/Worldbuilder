// Board layouts off the main thread (RELATIONS.md §6.1): one message in, one result out.
import { runLayout, type LayoutGraph, type LayoutOptions } from "@worldbuilder/core";

self.onmessage = (e: MessageEvent<{ id: number; g: LayoutGraph; o: LayoutOptions }>) => {
  const { id, g, o } = e.data;
  try { (self as unknown as Worker).postMessage({ id, result: runLayout(g, o) }); }
  catch (err) { (self as unknown as Worker).postMessage({ id, error: err instanceof Error ? err.message : String(err) }); }
};
