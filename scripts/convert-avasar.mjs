#!/usr/bin/env node
/**
 * Converts the Avasar vault for Worldbuilder (docs/AVASAR-CONVERSION.md).
 *   node scripts/convert-avasar.mjs classify [VAULT] [--report FILE]   dry run: what `type` each note would get
 *   node scripts/convert-avasar.mjs classify [VAULT] --apply           write `type` into the notes
 *   node scripts/convert-avasar.mjs normalize [VAULT] [--report FILE]  dry run of step 5 (dates, links, fields from tags, queries)
 *   node scripts/convert-avasar.mjs normalize [VAULT] --apply          write step 5's changes
 *   node scripts/convert-avasar.mjs infobox [VAULT] [--report FILE]    dry run of step 6 (infobox rows into empty properties)
 *   node scripts/convert-avasar.mjs infobox [VAULT] --apply            write step 6's changes
 *   node scripts/convert-avasar.mjs queries [VAULT] [--report FILE]    dry run of step 7 (DataviewJS that shows own properties -> DQL)
 *   node scripts/convert-avasar.mjs queries [VAULT] --apply            write step 7's changes
 *   node scripts/convert-avasar.mjs secrets [VAULT] [--report FILE]    dry run of step 8 (secret folders, properties, notes, DM callout)
 *   node scripts/convert-avasar.mjs secrets [VAULT] --apply            write step 8's changes
 *   node scripts/convert-avasar.mjs maps [VAULT] [--report FILE]       dry run of step 9 (map notes, city spaces, coords)
 *   node scripts/convert-avasar.mjs maps [VAULT] --apply               write step 9's changes
 *   node scripts/convert-avasar.mjs templates [VAULT] [--report FILE]  dry run of step 10 (type and keys in templates, schema template:, Templater folder)
 *   node scripts/convert-avasar.mjs templates [VAULT] --apply          write step 10's changes
 * VAULT defaults to worlds/AvasarVault. Idempotent: rerunning changes nothing.
 */
import { readdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join, relative, dirname, basename, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseNote, applyEdit, joinNote } from "../packages/core/src/frontmatter.ts";

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const cmd = args[0];
const flag = (f) => args.includes(f);
const opt = (f) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : undefined; };
const positional = args.slice(1).filter((a, i, all) => !a.startsWith("--") && all[i - 1] !== "--report");
const vault = resolve(positional[0] ?? join(here, "..", "worlds", "AvasarVault"));

/** Folders that are not world content. */
const SKIP_DIRS = new Set(["Templates", "00 - Sources", "_worldbuilder"]);

// ---------- rules ----------

/** Per-note decisions that no tag or folder gets right. Key: file name without .md. */
const OVERRIDES = {
  "Elisus Overview": "continent",
  "Separi Overview": "continent",
  "Belleros Overview": "continent",
  // tagged `nation`, but it is an open plain with no state (Elisus Overview: "no permanent structures")
  "Storms Reach Overview": "region",
  "Silver Vein": "river",
  "Moonshadow Woods": "landmark",
  "The Wandering Hoards": "faction",
  "Mýkites Overview": "species",
  "Dragon Overview": "species",
  "Elementals": "species",
  "Knot Magic": "lore",
  "Sending Quills": "item",
  "Shadow Lantern": "item",
  "Holidays Overview": "lore",
  "Turochan Holidays": "lore",
  "Guild Masters": "note",
  "Islands": "note",
};

/** Tag rules, first match wins. Tags are compared lower-case; "a/b" also matches a rule for "a/". */
const TAG_RULES = [
  ["nation", ["nation"]],
  ["deity", ["god", "major_god", "minor_god", "demigod"]],
  ["war", ["war"]],
  ["lore", ["law"]],
  ["event", ["timeline_event", "world_event", "major_event", "city_founding", "nation_founding", "discovery"]],
  ["city", ["city", "city/"]],
  ["town", ["town"]],
  ["landmark", ["landmark", "mountain"]],
  ["faction", ["organization", "organization/", "noblehouse", "group"]],
  ["character", ["person", "person/", "major_person"]],
  ["plane", ["plane/"]],
  ["culture", ["culture/"]],
  ["species", ["creature", "worldbeast", "species/"]],
  ["plant", ["plant", "plant-family"]],
  ["material", ["metal", "planar_metal", "crystal", "gas"]],
  ["material-property", ["material_property"]],
  ["note", ["material_overview", "design_document"]],
  ["material", ["material"]],
  ["item", ["magic_item"]],
  ["language-group", ["language_group/"]],
  ["language", ["language", "language/"]],
  ["month", ["month"]],
  ["weekday", ["week_day"]],
];

