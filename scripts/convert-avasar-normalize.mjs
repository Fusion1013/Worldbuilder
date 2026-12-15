/**
 * Step 5 of the Avasar conversion (docs/AVASAR-CONVERSION.md): normalize properties.
 * Run through `node scripts/convert-avasar.mjs normalize`. Dry run unless `apply`.
 *
 * - `date: 1167 APC` and `formed: 308 APC` become `fc-date: "1167"` / `"0308"`.
 * - `nation` becomes a `region` link; `race` a `species` link.
 * - Plain names in link fields (`regions`, `language_group`, `leaders`, `base_of_operations`, `environment`) become links.
 * - Placeholders (`N/A`, `[null]`, `? APC`) are removed.
 * - `rank` / `kind` are filled from tags and folders where the schema has them.
 * - Dataview queries that read the renamed keys are rewritten to read the new ones.
 * - Shadow Lantern's duplicated frontmatter is removed; a placeholder Belleros Overview is created.
 * Every edit keeps the rest of the file byte for byte, and rerunning changes nothing.
 */
import { readdirSync, readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { join, relative, dirname, basename } from "node:path";
import { parseNote, planSet, planInsert, planDelete, applyEdit } from "../packages/core/src/frontmatter.ts";

const SKIP_DIRS = new Set(["Templates", "00 - Sources", "_worldbuilder"]);
const PRESENT_YEAR = 1378;

/** Names used for nations and regions in properties and queries, and the note each means. */
const PLACE_NAMES = {
  "saxum": "Saxum Sovereignty Overview",
  "saxum sovereignty": "Saxum Sovereignty Overview",
  "the saxum sovereignty": "Saxum Sovereignty Overview",
  "ohkyr": "Ohkyr Dominion Overview",
  "ohkyr dominion": "Ohkyr Dominion Overview",
  "preia": "Preᴙ Overview",
  "preᴙ": "Preᴙ Overview",
  "so'dar": "So'Dar Empire Overview",
  "so'dar empire": "So'Dar Empire Overview",
  "turochan": "Turochan Kingdom Overview",
  "turochan kingdom": "Turochan Kingdom Overview",
  "storms reach": "Storms Reach Overview",
  "the holy kingdom of maulik": "The Holy Kingdom of Maulik Overview",
  "maulik": "The Holy Kingdom of Maulik Overview",
  "osirion emirate": "Osirion Emirate Overview",
  "akmé hegemony": "Akmé Hegemony Overview",
  "drufali": "City-State of Drufali Overview",
  "the raazhan dominion": "Raazhan Dominion Overview",
  "the raazhan dominion (north)": "Raazhan Dominion Overview",
  "raazhan dominion": "Raazhan Dominion Overview",
  "wandering hoards": "The Wandering Hoards",
  "elisus": "Elisus Overview",
  "separi": "Separi Overview",
  "belleros": "Belleros Overview",
};
/** `race` values and the species note each means. */
const SPECIES_NAMES = { human: "Humans", elf: "Elves", dwarf: "Dwarves", halfling: "Halflings" };
/** Placeholder values in templates and queries: in a query they mean "this note". */
const PLACEHOLDERS = new Set(["NATION", "CITY NAME", ""]);

const APC = /^\s*(-?\d+)\s*APC\s*$/i;
const pad4 = (y) => (y < 0 ? "-" + String(-y).padStart(4, "0") : String(y).padStart(4, "0"));
const isLink = (v) => typeof v === "string" && /^\s*!?\[\[[^\]]+\]\]\s*$/.test(v);
const titleCase = (s) => s.toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase());

function* walk(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith(".") || SKIP_DIRS.has(e.name)) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else if (e.name.endsWith(".md")) yield p;
  }
}

const tagsOf = (data) => [].concat(data?.tags ?? [])
  .flatMap((t) => (typeof t === "string" ? t.split(",") : []))
  .map((t) => t.trim().toLowerCase()).filter(Boolean);

