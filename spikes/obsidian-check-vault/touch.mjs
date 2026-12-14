// Rewrites Places/Rewritten.md every 2 s for 30 s using Worldbuilder's write method:
// write a temp file next to it, then rename over the original (atomic replace).
import { writeFileSync, renameSync } from "node:fs";
import { fileURLToPath } from "node:url";
const file = fileURLToPath(new URL("./Places/Rewritten.md", import.meta.url));
let rev = 0;
const timer = setInterval(() => {
  rev++;
  const text = `---\ntype: city\nrev: ${rev}\n---\n# Rewritten\n\nKeep this note open in Obsidian while touch.mjs runs.\nWritten by touch.mjs, revision ${rev}.\n`;
  writeFileSync(file + ".wbtmp", text);
  renameSync(file + ".wbtmp", file);
  console.log(`wrote revision ${rev}`);
  if (rev >= 15) clearInterval(timer);
}, 2000);
