/** Cold-index timing: node scripts/bench-index.ts <vault folder>  (make one with make-sample-vault.mjs --stress) */
import { Vault } from "../packages/core/src/vault.ts";
import { unfinishedNotes } from "../packages/core/src/workbench/unfinished.ts";
import { wantedNotes } from "../packages/core/src/workbench/wanted.ts";
import { suggestions } from "../packages/core/src/prose/suggest.ts";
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
}
