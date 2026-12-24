import assert from "node:assert/strict";
import { test } from "node:test";
import { changeLine, changeParts, formAt, formBehind, formLines, setForm } from "./lineforms.ts";

const RULES = ["stem = a > 0 / _#", "nom sg: 0", "pl: -en // most of them: -en", "acc pl: -um", "1/2 sg: -e", "[0880] dat: none"];

test("a table's lines: what a cell says, what decides it, and what stays text", () => {
  const { cells, others } = formLines(RULES);
  assert.deepEqual(others, [0, 4, 5]);
  assert.equal(formAt(cells, ["pl", "acc"])?.how, "-um");
  assert.equal(formAt(cells, ["gen", "pl"]), undefined);
  assert.equal(formBehind(cells, ["gen", "pl"])?.how, "-en");
});

test("writing a cell touches only its line", () => {
  assert.deepEqual(setForm(RULES, ["pl"], "-er")[2], "pl: -er // most of them: -en");
  assert.deepEqual(setForm(RULES, ["gen", "pl"], "-a"), [...RULES, "gen pl: -a"]);
  assert.deepEqual(setForm(RULES, ["acc", "pl"], ""), RULES.filter((x) => x !== "acc pl: -um"));
  assert.equal(setForm(RULES, ["nom", "sg"], "0"), RULES);
  assert.equal(setForm(RULES, ["gen", "sg"], " "), RULES);
});

test("sound changes come apart and go back together", () => {
  for (const l of ["k > tʃ / _[i e]", "[0750–0800] {p t k} > {b d g} / V_V", "e > 0 / _#", "0 > e / s_t", "a > e / _(C)Ci# ! hlaf, tag:formal", "a > e ! hlaf", "[0760] a > e / _i // umlaut"]) {
    const p = changeParts(l);
    assert.ok(p, l);
    assert.equal(changeLine(p), l);
  }
  assert.deepEqual(changeParts("[0720] k > tʃ / _[i e]"), { when: "0720", from: "k", to: "tʃ", where: "_[i e]", note: "" });
  assert.equal(changeParts("[+stop -voice] > [+fricative]")?.when, "");
  for (const l of ["// a remark", "a > e; e > i", "", "nonsense"]) assert.equal(changeParts(l), null, l);
});
