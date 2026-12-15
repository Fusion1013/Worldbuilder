/**
 * Step 7 of the Avasar conversion (docs/AVASAR-CONVERSION.md): queries and hubs.
 * Run through `node scripts/convert-avasar.mjs queries`. Dry run unless `apply`.
 *
 * - DataviewJS blocks that only show this note's own properties become plain Dataview (DQL),
 *   which both Obsidian and Worldbuilder render.
 * - DQL that reads `type` as a species (now the Worldbuilder type) reads `species`.
 * - `home = "CITY NAME"` template placeholders mean this page.
 * Other DataviewJS is left as it is and listed. Only text inside the code fences changes.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

const SKIP_DIRS = new Set(["Templates", "00 - Sources", "_worldbuilder"]);
const SELF = "WHERE file.path = this.file.path";

/** [name, pattern over the block's code (line endings normalized), replacement DQL or a function of the match]. */
export const JS_RULES = [
  ["description", /^var p = dv\.current\(\);?\s*dv\.(?:span|paragraph)\(p\.description\);?\s*$/,
    `LIST WITHOUT ID description\n${SELF}`],
  ["plane summary", /^var p = dv\.current\(\);?\s*dv\.paragraph\("\*\*Attuned God:\*\* " \+ p\.attuned_god\);?\s*dv\.paragraph\("\*\*Celestial Body:\*\* " \+ p\.celestial_body\);?\s*dv\.paragraph\("\*\*Alternative Names:\*\* " \+ p\.aliases\);?\s*$/,
    `TABLE WITHOUT ID attuned_god AS "Attuned God", celestial_body AS "Celestial Body", aliases AS "Alternative Names"\n${SELF}`],
];
const DQL_RULES = [
  ["species, not type", /\bWHERE type = (\[\[[^\]]+\]\])/g, "WHERE species = $1"],
  ["home placeholder", /\bhome = "(CITY NAME|[^"]*)"/g, "home = this.file.link"],
];

function* walk(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith(".") || SKIP_DIRS.has(e.name)) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else if (e.name.endsWith(".md")) yield p;
  }
}

export async function runQueries({ vault, apply, report }) {
  const changes = [], kept = [], writes = [];
  for (const abs of walk(vault)) {
    const rel = relative(vault, abs).replace(/\\/g, "/");
    const orig = readFileSync(abs, "utf8");
    const nl = orig.includes("\r\n") ? "\r\n" : "\n";
    const text = orig.replace(/```(dataviewjs|dataview)(\r?\n)([\s\S]*?)```/g, (all, lang, eol, code) => {
      const c = code.replace(/\r\n/g, "\n");
      if (lang === "dataviewjs") {
        for (const [name, re, dql] of JS_RULES) {
          if (re.test(c.trim())) {
            changes.push({ rel, name, before: c.trim(), after: dql });
            return "```dataview" + eol + dql.replace(/\n/g, nl) + nl + "```";
          }
        }
        kept.push({ rel, code: c.trim() });
        return all;
      }
      let n = code;
      for (const [name, re, to] of DQL_RULES) {
        const m = n.replace(re, to);
        if (m !== n) { changes.push({ rel, name, before: n.trim(), after: m.trim() }); n = m; }
      }
      return "```" + lang + eol + n + "```";
    });
    if (text !== orig) writes.push({ abs, text });
  }

  if (apply) {
    for (const w of writes) writeFileSync(w.abs, w.text);
    console.log(`queries: wrote ${writes.length} files (${changes.length} blocks)`);
    return 0;
  }
  const count = new Map(); for (const c of changes) count.set(c.name, (count.get(c.name) ?? 0) + 1);
  const L = ["# Avasar step 7 (queries and hubs) — dry run", "",
    `${writes.length} files would change, ${changes.length} query blocks. ${kept.length} DataviewJS blocks are left as they are. Nothing was written.`, "",
    "| Change | Blocks |", "|---|---|", ...[...count].map(([k, v]) => `| ${k} | ${v} |`), "",
    `## DataviewJS left as it is (${kept.length})`, ""];
  for (const k of kept) L.push(`\`${k.rel}\``, "", "```js", k.code, "```", "");
  L.push("## Every change", "");
  for (const c of changes) L.push(`\`${c.rel}\` — ${c.name}`, "", "```diff", ...c.before.split("\n").map((x) => "- " + x), ...c.after.split("\n").map((x) => "+ " + x), "```", "");
  if (report) { writeFileSync(report, L.join("\n") + "\n"); console.log(`report: ${report}`); }
  console.log(`queries (dry run): ${writes.length} files, ${changes.length} blocks (${[...count].map(([k, v]) => `${k} ${v}`).join(", ")}), ${kept.length} JS kept`);
  return 0;
}
