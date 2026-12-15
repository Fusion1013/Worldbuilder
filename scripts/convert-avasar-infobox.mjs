/**
 * Step 6 of the Avasar conversion (docs/AVASAR-CONVERSION.md): copy data from `> [!infobox]`
 * callouts into properties. Run through `node scripts/convert-avasar.mjs infobox`. Dry run unless `apply`.
 *
 * Only fills keys that are missing or empty; a value that differs from an existing property is
 * reported, never overwritten. Placeholders (`?`, `-`, `00`, `0 APC`, `N/A`) are skipped. The callout
 * itself is never edited. Rerunning changes nothing.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, basename } from "node:path";
import { parseNote, planSet, planInsert, applyEdit } from "../packages/core/src/frontmatter.ts";

const SKIP_DIRS = new Set(["Templates", "00 - Sources", "_worldbuilder"]);
const PLACEHOLDER = /^(\?.*|-|—|0+|0 APC|0 SAC|N\/A|NAME|DEMONYM)$/i;

/** Infobox row label -> [property, kind], per type. Kinds: text, link, links, list, number, enum, population, year, aliases. */
const PLACE = {
  "Aliases": ["aliases", "aliases"],
  "Region": ["region", "link"],
  "Size": ["size", "enum"],
  "Population": ["population", "population"],
  "Ruler": ["ruler", "link"],
  "Demonym": ["demonym", "text"],
  "Type": ["government", "text"],
  "Legislative": ["legislature", "text"],
  "Imports": ["imports", "text"],
  "Exports": ["exports", "text"],
  "Races": ["races", "text"],
  "Religions": ["religions", "text"],
};
const MAP = {
  city: PLACE,
  town: PLACE,
  nation: { ...PLACE, "Capital": ["capital", "link"], "Languages": ["languages", "links"], "Estimated Population": ["population", "population"] },
  faction: { "Aliases": ["aliases", "aliases"], "Base of Operations": ["base_of_operations", "link"], "Formed": ["fc-date", "year"], "Leaders": ["leaders", "links"], "Members": ["members", "number"] },
  plane: { "Aliases": ["aliases", "aliases"], "Attuned God": ["attuned_god", "link"], "Celestial Body": ["celestial_body", "link"] },
  item: { "Rarity": ["rarity", "text"] },
  species: { "Region": ["environment", "links"] },
};
const SIZES = ["thorp", "hamlet", "village", "small town", "town", "large town", "small city", "city", "large city", "metropolis"];

function* walk(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith(".") || SKIP_DIRS.has(e.name)) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else if (e.name.endsWith(".md")) yield p;
  }
}