/** Folder rules for notes no tag classifies, first match wins (tested against the note's folder). */
const FOLDER_RULES = [
  [/\/Cities$/, "city"],
  [/\/Towns$/, "town"],
  [/\/Landmarks$/, "landmark"],
  [/\/People(\/|$)/, "character"],
  [/\/(Organizations|Government)(\/|$)/, "faction"],
  [/^Pantheon\/Sects$/, "faction"],
  [/\/(Laws|Legends & Myths|Misc Lore|History)$/, "lore"],
  [/\/Timeline Events$/, "event"],
  [/^Cosmology\/(Inner|Transitive) Planes/, "plane"],
  [/^Cultures & Species\/./, "species"],
  [/^Environment\/Plants/, "plant"],
  [/^Environment\/(Metals|Crystals|Gases)/, "material"],
  [/^Materials\/Properties$/, "material-property"],
  [/^Languages\/./, "language"],
  [/^Pantheon\/(Major Gods|Minor Gods|Demigods)$/, "deity"],
  [/^History\/Calendar\/Months$/, "month"],
  [/^History\/Calendar\/Week Days$/, "weekday"],
];

const tagsOf = (data) => [].concat(data?.tags ?? [])
  .flatMap((t) => (typeof t === "string" ? t.split(",") : []))
  .map((t) => t.trim().toLowerCase()).filter(Boolean);

function tagType(tags) {
  for (const [type, keys] of TAG_RULES) {
    for (const k of keys) {
      if (k.endsWith("/") ? tags.some((t) => t.startsWith(k)) : tags.includes(k)) return { type, why: `tag ${tags.find((t) => (k.endsWith("/") ? t.startsWith(k) : t === k))}` };
    }
  }
  return null;
}

function classify(rel, data) {
  const name = basename(rel, ".md");
  const folder = dirname(rel).replace(/\\/g, "/");
  if (name in OVERRIDES) return { type: OVERRIDES[name], why: "override" };
  const t = tagType(tagsOf(data));
  if (t) return t;
  if (/ Overview$/.test(name) || folder === ".") return { type: "note", why: "overview or top-level page" };
  for (const [re, type] of FOLDER_RULES) if (re.test(folder)) return { type, why: `folder ${folder}` };
  return { type: "note", why: "no rule" };
}

/** Types whose tag-based choice disagrees with the folder's, worth a look. */
function folderType(rel) {
  const folder = dirname(rel).replace(/\\/g, "/");
  for (const [re, type] of FOLDER_RULES) if (re.test(folder)) return type;
  return undefined;
}

// ---------- walk ----------

function* notes(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith(".") || SKIP_DIRS.has(e.name)) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* notes(p);
    else if (e.name.endsWith(".md")) yield p;
  }
}

/** Put `type:` first in the frontmatter (or create frontmatter), keeping everything else byte for byte. */
function withType(text, type) {
  const p = parseNote(text);
  if (p.errors.length) throw new Error("frontmatter has errors: " + p.errors[0]);
  if (!p.split.hasFrontmatter) {
    const s = p.split;
    return joinNote({ ...s, hasFrontmatter: true, crlf: s.eol === "\r\n", open: "---" + s.eol, yaml: `type: ${type}\n`, close: "---" + s.eol });
  }
  if ("type" in p.data) {
    if (p.data.type === type) return text;
    throw new Error(`already has type "${p.data.type}"`);
  }
  return applyEdit(text, p, { start: 0, end: 0, text: `type: ${type}\n` }).text;
}

// ---------- commands ----------

if (!["classify", "normalize", "infobox", "queries", "secrets", "maps", "templates"].includes(cmd)) {
  console.error("usage: node scripts/convert-avasar.mjs classify|normalize|infobox|queries|secrets|maps|templates [VAULT] [--apply] [--report FILE]");
  process.exit(2);
}
if (!existsSync(join(vault, "_worldbuilder"))) { console.error(`${vault} has no _worldbuilder folder`); process.exit(1); }
if (cmd === "templates") {
  const { runTemplates } = await import("./convert-avasar-templates.mjs");
  process.exit(await runTemplates({ vault, apply: flag("--apply"), report: opt("--report") }));
}
if (cmd === "maps") {
  const { runMaps } = await import("./convert-avasar-maps.mjs");
  process.exit(await runMaps({ vault, apply: flag("--apply"), report: opt("--report") }));
}
if (cmd === "secrets") {
  const { runSecrets } = await import("./convert-avasar-secrets.mjs");
  process.exit(await runSecrets({ vault, apply: flag("--apply"), report: opt("--report") }));
}
if (cmd === "queries") {
  const { runQueries } = await import("./convert-avasar-queries.mjs");
  process.exit(await runQueries({ vault, apply: flag("--apply"), report: opt("--report") }));
}
if (cmd === "infobox") {
  const { runInfobox } = await import("./convert-avasar-infobox.mjs");
  process.exit(await runInfobox({ vault, apply: flag("--apply"), report: opt("--report") }));
}
if (cmd === "normalize") {
  const { runNormalize } = await import("./convert-avasar-normalize.mjs");
  process.exit(await runNormalize({ vault, apply: flag("--apply"), report: opt("--report") }));
}

