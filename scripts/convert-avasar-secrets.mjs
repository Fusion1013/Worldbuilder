/**
 * Step 8 of the Avasar conversion (docs/AVASAR-CONVERSION.md): secrets.
 * Run through `node scripts/convert-avasar.mjs secrets`. Dry run unless `apply`.
 *
 * A short, fixed list: the vault is a player-facing setting wiki and its GM material lives in
 * `Private/` (already a secret folder). Drafts stay visible (the answer to question 2).
 * - config: `Templates` and `01 - Resources` (author material) join `Private` as secret folders;
 *   `todo` and `editors` become secret properties.
 * - `TO-DO.md` and `Ideas.md` (author worklists) get `secret: true`.
 * - Plane of Madness's "DM Suggestion" section becomes a `> [!secret]` callout.
 * Rerunning changes nothing.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { parseNote, setProperty } from "../packages/core/src/frontmatter.ts";

const FOLDERS = ["Private", "Templates", "01 - Resources"];
const PROPS = ["todo", "editors"];
const SECRET_NOTES = ["TO-DO.md", "Ideas.md"];
const DM = { file: "Cosmology/Inner Planes/Plane of Madness.md", heading: "### DM Suggestion", title: "DM suggestion" };

export async function runSecrets({ vault, apply, report }) {
  const writes = [], log = [];
  const edit = (rel, fn, what) => {
    const abs = join(vault, rel);
    if (!existsSync(abs)) { log.push(`${rel}: missing, skipped`); return; }
    const before = readFileSync(abs, "utf8");
    const after = fn(before);
    if (after !== before) { writes.push({ abs, text: after }); log.push(`${rel}: ${what}`); }
  };

  // config.yaml: rewrite the secret-folders line, add secret-properties after it
  edit("_worldbuilder/config.yaml", (t) => {
    const nl = t.includes("\r\n") ? "\r\n" : "\n";
    const q = (s) => (/^[\w-]+$/.test(s) ? s : JSON.stringify(s));
    let out = t.replace(/^secret-folders:.*$/m, `secret-folders: [${FOLDERS.map(q).join(", ")}]`);
    if (!/^secret-properties:/m.test(out)) out = out.replace(/^(secret-folders:.*)$/m, `$1${nl}secret-properties: [${PROPS.join(", ")}]`);
    return out;
  }, `secret-folders [${FOLDERS.join(", ")}], secret-properties [${PROPS.join(", ")}]`);

  for (const rel of SECRET_NOTES) {
    edit(rel, (t) => (parseNote(t).data?.secret === true ? t : setProperty(t, "secret", true)), "secret: true");
  }

  // DM Suggestion: the heading and its paragraph(s) up to the next heading become a secret callout
  edit(DM.file, (t) => {
    const nl = t.includes("\r\n") ? "\r\n" : "\n";
    const lines = t.split(nl);
    const i = lines.indexOf(DM.heading);
    if (i < 0) return t;
    let j = i + 1;
    while (j < lines.length && !/^#{1,6} /.test(lines[j])) j++;
    while (j > i + 1 && lines[j - 1].trim() === "") j--;
    const body = lines.slice(i + 1, j).map((l) => (l.trim() ? "> " + l : ">"));
    return [...lines.slice(0, i), `> [!secret] ${DM.title}`, ...body, ...lines.slice(j)].join(nl);
  }, `"${DM.heading}" section → > [!secret] ${DM.title} callout`);

  if (apply) {
    for (const w of writes) writeFileSync(w.abs, w.text);
    console.log(`secrets: wrote ${writes.length} files`);
    return 0;
  }
  if (report) writeFileSync(report, ["# Avasar step 8 (secrets) — dry run", "", ...log.map((l) => `- ${l}`), ""].join("\n"));
  console.log(`secrets (dry run): ${writes.length} files`);
  for (const l of log) console.log("  " + l);
  return 0;
}
