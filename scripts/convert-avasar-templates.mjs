/**
 * Step 10 of the Avasar conversion (docs/AVASAR-CONVERSION.md): templates.
 * Run through `node scripts/convert-avasar.mjs templates`. Dry run unless `apply`.
 *
 * - Each note template in `Templates/Templates` gets `type:` and the keys the notes now use
 *   (`nation` → `region`, `date` → `fc-date`, `race` → `species`), plus `kind`/`rank` where the
 *   template stands for one. Templater syntax (`<% %>`) is left as it is.
 * - Its DataviewJS blocks get the same DQL replacements as the notes had in step 7.
 * - The type schemas name their template (`template:`), so the app's "new note" uses it.
 * - Templater's settings point at `Templates/Templates` (they named `PrivateDnD/Templates`, which isn't in this vault).
 * Snippet templates (infobox sidebars, sub/superscript, formatted image) have no frontmatter and are left alone.
 * Rerunning changes nothing.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { parseNote, planInsert, planDelete, planSet, applyEdit } from "../packages/core/src/frontmatter.ts";
import { JS_RULES } from "./convert-avasar-queries.mjs";

const T = "Templates/Templates/";
/** template file → [type, extra keys to set, keys to rename]. */
const TEMPLATES = {
  "Regions/City.md": ["city", {}, { nation: "region" }],
  "Regions/Nation.md": ["nation", {}, {}],
  "Creatures/Person.md": ["character", {}, { race: "species" }],
  "Creatures/Creature.md": ["species", {}, {}],
  "Creatures/Worldbeast.md": ["species", {}, {}],
  "Culture.md": ["culture", {}, {}],
  "Events/Event.md": ["event", {}, { date: "fc-date", nation: "region" }],
  "Materials/Metal.md": ["material", { kind: "metal" }, {}],
  "Materials/Crystal.md": ["material", { kind: "crystal" }, {}],
  "Materials/Gas.md": ["material", { kind: "gas" }, {}],
  "Materials/Plant.md": ["plant", {}, {}],
  "Materials/Material Property.md": ["material-property", {}, {}],
  "Pantheon/God.md": ["deity", { rank: "major" }, {}],
  "Plane.md": ["plane", {}, {}],
  "Session Note Shadows of Ohkyr.md": ["session", {}, {}],
};
/** type → the template new notes of that type start from (subtypes inherit: town uses City). */
const SCHEMA_TEMPLATE = {
  city: "Regions/City.md", nation: "Regions/Nation.md", character: "Creatures/Person.md", species: "Creatures/Creature.md",
  culture: "Culture.md", event: "Events/Event.md", material: "Materials/Metal.md", plant: "Materials/Plant.md",
  "material-property": "Materials/Material Property.md", deity: "Pantheon/God.md", plane: "Plane.md",
};

export async function runTemplates({ vault, apply, report }) {
  const writes = [], log = [];
  const edit = (rel, fn) => {
    const abs = join(vault, rel);
    if (!existsSync(abs)) { log.push(`${rel}: missing, skipped`); return; }
    const before = readFileSync(abs, "utf8");
    const what = [];
    const after = fn(before, what);
    if (after !== before) { writes.push({ abs, text: after }); log.push(`${rel}: ${what.join("; ")}`); }
  };

  for (const [file, [type, set, rename]] of Object.entries(TEMPLATES)) {
    edit(T + file, (text, what) => {
      let t = text;
      const P = () => parseNote(t);
      if (P().errors.length) { what.push("frontmatter error, skipped"); return text; }
      if (P().data.type === undefined) {
        // plain \n: applyEdit writes the note's own line ending
        const p = P(); t = applyEdit(t, p, { start: 0, end: 0, text: `type: ${type}\n` }).text;
        what.push(`type: ${type}`);
      }
      for (const [from, to] of Object.entries(rename)) {
        if (!(from in P().data) || to in P().data) continue;
        const p = P(); t = applyEdit(t, p, planInsert(p, to, "", from)).text;
        const q = P(); t = applyEdit(t, q, planDelete(q, from)).text;
        what.push(`${from} → ${to}`);
      }
      for (const [k, v] of Object.entries(set)) {
        if (k in P().data) continue;
        const p = P(); t = applyEdit(t, p, planInsert(p, k, v, "type")).text;
        what.push(`${k}: ${v}`);
      }
      // DataviewJS that only shows this note's own properties, as in step 7
      t = t.replace(/```dataviewjs(\r?\n)([\s\S]*?)```/g, (all, eol, code) => {
        const c = code.replace(/\r\n/g, "\n").trim();
        for (const [name, re, dql] of JS_RULES) if (re.test(c)) { what.push(`${name} DataviewJS → DQL`); return "```dataview" + eol + dql.replace(/\n/g, eol) + eol + "```"; }
        return all;
      });
      return t;
    });
  }

  for (const [type, file] of Object.entries(SCHEMA_TEMPLATE)) {
    edit(`_worldbuilder/types/${type}.yaml`, (text, what) => {
      const nl = text.includes("\r\n") ? "\r\n" : "\n";
      const line = `template: "${T}${file}"`;
      if (text.includes(line)) return text;
      what.push(line);
      if (/^template:.*$/m.test(text)) return text.replace(/^template:.*$/m, line);
      return /^color:.*$/m.test(text) ? text.replace(/^(color:.*)$/m, `$1${nl}${line}`) : text.replace(/^(name:.*)$/m, `$1${nl}${line}`);
    });
  }

  edit(".obsidian/plugins/templater-obsidian/data.json", (text, what) => {
    const out = text.split("PrivateDnD/Templates").join("Templates/Templates");
    if (out !== text) { JSON.parse(out); what.push("PrivateDnD/Templates → Templates/Templates (templates folder, scripts folder, hotkeys)"); }
    return out;
  });

  if (apply) {
    for (const w of writes) writeFileSync(w.abs, w.text);
    console.log(`templates: wrote ${writes.length} files`);
    return 0;
  }
  if (report) writeFileSync(report, ["# Avasar step 10 (templates) — dry run", "", ...log.map((l) => `- ${l}`), ""].join("\n"));
  console.log(`templates (dry run): ${writes.length} files`);
  for (const l of log) console.log("  " + l);
  return 0;
}
