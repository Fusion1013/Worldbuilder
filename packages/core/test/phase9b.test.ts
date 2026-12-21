import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyFormat, fillTemplate, formatAt, insertDataview, insertExternalLink, insertFootnote, insertRule, insertTable,
  nextFootnote, pasteLink, setBlock, toggleInline, toggleWikiLink, wrapCallout, wrapCodeBlock, wrapSecret,
  type FormatResult,
} from "../src/index.ts";

/** Run a transform on text marked with | (cursor) or [ ] (selection); return the result marked the same way. */
function run(marked: string, f: (text: string, from: number, to: number) => FormatResult): string {
  let text = marked, from: number, to: number;
  if (text.includes("|")) { from = to = text.indexOf("|"); text = text.replace("|", ""); }
  else { from = text.indexOf("["); text = text.replace("[", ""); to = text.indexOf("]"); text = text.replace("]", ""); }
  const r = applyFormat(text, f(text, from, to));
  const a = Math.min(r.anchor, r.head), b = Math.max(r.anchor, r.head);
  return a === b ? r.text.slice(0, a) + "|" + r.text.slice(a) : r.text.slice(0, a) + "[" + r.text.slice(a, b) + "]" + r.text.slice(b);
}
const bold = (t: string, a: number, b: number) => toggleInline(t, a, b, "**");
const italic = (t: string, a: number, b: number) => toggleInline(t, a, b, "*");

test("bold wraps a selection and unwraps it again", () => {
  assert.equal(run("The [flank charge] broke", bold), "The **[flank charge]** broke");
  assert.equal(run("The **[flank charge]** broke", bold), "The [flank charge] broke");
  // the marks themselves selected
  assert.equal(run("The [**flank charge**] broke", bold), "The [flank charge] broke");
});

test("a selection's spaces stay outside the marks", () => {
  assert.equal(run("The[ flank ]charge", bold), "The **[flank]** charge");
});

test("a bare cursor acts on its word, or inserts a pair", () => {
  assert.equal(run("The fl|ank charge", bold), "The **fl|ank** charge");
  assert.equal(run("The |flank charge", bold), "The **|flank** charge");
  assert.equal(run("The flank| charge", bold), "The **flank|** charge");
  assert.equal(run("The **fla|nk** charge", bold), "The fla|nk charge");
  assert.equal(run("The | charge", bold), "The **|** charge");
  assert.equal(run("The **|** charge", bold), "The | charge");
});

test("italic is told apart from bold, and nests in it", () => {
  assert.equal(run("**The [flank] charge**", italic), "**The *[flank]* charge**");
  assert.equal(run("**The *fl|ank* charge**", italic), "**The fl|ank charge**");
  assert.equal(run("A _qu|iet_ dawn", italic), "A qu|iet dawn");
  // removing bold leaves italic inside it alone
  assert.equal(run("**The *fl|ank* charge**", bold), "The *fl|ank* charge");
});

test("the other inline marks", () => {
  assert.equal(run("a [b] c", (t, x, y) => toggleInline(t, x, y, "~~")), "a ~~[b]~~ c");
  assert.equal(run("a ==[b]== c", (t, x, y) => toggleInline(t, x, y, "==")), "a [b] c");
  assert.equal(run("run [npm test] now", (t, x, y) => toggleInline(t, x, y, "`")), "run `[npm test]` now");
  assert.equal(run("Isra [lies] here", (t, x, y) => toggleInline(t, x, y, "%%")), "Isra %%[lies]%% here");
});

test("an inline mark over several lines wraps each line, skipping list markers and blanks", () => {
  assert.equal(run("[- Alpha\n- Beta\n\n- Gamma]", bold), "- **[Alpha**\n- **Beta**\n\n- **Gamma]**");
  assert.equal(run("- **[Alpha**\n- **Beta]**", bold), "- [Alpha\n- Beta]");
  // one line already bold, one not: wrap the other
  assert.equal(run("[**Alpha**\nBeta]", bold), "[**Alpha**\n**Beta]**");
});

