import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import fc from "fast-check";
import { parse as yamlParse } from "yaml";
import {
  parseNote, splitNote, joinNote, planSet, planDelete, applyEdit,
  setProperty, deleteProperty, setDatedProperty, FrontmatterError,
} from "../src/frontmatter.ts";

const here = dirname(fileURLToPath(import.meta.url));
const dir = join(here, "fixtures");
const base = readdirSync(dir).filter((f) => f.endsWith(".md")).map((f) => ({ name: f, text: readFileSync(join(dir, f), "utf8") }));

/** Every fixture in 4 encodings: LF, CRLF, BOM+LF, BOM+CRLF. */
const corpus = base.flatMap(({ name, text }) => {
  const crlf = text.replace(/\r?\n/g, "\r\n");
  return [
    { name: `${name} [LF]`, text },
    { name: `${name} [CRLF]`, text: crlf },
    { name: `${name} [BOM+LF]`, text: "﻿" + text },
    { name: `${name} [BOM+CRLF]`, text: "﻿" + crlf },
  ];
});

const lines = (s: string) => s.split("\n");

/** Assert that only lines inside [from, to] (0-based, original numbering) changed. */
function assertOnlyLinesChanged(before: string, after: string, allowed: [number, number], msg: string) {
  const a = lines(before), b = lines(after);
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
  const firstChanged = pre, lastChanged = a.length - 1 - suf;
  if (lastChanged < firstChanged) return; // pure insertion between lines
  assert.ok(firstChanged >= allowed[0] && lastChanged <= allowed[1],
    `${msg}: changed lines ${firstChanged}-${lastChanged}, allowed ${allowed[0]}-${allowed[1]}`);
}

function newValueLike(v: unknown, i: number): unknown {
  if (Array.isArray(v)) return [...v.slice(0, 1), `[[Added ${i}]]`];
  if (typeof v === "number") return v + 1;
  if (typeof v === "boolean") return !v;
  if (typeof v === "string") return v.startsWith("[[") ? `[[Other ${i}]]` : `${v} (edited)`;
  if (v === null) return `filled ${i}`;
  return `replaced ${i}`;
}

test(`corpus has ${corpus.length} notes (${base.length} fixtures x 4 encodings)`, () => {
  assert.ok(corpus.length >= 50);
});

test("split + join reproduces every note byte-for-byte", () => {
  for (const n of corpus) assert.equal(joinNote(splitNote(n.text)), n.text, n.name);
});

test("setting each property changes only that property's lines, and nothing else", () => {
  let edits = 0;
  for (const n of corpus) {
    const p = parseNote(n.text);
    if (!p.split.hasFrontmatter || p.errors.length || !p.doc) continue;
    if (/anchors/.test(n.name)) continue; // aliased nodes: covered separately below
    const keys = Object.keys(p.data);
    keys.forEach((key, i) => {
      const value = newValueLike(p.data[key], i);
      let e;
      try { e = planSet(p, key, value); } catch (err) { if (err instanceof FrontmatterError) return; throw err; }
      const { text: out, inverse } = applyEdit(n.text, p, e);
      const q = parseNote(out);
      assert.deepEqual(q.errors, [], `${n.name} set ${key}: parse errors`);
      assert.deepEqual(q.data[key], value, `${n.name} set ${key}: value`);
      for (const k of keys) if (k !== key) assert.deepEqual(q.data[k], p.data[k], `${n.name} set ${key}: other key ${k} changed`);
      assert.equal(q.split.body, p.split.body, `${n.name} set ${key}: body changed`);
      assert.equal(q.split.bom, p.split.bom, `${n.name}: BOM`);
      // line-level locality, measured on the frontmatter (LF coordinates)
      const yaml = p.split.yaml;
      const startLine = lines(yaml.slice(0, e.start)).length - 1;
      const endLine = lines(yaml.slice(0, e.end)).length - 1;
      assertOnlyLinesChanged(yaml, q.split.yaml, [Math.max(0, startLine - 0), endLine], `${n.name} set ${key}`);
      // CRLF files stay CRLF
      if (n.name.includes("CRLF]")) assert.ok(!/(^|[^\r])\n/.test(out.slice(0, out.length - q.split.body.length)), `${n.name}: LF leaked into CRLF frontmatter`);
      // undo restores exact bytes
      const back = applyEdit(out, q, inverse).text;
      assert.equal(back, n.text, `${n.name} set ${key}: undo`);
      edits++;
    });
  }
  assert.ok(edits > 300, `only ${edits} edits exercised`);
});

