import { test } from "node:test";
import assert from "node:assert/strict";
import { wordCount } from "../src/markdown.ts";

test("wordCount counts what a reader reads", () => {
  assert.equal(wordCount(""), 0);
  assert.equal(wordCount("# Greyford\n\nA mill town on the river."), 7);
  // a link counts as the text it shows; targets, URLs and block ids don't count
  assert.equal(wordCount("Held by [[House Aldor|the Aldors]] since [[Founding of Varn]]."), 8);
  assert.equal(wordCount("See [the wiki](https://example.com/a/b) or https://example.com ^note-1"), 4);
  // code and comments don't count
  assert.equal(wordCount("one `two three` four\n```\nnot these words\n```\nfive %% hidden words %% six"), 4);
  assert.equal(wordCount("a <!-- gone --> b"), 2);
  // hyphens and apostrophes join a word
  assert.equal(wordCount("The well-known Isra's exile"), 4);
  // an unclosed fence runs to the end
  assert.equal(wordCount("one\n```\ntwo three"), 1);
});