const schemas = new Set(readdirSync(join(vault, "_worldbuilder", "types")).map((f) => f.replace(/\.yaml$/, "")));
const rows = [];
for (const abs of notes(vault)) {
  const rel = relative(vault, abs).replace(/\\/g, "/");
  const text = readFileSync(abs, "utf8");
  const p = parseNote(text);
  const c = classify(rel, p.data);
  const ft = folderType(rel);
  rows.push({
    rel, ...c, tags: tagsOf(p.data),
    error: p.errors[0],
    existing: p.data?.type,
    noFrontmatter: !p.split.hasFrontmatter,
    noSchema: c.type !== "note" && !schemas.has(c.type),
    disagrees: ft && c.why.startsWith("tag") && ft !== c.type ? ft : undefined,
  });
}

const byType = new Map();
for (const r of rows) byType.set(r.type, [...(byType.get(r.type) ?? []), r]);
const typed = rows.filter((r) => r.type !== "note");

if (flag("--apply")) {
  let changed = 0; const failed = [];
  for (const r of typed) {
    const abs = join(vault, r.rel);
    const text = readFileSync(abs, "utf8");
    try {
      const out = withType(text, r.type);
      if (out !== text) { writeFileSync(abs, out); changed++; }
    } catch (e) { failed.push(`${r.rel}: ${e.message}`); }
  }
  console.log(`typed ${changed} notes (${typed.length - changed - failed.length} already typed), ${failed.length} failed`);
  for (const f of failed) console.log("  " + f);
  process.exit(failed.length ? 1 : 0);
}

// dry run: report
const L = [];
L.push(`# Avasar classification — dry run`, ``);
L.push(`${rows.length} notes: ${typed.length} get a type, ${rows.length - typed.length} stay plain notes. Nothing was written.`, ``);
L.push(`Rules: an override by file name, else the first matching tag, else "Overview" pages and top-level pages stay notes, else the folder. See \`scripts/convert-avasar.mjs\`.`, ``);
const problems = rows.filter((r) => r.error || r.existing || r.noSchema);
L.push(`## Problems (${problems.length})`, ``);
if (!problems.length) L.push(`None: every planned type has a schema, no note has a \`type\` already, and all frontmatter parses.`, ``);
for (const r of problems) L.push(`- \`${r.rel}\`: ${r.error ? "frontmatter error: " + r.error : r.existing ? `already has type ${r.existing}` : `no schema for ${r.type}`}`);
const disagree = rows.filter((r) => r.disagrees);
L.push(``, `## Tag and folder disagree (${disagree.length})`, ``, `The tag won; the folder suggests otherwise.`, ``);
for (const r of disagree) L.push(`- \`${r.rel}\` → **${r.type}** (${r.why}); folder says ${r.disagrees}`);
L.push(``, `## Counts`, ``, `| Type | Notes | By tag | By folder | Override |`, `|---|---|---|---|---|`);
for (const [t, rs] of [...byType].sort((a, b) => b[1].length - a[1].length)) {
  L.push(`| ${t} | ${rs.length} | ${rs.filter((r) => r.why.startsWith("tag")).length} | ${rs.filter((r) => r.why.startsWith("folder")).length} | ${rs.filter((r) => r.why === "override").length} |`);
}
L.push(``, `## Every note`, ``);
for (const [t, rs] of [...byType].sort((a, b) => a[0].localeCompare(b[0]))) {
  L.push(`### ${t} (${rs.length})`, ``);
  for (const r of rs.sort((a, b) => a.rel.localeCompare(b.rel))) L.push(`- \`${r.rel}\` — ${r.why}${r.noFrontmatter ? " (no frontmatter yet)" : ""}`);
  L.push(``);
}
const report = L.join("\n");
const out = opt("--report");
if (out) { writeFileSync(out, report); console.log(`report: ${out}`); }
console.log(`${rows.length} notes, ${typed.length} typed, ${problems.length} problems, ${disagree.length} disagreements`);
console.log([...byType].sort((a, b) => b[1].length - a[1].length).map(([t, rs]) => `${t} ${rs.length}`).join(", "));