test("headings set, change and toggle off", () => {
  const h = (n: number) => (t: string, a: number, b: number) => setBlock(t, a, b, { heading: n });
  assert.equal(run("Crossing| at dawn", h(2)), "## Crossing| at dawn");
  assert.equal(run("## Crossing| at dawn", h(3)), "### Crossing| at dawn");
  assert.equal(run("## Crossing| at dawn", h(2)), "Crossing| at dawn");
  assert.equal(run("### Crossing| at dawn", h(0)), "Crossing| at dawn");
  assert.equal(run("- Crossing| at dawn", h(1)), "# Crossing| at dawn");
  assert.equal(run("|", h(2)), "## |");
});

test("lists set on every line, convert, and toggle off", () => {
  const b = (t: string, x: number, y: number) => setBlock(t, x, y, "bullet");
  const n = (t: string, x: number, y: number) => setBlock(t, x, y, "number");
  assert.equal(run("[Alpha\nBeta\n\nGamma]", b), "[- Alpha\n- Beta\n\n- Gamma]");
  assert.equal(run("[- Alpha\n- Beta]", b), "[Alpha\nBeta]");
  assert.equal(run("[- Alpha\n- Beta]", n), "[1. Alpha\n2. Beta]");
  assert.equal(run("1. Alpha\n[Beta\nGamma]", n), "1. Alpha\n[2. Beta\n3. Gamma]");
  assert.equal(run("[1. Alpha\n2. Beta]", n), "[Alpha\nBeta]");
  // indentation is kept
  assert.equal(run("  Sub|item", b), "  - Sub|item");
  // a selection ending at the start of a line leaves that line out
  assert.equal(run("[Alpha\n]Beta", b), "[- Alpha\n]Beta");
});

test("tasks: make a task, then tick and untick it", () => {
  const t = (s: string, x: number, y: number) => setBlock(s, x, y, "task");
  assert.equal(run("Scout the |ford", t), "- [ ] Scout the |ford");
  assert.equal(run("- Scout the |ford", t), "- [ ] Scout the |ford");
  assert.equal(run("- [ ] Scout the |ford", t), "- [x] Scout the |ford");
  assert.equal(run("- [x] Scout the |ford", t), "- [ ] Scout the |ford");
  // an empty task with nothing after its box
  assert.equal(applyFormat("- [ ]", setBlock("- [ ]", 5, 5, "task")).text, "- [x]");
  const two = "- [x] A\n- [ ] B";
  assert.equal(applyFormat(two, setBlock(two, 0, two.length, "task")).text, "- [x] A\n- [x] B");
});

test("quotes add and remove one level", () => {
  const q = (s: string, x: number, y: number) => setBlock(s, x, y, "quote");
  assert.equal(run("[Alpha\nBeta]", q), "[> Alpha\n> Beta]");
  assert.equal(run("[> Alpha\n> Beta]", q), "[Alpha\nBeta]");
  assert.equal(run("|", q), "> |");
});

test("formatAt reports what the cursor is in", () => {
  const t = "## Title\n- [x] **Done** task\n> [!secret] Revealed in [[Session 4]]\n> The *queen* lies\n> plain quote";
  assert.equal(formatAt(t, 3).heading, 2);
  const task = formatAt(t, t.indexOf("Done") + 1);
  assert.deepEqual([task.list, task.done, task.marks], ["task", true, ["**"]]);
  const sec = formatAt(t, t.indexOf("queen") + 1);
  assert.deepEqual([sec.callout, sec.quote, sec.marks], ["secret", false, ["*"]]);
  assert.equal(formatAt("> plain quote", 3).quote, true);
});

