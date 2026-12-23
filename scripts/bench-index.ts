/** Cold-index timing: node scripts/bench-index.ts <vault folder>  (make one with make-sample-vault.mjs --stress) */
import { Vault } from "../packages/core/src/vault.ts";
import { unfinishedNotes } from "../packages/core/src/workbench/unfinished.ts";
import { wantedNotes } from "../packages/core/src/workbench/wanted.ts";
import { suggestions } from "../packages/core/src/prose/suggest.ts";
import { monthPage } from "../packages/core/src/almanac/month.ts";
import { compileWhen, nextWhen } from "../packages/core/src/almanac/when.ts";
import { zoneIndex } from "../packages/core/src/locality.ts";
import { NodeFileService } from "../packages/core/src/node-file-service.ts";
const root = process.argv[2];
for (let run = 0; run < 3; run++) {
  const v = new Vault(new NodeFileService(root));
  const r = await v.load();
  const t0 = performance.now();
  const placed = v.placed("world").length;
  const t1 = performance.now();
  const bl = v.backlinks("Folder 0/Note 1.md").length;
  const t2 = performance.now();
  console.log(`run ${run + 1}: ${r.notes} notes in ${Math.round(r.ms)} ms; placed=${placed} (${(t1 - t0).toFixed(1)} ms); backlinks first call ${(t2 - t1).toFixed(1)} ms (${bl}); heap ${Math.round(process.memoryUsage().heapUsed / 1e6)} MB`);
  const t3 = performance.now();
  wantedNotes(v); unfinishedNotes(v);
  const t4 = performance.now();
  wantedNotes(v); unfinishedNotes(v);
  console.log(`  workbench: first ${(t4 - t3).toFixed(1)} ms, again ${(performance.now() - t4).toFixed(1)} ms`);
  const t5 = performance.now();
  const facts = suggestions(v).length;
  const t6 = performance.now();
  console.log(`  from text: ${facts} facts, first ${(t6 - t5).toFixed(1)} ms`);
  const t7 = performance.now(), mid = v.calendars.default.fromWorld(v.present() ?? 0);
  monthPage(v, mid.year, mid.month);
  const t8 = performance.now();
  const q = compileWhen("day = 99", v);   // never holds, so all 5,000 years are tried
  if (q.ok) nextWhen(q, 0);
  // an echo of the whole world, with everything on it, against the world itself
  v.config.spaces.mirror = { name: "mirror", echoOf: "world", echoKeeps: ["city", "town", "village", "ruin", "landmark", "fortress"] };
  const open = (space: string, k: number) => { const at = performance.now(); v.placedAt(space, k); v.shapesIn(space, k); v.placed(space); zoneIndex(v, space, k); return performance.now() - at; };
  const took: Record<string, number[]> = { world: [], mirror: [] };
  for (let k = 0; k < 300; k++) for (const s of k % 2 ? ["world", "mirror"] : ["mirror", "world"]) { const ms = open(s, k); if (k >= 50) took[s].push(ms); }   // in turns, after a warm-up
  const [w, m] = ["world", "mirror"].map((s) => took[s].sort((a, b) => a - b)[took[s].length >> 1]);
  if (v.placed("mirror").length !== placed) throw new Error("the echo should show every place");
  console.log(`  opening the world ${w.toFixed(1)} ms, an echo of it ${m.toFixed(1)} ms (${(m / w).toFixed(2)}x)`);
  console.log(`  almanac: a month ${(t8 - t7).toFixed(1)} ms, a 5,000-year search ${(performance.now() - t8).toFixed(1)} ms`);
}