/** Rows of the first infobox callout: [label, value], with table escapes (`\|`) undone. */
function infoboxRows(body) {
  const m = /^> ?\[!infobox[^\n]*\n((?:>.*(?:\n|$))*)/m.exec(body.replace(/\r/g, ""));
  if (!m) return null;
  const rows = [];
  for (const line of m[1].split("\n")) {
    const r = /^>\s*\|\s*\*\*(.+?)\*\*\s*\|\s*(.*?)\s*\|\s*$/.exec(line);
    if (r) rows.push([r[1].trim(), r[2].replace(/\\\|/g, "|").trim()]);
  }
  return rows;
}

const isLink = (s) => /^!?\[\[[^\]]+\]\]$/.test(s);
const splitList = (s) => s.split(/\s*,\s*/).map((x) => x.trim()).filter(Boolean);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const empty = (v) => v === undefined || v === null || v === "" || (Array.isArray(v) && v.every((x) => x === null || x === ""));
const linkTarget = (s) => /\[\[([^\]|#]+)/.exec(s)?.[1].trim().toLowerCase();
/** Every name a link answers to: its target, its heading, its display text. */
const linkNames = (s) => { const m = /\[\[([^\]|#]+)(?:#([^\]|]+))?(?:\|([^\]]+))?\]\]/.exec(String(s)); return m ? [m[1], m[2], m[3]].filter(Boolean).map((x) => x.replace(/\s*\(.*\)\s*$/, "").trim().toLowerCase()) : []; };
const sameLink = (a, b) => typeof a === "string" && typeof b === "string" && linkNames(b).some((n) => linkNames(a).includes(n));

export async function runInfobox({ vault, apply, report }) {
  const files = [...walk(vault)];
  const titles = new Map();
  for (const abs of files) titles.set(basename(abs, ".md").toLowerCase(), basename(abs, ".md"));
  for (const abs of files) for (const a of [].concat(parseNote(readFileSync(abs, "utf8")).data?.aliases ?? [])) if (typeof a === "string" && !titles.has(a.toLowerCase())) titles.set(a.toLowerCase(), basename(abs, ".md"));

  const log = [], differs = [], skipped = [], dangling = [], writes = [], census = [];
  let boxes = 0;

  for (const abs of files) {
    const rel = relative(vault, abs).replace(/\\/g, "/");
    const orig = readFileSync(abs, "utf8");
    const p0 = parseNote(orig);
    const rows = infoboxRows(p0.split.body);
    if (!rows) continue;
    boxes++;
    const type = p0.data?.type ?? "note";
    const map = MAP[type];
    if (!map) { skipped.push({ rel, what: `type ${type}: no mapping (${rows.filter(([, v]) => v && !PLACEHOLDER.test(v)).length} filled rows)` }); continue; }
    let text = orig;
    const data = () => parseNote(text).data ?? {};
    const put = (key, value) => {
      const p = parseNote(text);
      text = applyEdit(text, p, key in p.data ? planSet(p, key, value) : planInsert(p, key, value, undefined)).text;
    };
    let pending = [];
    const link = (s, key) => {
      if (isLink(s)) return s;
      const t = titles.get(s.toLowerCase());
      if (!t) pending.push({ rel, key, value: s });
      return `[[${t ?? s}]]`;
    };

    for (const [label, raw] of rows) {
      const spec = map[label];
      if (!raw || PLACEHOLDER.test(raw)) continue;
      if (!spec) { if (!["Allegiances", "Terrain", "Rivals", "Cost", "Type", "Old Auran Name"].includes(label)) skipped.push({ rel, what: `row "${label}" has no property` }); else skipped.push({ rel, what: `"${label}: ${raw}" not copied (no field for it)` }); continue; }
      const [key, kind] = spec;
      if (key === "government" && /^nation$/i.test(raw)) continue;  // a category row, not a government
      let value, extra = [];
      pending = [];
      if (kind === "text") value = raw.replace(/<br>\s*/g, "; ").replace(/\*/g, "");
      else if (kind === "link") { if (splitList(raw).length > 1 && !isLink(raw)) { skipped.push({ rel, what: `"${label}: ${raw}" has several names; not copied` }); continue; } value = link(raw, key); }
      else if (kind === "links") value = (raw.match(/\[\[[^\]]+\]\]/g) ?? splitList(raw)).map((s) => link(s, key));
      else if (kind === "number") { if (!/^\d+$/.test(raw)) { skipped.push({ rel, what: `"${label}: ${raw}" is not a number` }); continue; } value = Number(raw); }
      else if (kind === "year") { const m = /^(-?\d+)\s*APC$/i.exec(raw); if (!m) { skipped.push({ rel, what: `"${label}: ${raw}" is not a year` }); continue; } value = String(Number(m[1])).padStart(4, "0"); }
      else if (kind === "enum") { value = raw.toLowerCase(); if (!SIZES.includes(value)) { skipped.push({ rel, what: `"${label}: ${raw}" is not a size` }); continue; } }
      else if (kind === "aliases") {
        const have = [].concat(data().aliases ?? []).filter((x) => typeof x === "string");
        const add = splitList(raw).filter((a) => !have.some((h) => h.toLowerCase() === a.toLowerCase()) && a.toLowerCase() !== basename(rel, ".md").toLowerCase());
        if (add.length) { put("aliases", [...have, ...add]); log.push({ rel, what: `aliases + ${add.map((a) => JSON.stringify(a)).join(", ")}` }); }
        continue;
      } else if (kind === "population") {
        const m = /^([\d.,]+)(?:\s*in\s+(-?\d+)\s*APC)?$/i.exec(raw);
        if (!m) { skipped.push({ rel, what: `"${label}: ${raw}" is not a population` }); continue; }
        const n = Number(m[1].replace(/[.,]/g, ""));
        // plain `population`, as the Ohkyr cities already have it: the nation pages' Dataview tables sort by it
        value = n;
        if (m[2]) census.push({ rel, n, year: m[2] });
      }
      const cur = data()[key];
      if (value === undefined) { /* only the dated key */ }
      else if (empty(cur)) { put(key, value); log.push({ rel, what: `${key}: ${JSON.stringify(value)}` }); dangling.push(...pending); }
      else if (!same(cur, value) && !sameLink(cur, value)) differs.push({ rel, key, have: cur, box: value });
      for (const [k, v] of extra) {
        if (empty(data()[k])) { put(k, v); log.push({ rel, what: `${k}: ${v}` }); }
        else if (!same(data()[k], v)) differs.push({ rel, key: k, have: data()[k], box: v });
      }
    }
    if (text !== orig) writes.push({ abs, rel, text });
  }

  if (apply) {
    for (const w of writes) writeFileSync(w.abs, w.text);
    console.log(`infobox: wrote ${writes.length} files (${log.length} properties)`);
    return 0;
  }

  const L = [];
  L.push("# Avasar step 6 (infobox data into properties) — dry run", "");
  L.push(`${boxes} notes have an infobox. ${writes.length} files would change, with ${log.length} properties filled. Nothing was written.`, "");
  L.push(`## Infobox and properties disagree (${differs.length})`, "", "The property is kept; the infobox value is not copied.", "");
  for (const d of differs) L.push(`- \`${basename(d.rel, ".md")}\` — \`${d.key}\`: property ${JSON.stringify(d.have)}, infobox ${JSON.stringify(d.box)}`);
  L.push("", `## Links to notes that do not exist yet (${dangling.length})`, "");
  for (const d of dangling) L.push(`- \`${basename(d.rel, ".md")}\` — \`${d.key}\`: [[${d.value}]]`);
  L.push("", "## Census years", "", "The infobox gives the year of each population figure. It is written as plain `population` (what the Dataview tables read); the years are listed here, not stored.", "");
  for (const c of census) L.push(`- \`${basename(c.rel, ".md")}\` — ${c.n} in ${c.year} APC`);
  L.push("", `## Not copied (${skipped.length})`, "");
  for (const s of skipped) L.push(`- \`${basename(s.rel, ".md")}\` — ${s.what}`);
  L.push("", "## Every change", "");
  const by = new Map(); for (const l of log) by.set(l.rel, [...(by.get(l.rel) ?? []), l.what]);
  for (const [rel, ws] of [...by].sort((a, b) => a[0].localeCompare(b[0]))) { L.push(`- \`${rel}\``); for (const w of ws) L.push(`  - ${w}`); }
  if (report) { writeFileSync(report, L.join("\n") + "\n"); console.log(`report: ${report}`); }
  console.log(`infobox (dry run): ${boxes} infoboxes, ${writes.length} files, ${log.length} properties, ${differs.length} disagreements, ${dangling.length} links to missing notes, ${skipped.length} not copied`);
  return 0;
}