/** Fields to fill from tags and folders, per type: [key, value] or undefined. */
function fromTags(type, tags, folder, name) {
  const has = (t) => tags.includes(t);
  const out = [];
  if (type === "character") {
    if (has("person/major") || has("major_person")) out.push(["rank", "major"]);
    else if (has("person/minor")) out.push(["rank", "minor"]);
  } else if (type === "deity") {
    if (has("major_god")) out.push(["rank", "major"]);
    else if (has("minor_god")) out.push(["rank", "minor"]);
    else if (has("demigod")) out.push(["rank", "demigod"]);
  } else if (type === "faction") {
    if (has("organization/major")) out.push(["rank", "major"]);
    else if (has("organization/minor")) out.push(["rank", "minor"]);
    if (has("noblehouse") || /\/Houses$/.test(folder)) out.push(["kind", "noble house"]);
    else if (has("group")) out.push(["kind", "group"]);
    else if (/^Pantheon\/Sects$/.test(folder)) out.push(["kind", "sect"]);
    else if (tags.some((t) => t === "organization" || t.startsWith("organization/"))) out.push(["kind", "organization"]);
  } else if (type === "plane") {
    const k = tags.find((t) => t.startsWith("plane/"))?.slice(6) ?? (/Transitive Planes/.test(folder) ? "transitive" : undefined);
    if (k) out.push(["kind", k]);
  } else if (type === "material") {
    if (has("planar_metal")) out.push(["kind", "planar metal"]);
    else if (has("metal")) out.push(["kind", "metal"]);
    else if (has("crystal")) out.push(["kind", "crystal"]);
    else if (has("gas")) out.push(["kind", "gas"]);
  } else if (type === "lore") {
    if (has("law") || /\/Laws$/.test(folder)) out.push(["kind", "law"]);
    else if (/Legends & Myths$/.test(folder)) out.push(["kind", "legend"]);
    else if (/Holidays/.test(name)) out.push(["kind", "custom"]);
    else if (/\/History$/.test(folder)) out.push(["kind", "history"]);
  } else if (type === "city") {
    if (has("city/major")) out.push(["rank", "major"]);
  }
  return out;
}

