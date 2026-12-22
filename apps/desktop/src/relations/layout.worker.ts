// Board layouts and map line bundling off the main thread (RELATIONS.md §6.1, §7.4): one message in, one result out.
import { bundleLines, runLayout, type LayoutGraph, type LayoutOptions, type XY } from "@worldbuilder/core";

type Job = { id: number; g: LayoutGraph; o: LayoutOptions } | { id: number; lines: { a: XY; b: XY }[] };

self.onmessage = (e: MessageEvent<Job>) => {
  const job = e.data;
  const reply = (m: object) => (self as unknown as Worker).postMessage({ id: job.id, ...m });
  try { reply({ result: "lines" in job ? bundleLines(job.lines) : runLayout(job.g, job.o) }); }
  catch (err) { reply({ error: err instanceof Error ? err.message : String(err) }); }
};