test("callouts and secret blocks wrap lines or insert an empty block", () => {
  assert.equal(run("Para\n\n[Isra lies.]", (t, a, b) => wrapSecret(t, a, b, "Session 4")), "Para\n\n> [!secret] Revealed in [[Session 4]]\n> Isra lies.|");
  assert.equal(run("Para\n|", (t, a, b) => wrapCallout(t, a, b, "note")), "Para\n\n> [!note]\n> |");
  assert.equal(run("[One\n\nTwo]\nAfter", (t, a, b) => wrapCallout(t, a, b, "tip", "Hint")), "> [!tip] Hint\n> One\n>\n> Two|\n\nAfter");
});

test("blocks go on lines of their own, apart from the text around them", () => {
  assert.equal(run("Before|\nAfter", insertRule), "Before\n\n---|\n\nAfter");
  assert.equal(run("|", insertRule), "---|");
  assert.equal(run("Text|", insertTable), "Text\n\n| [Column 1] | Column 2 | Column 3 |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |");
  assert.equal(run("|", insertDataview), '```dataview\nLIST FROM "|"\n```');
  assert.equal(run("|", (t, a, b) => wrapCodeBlock(t, a, b)), "```\n|\n```");
  assert.equal(run("Para\n[x = `y`]", (t, a, b) => wrapCodeBlock(t, a, b)), "Para\n\n```\nx = `y`\n```|");
  assert.equal(run("[a ``` b]", (t, a, b) => wrapCodeBlock(t, a, b)), "````\na ``` b\n````|");
});

test("links to notes and to the web", () => {
  assert.equal(run("Ride to [Greyford] now", (t, a, b) => toggleWikiLink(t, a, b)), "Ride to [[Greyford|]] now");
  assert.equal(run("Ride to |", (t, a, b) => toggleWikiLink(t, a, b)), "Ride to [[|]]");
  assert.equal(run("Ride to [[Grey|ford]] now", (t, a, b) => toggleWikiLink(t, a, b)), "Ride to [Greyford] now");
  const al = "See [[Varn|the city]]";
  assert.deepEqual(applyFormat(al, toggleWikiLink(al, 8, 8)), { text: "See the city", anchor: 4, head: 12 });
  assert.equal(run("|", (t, a, b) => toggleWikiLink(t, a, b, true)), "![[|]]");
  assert.equal(run("the [wiki]", insertExternalLink), "the [wiki]([url])");
  assert.equal(run("[https://x.org]", insertExternalLink), "[|](https://x.org)");
  assert.equal(run("|", insertExternalLink), "[link]([url])");
});

test("pasting a URL over selected text makes a link", () => {
  const p = (url: string) => (t: string, a: number, b: number) => pasteLink(t, a, b, url) ?? { changes: [], anchor: a, head: b };
  assert.equal(run("the [wiki] page", p("https://example.org/w")), "the [wiki](https://example.org/w)| page");
  assert.equal(run("the [wiki] page", p("not a url")), "the [wiki] page");
  assert.equal(pasteLink("abc", 1, 1, "https://x.org"), null);
});

test("footnotes take the next number and add the definition at the end", () => {
  assert.equal(nextFootnote("a[^1] b[^3]\n\n[^1]: x\n[^3]: y"), 4);
  assert.equal(run("The ford| was deep.\n", insertFootnote), "The ford[^1] was deep.\n\n[^1]: |");
  assert.equal(run("A[^1] b|.\n\n[^1]: First\n\n", insertFootnote), "A[^1] b[^2].\n\n[^1]: First\n[^2]: |");
});

test("templates fill known variables and keep unknown ones", () => {
  assert.equal(fillTemplate("# {{title}}\nOn {{ world-date }} ({{date}}) {{nope}} <% tp.file.title %>", { title: "Session 6", date: "2026-12-21", "world-date": "14 Harvestmoon 1039" }),
    "# Session 6\nOn 14 Harvestmoon 1039 (2026-12-21) {{nope}} Session 6");
  assert.equal(fillTemplate("{{title}}", { title: "Cost $& more" }), "Cost $& more");
});