export async function runNormalize({ vault, apply, report }) {
  // name -> note title, from file names and aliases
  const titles = new Map();
  const files = [...walk(vault)];
  for (const abs of files) {
    const title = basename(abs, ".md");
    titles.set(title.toLowerCase(), title);
  }
  for (const abs of files) {
    const p = parseNote(readFileSync(abs, "utf8"));
    for (const a of [].concat(p.data?.aliases ?? [])) if (typeof a === "string" && !titles.has(a.toLowerCase())) titles.set(a.toLowerCase(), basename(abs, ".md"));
  }
  const resolvePlace = (name) => PLACE_NAMES[name.trim().toLowerCase()] ?? titles.get(name.trim().toLowerCase());
  const resolveAny = (name) => titles.get(name.trim().toLowerCase()) ?? PLACE_NAMES[name.trim().toLowerCase()];

  const log = [];          // { rel, what }
  const dangling = [];     // { rel, key, value, link }
  const notes = [];        // { rel, key, value, note }
  const queries = [];      // { rel, before, after }
  const writes = [];       // { abs, text }

  /** A link for a plain name: resolved, or a link to a note that doesn't exist yet. */
  const linkFor = (rel, key, value, resolver) => {
    const t = resolver(value);
    if (t) {
      if (t.toLowerCase() !== value.trim().toLowerCase() && !PLACE_NAMES[value.trim().toLowerCase()] && !titles.has(value.trim().toLowerCase())) notes.push({ rel, key, value, note: `read as [[${t}]]` });
      return `[[${t}]]`;
    }
    const guess = key === "species" ? titleCase(value.trim()) : value.trim();
    dangling.push({ rel, key, value, link: guess });
    return `[[${guess}]]`;
  };

  for (const abs of files) {
    const rel = relative(vault, abs).replace(/\\/g, "/");
    const folder = dirname(rel);
    const name = basename(rel, ".md");
    const orig = readFileSync(abs, "utf8");
    let text = orig;
    const did = (what) => log.push({ rel, what });
    const p0 = parseNote(text);
    if (p0.errors.length) { notes.push({ rel, key: "-", value: "", note: "frontmatter error, skipped: " + p0.errors[0] }); continue; }

    // Shadow Lantern: the frontmatter block repeated at the start of the body
    // (compared by content: the real block has since gained `type:`)
    if (p0.split.hasFrontmatter) {
      const head = text.slice(0, text.length - p0.split.body.length);
      let body = p0.split.body, n = 0;
      for (;;) {
        const m = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(\r?\n|$)/.exec(body);
        if (!m) break;
        const block = parseNote(`---\n${m[1].replace(/\r/g, "")}\n---\n`).data ?? {};
        const keys = Object.keys(block);
        if (!keys.length || !keys.every((k) => JSON.stringify(block[k]) === JSON.stringify(p0.data[k]))) break;
        body = body.slice(m[0].length); n++;
      }
      if (n) { text = head + body; did(`removed ${n} duplicated frontmatter block${n > 1 ? "s" : ""} from the body`); }
    }

    // frontmatter edits, one at a time on the current text
    const P = () => parseNote(text);
    const set = (key, value) => { const p = P(); text = applyEdit(text, p, planSet(p, key, value)).text; };
    const del = (key) => { const p = P(); const e = planDelete(p, key); if (e) text = applyEdit(text, p, e).text; };
    const rename = (oldKey, newKey, value) => {
      const p = P();
      text = applyEdit(text, p, planInsert(p, newKey, value, oldKey)).text;
      del(oldKey);
    };
    const data = () => P().data ?? {};
    const type = data().type ?? "note";

    // dates
    for (const key of ["date", "formed"]) {
      const v = data()[key];
      if (v === undefined) continue;
      const m = typeof v === "string" ? APC.exec(v) : typeof v === "number" ? [null, String(v)] : null;
      if ("fc-date" in data()) { notes.push({ rel, key, value: String(v), note: "has fc-date already; left alone" }); continue; }
      if (m) { rename(key, "fc-date", pad4(Number(m[1]))); did(`${key}: ${JSON.stringify(v)} → fc-date: "${pad4(Number(m[1]))}"`); }
      else if (v === null || /^\s*\?\s*APC\s*$/i.test(String(v))) { del(key); did(`${key}: ${JSON.stringify(v)} removed (unknown)`); }
      else notes.push({ rel, key, value: String(v), note: "not a year in APC; left alone" });
    }

    // nation -> region
    if ("nation" in data()) {
      const raw = data().nation;
      const vals = [].concat(raw ?? []).filter((x) => typeof x === "string" && !PLACEHOLDERS.has(x.trim()));
      if ("region" in data()) notes.push({ rel, key: "nation", value: JSON.stringify(raw), note: "has region already; nation left alone" });
      else if (!vals.length) { del("nation"); did(`nation: ${JSON.stringify(raw)} removed (empty or placeholder)`); }
      else {
        const link = isLink(vals[0]) ? vals[0] : linkFor(rel, "region", vals[0], resolvePlace);
        rename("nation", "region", link); did(`nation: ${JSON.stringify(raw)} → region: ${link}`);
        if (vals.length > 1 && !("participants" in data())) {
          const all = vals.map((x) => (isLink(x) ? x : linkFor(rel, "participants", x, resolvePlace)));
          const p = P(); text = applyEdit(text, p, planInsert(p, "participants", all, "region")).text;
          did(`participants: ${JSON.stringify(all)} (all of the nations)`);
          notes.push({ rel, key: "nation", value: JSON.stringify(raw), note: `several nations: region is the first, participants lists all` });
        }
      }
    }

    // race -> species
    if ("race" in data()) {
      const v = data().race;
      if (v === null || v === "") { del("race"); did("race: (empty) removed"); }
      else if ("species" in data()) notes.push({ rel, key: "race", value: String(v), note: "has species already; race left alone" });
      else if (typeof v === "string") {
        const link = isLink(v) ? v : linkFor(rel, "species", v, (s) => SPECIES_NAMES[s.trim().toLowerCase()] ?? titles.get(s.trim().toLowerCase()));
        rename("race", "species", link); did(`race: ${JSON.stringify(v)} → species: ${link}`);
      }
    }

    // plain names in link fields
    const linkList = (key, resolver, { split = false, onlyResolved = false } = {}) => {
      const v = data()[key];
      if (v === undefined || v === null) return;
      const list = Array.isArray(v) ? v : [v];
      const items = list.flatMap((x) => (typeof x === "string" && split && !isLink(x) ? x.split(",") : [x])).filter((x) => x !== null && !(typeof x === "string" && !x.trim()));
      const out = items.map((x) => {
        if (typeof x !== "string" || isLink(x)) return x;
        if (onlyResolved && !resolver(x)) { notes.push({ rel, key, value: x, note: "a description, not a note name; left as text" }); return x; }
        return linkFor(rel, key, x, resolver);
      });
      const next = Array.isArray(v) ? out : out[0];
      if (JSON.stringify(next) !== JSON.stringify(v)) {
        if (next === undefined || (Array.isArray(next) && !next.length)) { del(key); did(`${key}: ${JSON.stringify(v)} removed (empty)`); }
        else { set(key, next); did(`${key}: ${JSON.stringify(v)} → ${JSON.stringify(next)}`); }
      }
    };
    linkList("regions", resolvePlace, { split: true });
    linkList("language_group", resolveAny);
    linkList("leaders", resolveAny);
    linkList("base_of_operations", resolveAny);
    linkList("environment", resolveAny);
    linkList("properties", resolveAny, { onlyResolved: true });
    linkList("meta-links", resolveAny);

    // placeholders
    for (const key of ["attuned_god", "celestial_body"]) {
      if (typeof data()[key] === "string" && /^\s*N\/A\s*$/i.test(data()[key])) { del(key); did(`${key}: "N/A" removed`); }
    }

    // rank / kind from tags and folders
    for (const [key, value] of fromTags(type, tagsOf(data()), folder, name)) {
      if (key in data()) continue;
      const p = P();
      text = applyEdit(text, p, planInsert(p, key, value, "type")).text;
      did(`${key}: ${value} (from tags/folder)`);
    }

    // Dataview queries that read renamed keys
    text = text.replace(/(```dataview\r?\n)([\s\S]*?)(```)/g, (all, open, q, close) => {
      const thisNote = "this.file.link";
      const placeLink = (s) => (PLACEHOLDERS.has(s.trim()) ? thisNote : resolvePlace(s) ? `[[${resolvePlace(s)}]]` : null);
      let n = q
        .replace(/contains\(\s*nation\s*,\s*"([^"]*)"\s*\)/g, (m, s) => (placeLink(s) ? `(region = ${placeLink(s)} or contains(participants, ${placeLink(s)}))` : m))
        .replace(/\bnation\s*=\s*"([^"]*)"/g, (m, s) => (placeLink(s) ? `region = ${placeLink(s)}` : m))
        .replace(/\bnation(\s+AS\b)/g, "region$1")
        .replace(/\bbase_of_operations\s*=\s*"([^"]*)"/g, (m, s) => `base_of_operations = ${PLACEHOLDERS.has(s.trim()) ? thisNote : `[[${resolveAny(s) ?? s}]]`}`)
        .replace(/\brace(\s+AS\b)/g, "species$1")
        .replace(/(?<![\w.#"\-])(date|formed)(?![\w"\-])/g, 'row["fc-date"]');
      if (n !== q) queries.push({ rel, before: q.trim(), after: n.trim() });
      return open + n + close;
    });

    if (text !== orig) writes.push({ abs, rel, text });
  }

  // Belleros placeholder
  const belleros = join(vault, "Major Locations", "Belleros", "Belleros Overview.md");
  const bellerosText = "---\ntype: continent\naliases:\n  - Belleros\ndraft: true\ntodo:\n  - Write the Belleros overview\n---\n# Overview\nTBD\n";
  if (!existsSync(belleros)) { writes.push({ abs: belleros, rel: "Major Locations/Belleros/Belleros Overview.md", text: bellerosText, create: true }); log.push({ rel: "Major Locations/Belleros/Belleros Overview.md", what: "created (placeholder continent)" }); }

  if (apply) {
    for (const w of writes) { if (w.create) mkdirSync(dirname(w.abs), { recursive: true }); writeFileSync(w.abs, w.text); }
    console.log(`normalize: wrote ${writes.length} files (${log.length} changes, ${queries.length} queries)`);
    return 0;
  }

  // dry-run report
  const kinds = new Map();
  for (const l of log) { const k = l.what.replace(/:.*?(→|removed|\(from)/, (m, a) => " " + a).replace(/ → .*/, " → …").replace(/\(from tags\/folder\)/, "from tags").slice(0, 60); kinds.set(k, (kinds.get(k) ?? 0) + 1); }
  const L = [];
  L.push("# Avasar step 5 (normalize properties) — dry run", "");
  L.push(`${writes.length} files would change: ${log.length} property changes and ${queries.length} rewritten queries. Nothing was written.`, "");
  L.push("## Links to notes that do not exist yet", "", "Plain names that match no note or alias. They become links anyway (Obsidian shows them as unresolved), so the note can be written later.", "");
  const byLink = new Map(); for (const d of dangling) byLink.set(d.link, [...(byLink.get(d.link) ?? []), d]);
  for (const [l, ds] of byLink) L.push(`- **[[${l}]]** — from \`${ds[0].key}\` "${ds[0].value}" in ${ds.map((d) => `\`${basename(d.rel, ".md")}\``).join(", ")}`);
  if (!byLink.size) L.push("None.");
  L.push("", "## Read differently than written", "");
  for (const n of notes) L.push(`- \`${n.rel}\` — \`${n.key}\` ${n.value ? `"${n.value}"` : ""}: ${n.note}`);
  if (!notes.length) L.push("None.");
  L.push("", "## Changes by kind", "", "| Change | Count |", "|---|---|");
  for (const [k, c] of [...kinds].sort((a, b) => b[1] - a[1])) L.push(`| ${k.replace(/\|/g, "\\|")} | ${c} |`);
  L.push("", `## Rewritten queries (${queries.length})`, "");
  for (const q of queries) L.push(`\`${q.rel}\``, "", "```diff", ...q.before.split("\n").map((x) => "- " + x), ...q.after.split("\n").map((x) => "+ " + x), "```", "");
  L.push("## Every change", "");
  const byRel = new Map(); for (const l of log) byRel.set(l.rel, [...(byRel.get(l.rel) ?? []), l.what]);
  for (const [rel, ws] of [...byRel].sort((a, b) => a[0].localeCompare(b[0]))) { L.push(`- \`${rel}\``); for (const w of ws) L.push(`  - ${w}`); }
  if (report) { writeFileSync(report, L.join("\n") + "\n"); console.log(`report: ${report}`); }
  console.log(`normalize (dry run): ${writes.length} files, ${log.length} changes, ${queries.length} queries, ${dangling.length} links to missing notes, ${notes.length} notes`);
  return 0;
}