test("re-setting a property to its current value is a byte-for-byte no-op for the common styles", () => {
  const styles = ["01-", "02-", "03-", "05-", "27-"];
  for (const n of corpus.filter((c) => styles.some((s) => c.name.startsWith(s)))) {
    const p = parseNote(n.text);
    for (const key of Object.keys(p.data)) {
      if (typeof p.data[key] === "object" && !Array.isArray(p.data[key])) continue;
      const out = applyEdit(n.text, p, planSet(p, key, p.data[key])).text;
      assert.equal(out, n.text, `${n.name}: re-set ${key}`);
    }
  }
});

test("Obsidian-style block lists keep their 2-space indent; flow lists stay flow", () => {
  const ob = base.find((b) => b.name.startsWith("01-"))!.text;
  const out = setProperty(ob, "tags", ["city", "port", "capital"]);
  assert.match(out, /\ntags:\n  - city\n  - port\n  - capital\n/);
  const fl = base.find((b) => b.name.startsWith("02-"))!.text;
  const out2 = setProperty(fl, "coords", [10, 20]);
  assert.match(out2, /\ncoords: \[10, 20\] # world km\n/);   // trailing comment kept
});

test("dated values are inserted after the base key, in date order", () => {
  const t = base.find((b) => b.name.startsWith("05-"))!.text;
  const out = setDatedProperty(t, "ruler", "1020", "[[Regent Moll]]");
  const keys = Object.keys(parseNote(out).data);
  assert.deepEqual(keys.slice(0, 5), ["type", "ruler", "ruler@1012", "ruler@1020", "ruler@1038-04-02"]);
  assert.match(out, /\nruler@1020: "\[\[Regent Moll\]\]"\n/);
  // a key with no dated siblings yet
  const out2 = setDatedProperty(base.find((b) => b.name.startsWith("01-"))!.text, "population", "0900", 8000);
  assert.deepEqual(Object.keys(parseNote(out2).data).slice(-2), ["population@0900", "founded"]);
});

test("deleting a property removes only its lines", () => {
  for (const n of corpus) {
    const p = parseNote(n.text);
    if (!p.doc || p.errors.length || /anchors|duplicate/.test(n.name)) continue;
    for (const key of Object.keys(p.data)) {
      const out = deleteProperty(n.text, key);
      const q = parseNote(out);
      assert.deepEqual(q.errors, [], `${n.name} delete ${key}`);
      const expected = { ...p.data }; delete expected[key];
      assert.deepEqual(q.data, expected, `${n.name} delete ${key}`);
      assert.equal(q.split.body, p.split.body);
    }
  }
});

test("invalid YAML and duplicate keys are refused, never overwritten", () => {
  const inv = base.find((b) => b.name.startsWith("14-"))!.text;
  assert.throws(() => setProperty(inv, "population", 13), FrontmatterError);
  const dup = base.find((b) => b.name.startsWith("15-"))!.text;
  assert.throws(() => setProperty(dup, "population", 300), FrontmatterError);
  assert.doesNotThrow(() => setProperty(dup, "type", "town")); // other keys are still editable
});

test("notes without frontmatter (or with an unclosed fence) get a new block; body untouched", () => {
  for (const name of ["12-", "17-"]) {
    const t = base.find((b) => b.name.startsWith(name))!.text;
    const out = setProperty(t, "type", "lore");
    assert.ok(out.startsWith("---\ntype: lore\n---\n"), name);
    assert.ok(out.endsWith(t), name);
  }
});

test("frontmatter at EOF without a trailing newline", () => {
  const t = base.find((b) => b.name.startsWith("18-"))!.text;
  const out = setProperty(t, "tags", ["a", "b"]);
  assert.equal(out, "---\ntype: stub\ntags: [a, b]\n---");
});

test("editing a key next to anchors keeps aliases working", () => {
  const t = base.find((b) => b.name.startsWith("20-"))!.text;
  const out = setProperty(t, "color", "#000000");
  const d = parseNote(out).data as any;
  assert.deepEqual(d.cavalry, { morale: "high", speed: 30 });
  assert.equal(d.color, "#000000");
});

// ---------- property-based: random frontmatter, random edit sequences ----------

const keyArb = fc.constantFrom("type", "region", "ruler", "population", "coords", "tags", "aliases", "ruler@1038", "fc-date", "secret", "my key", "note");
const scalarArb = fc.oneof(
  fc.integer({ min: -100000, max: 100000 }),
  fc.double({ noNaN: true, noDefaultInfinity: true, min: -1e6, max: 1e6 }).filter((x) => Number.isFinite(x) && !Object.is(x, -0)),
  fc.boolean(),
  fc.constantFrom("[[Varn]]", "[[Queen Isra]]", "plain text", "time: 06:30", "#hash", "it's", 'say "hi"', "0312", "yes", "", "1040-03-12", "- dash", "émoji ⚔️"),
  fc.string({ maxLength: 12 }),
);
const valueArb = fc.oneof(scalarArb, fc.array(scalarArb, { maxLength: 4 }));

/** Render a flat record as YAML in a random mix of styles (flow/block lists, quote styles, comments). */
function renderRandom(rec: Record<string, unknown>, styleSeed: number[]): string {
  let i = 0;
  const pick = () => styleSeed[i++ % styleSeed.length];
  const q = (v: unknown): string => {
    if (typeof v !== "string") return String(v);
    switch (pick() % 3) {
      case 0: return JSON.stringify(v);
      case 1: return "'" + v.replace(/'/g, "''") + "'";
      default: { const plain = /^[A-Za-z][A-Za-z ]*$/.test(v) && !/^(yes|no|on|off|true|false|null)$/i.test(v); return plain ? v : JSON.stringify(v); }
    }
  };
  const out: string[] = [];
  for (const [k, v] of Object.entries(rec)) {
    const key = /^[a-z@\-0-9]+$/.test(k) ? k : JSON.stringify(k);
    if (pick() % 5 === 0) out.push(`# comment before ${k}`);
    const tail = pick() % 4 === 0 ? "  # trailing" : "";
    if (Array.isArray(v)) {
      if (v.length === 0 || pick() % 2) out.push(`${key}: [${v.map(q).join(", ")}]${tail}`);
      else { out.push(`${key}:${tail}`); const ind = pick() % 2 ? "  " : ""; for (const x of v) out.push(`${ind}- ${q(x)}`); }
    } else out.push(`${key}: ${q(v)}${tail}`);
  }
  return out.join("\n") + "\n";
}

test("property-based: random notes + random edit sequences keep the model and stay parseable", () => {
  fc.assert(
    fc.property(
      fc.dictionary(keyArb, valueArb, { minKeys: 1, maxKeys: 8 }),
      fc.array(fc.nat(100), { minLength: 5, maxLength: 20 }),
      fc.array(fc.tuple(fc.constantFrom("set", "delete", "dated"), keyArb, valueArb), { minLength: 1, maxLength: 8 }),
      fc.boolean(),
      (rec, seed, ops, crlf) => {
        let text = "---\n" + renderRandom(rec, seed) + "---\n# Body\n\nUnchanged [[link]].\n";
        if (crlf) text = text.replace(/\n/g, "\r\n");
        const start = parseNote(text);
        if (start.errors.length) return; // generator produced something YAML rejects; skip
        const model: Record<string, unknown> = structuredClone(start.data);
        const body = start.split.body;
        for (const [op, key, value] of ops) {
          if (op === "set") { text = setProperty(text, key, value); model[key] = value; }
          else if (op === "delete") { text = deleteProperty(text, key); delete model[key]; }
          else { text = setDatedProperty(text, key, "1040", value); model[`${key}@1040`] = value; }
          const p = parseNote(text);
          assert.deepEqual(p.errors, []);
          assert.deepEqual(p.data, JSON.parse(JSON.stringify(model)));
          assert.equal(p.split.body, body);
          if (crlf) assert.ok(!/(^|[^\r])\n/.test(text), "LF leaked into CRLF note");
        }
      },
    ),
    { numRuns: 1500 },
  );
});

// ---------- how Obsidian will read our values (Obsidian bundles the same `yaml` package, YAML 1.2 core schema) ----------

test("YAML 1.2 scalar typing that matters for Worldbuilder", () => {
  const d = yamlParse(readFileSync(join(dir, "11-yaml-scalars.md"), "utf8").split("---")[1]);
  assert.equal(d["padded-year"], 312);          // bare "0312" becomes the NUMBER 312 (padding lost)
  assert.equal(d["date-like"], "1040-03-12");   // full dates stay strings (no timestamp type in 1.2 core)
  assert.equal(d["yes-word"], "yes");           // YAML 1.1 booleans are plain strings in 1.2
  assert.equal(d["version"], 1.1);              // "1.10" becomes 1.1
  assert.equal(d["hex"], 31);
});

test("a list of lists, or of maps, is written so it reads back the same", () => {
  const box = [[0, 0], [800, 600]];
  assert.equal(setProperty("---\ntype: map\n---\nx", "bounds", box), "---\ntype: map\nbounds: [[0, 0], [800, 600]]\n---\nx");
  for (const before of ["x", "---\ntype: map\n---\nx", "---\nv: 1\n---\nx", "---\nv:\n  - a\n---\nx", "---\nv: [a]\n---\nx"])
    for (const v of [box, [["a", "b"], ["c"]], [{ a: 1, b: "two, three" }, { a: 2 }], ["plain", ["in", "side"]]])
      assert.deepEqual(parseNote(setProperty(before, "v", v)).data.v, v, before + JSON.stringify(v));
});
