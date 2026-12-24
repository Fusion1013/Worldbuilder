/**
 * The lines of a grammar table and of the sound changes, taken apart for a form and put back
 * (UX review 2 §9.4). A line that isn't touched keeps its text to the letter.
 */

/** ` // a remark` at the end of a line. */
const splitNote = (t: string): [string, string] => { const m = /(^|\s+)\/\/.*$/.exec(t); return m ? [t.slice(0, m.index), t.slice(m.index)] : [t, ""]; };

export interface FormLine { line: number; /** The values it is for, `acc pl`; empty for every form. */ values: string[]; how: string }

/** The lines a table of cells can show: `acc pl: -um`. Those with a date, a choice (`1/2`) or a stem (`past = …`) are for the text. */
export function formLines(rules: string[]): { cells: FormLine[]; others: number[] } {
  const cells: FormLine[] = [], others: number[] = [];
  rules.forEach((raw, line) => {
    const [t] = splitNote(raw);
    if (!t.trim()) return;
    const m = /^\s*([^:|>=[\]/]*?)\s*:\s*(.*?)\s*$/.exec(t);
    if (!m) { others.push(line); return; }
    cells.push({ line, values: m[1].split(/[\s,.]+/).filter((x) => x && x !== "*").map((x) => x.toLowerCase()), how: m[2] });
  });
  return { cells, others };
}
const same = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

/** What the table says for exactly these values. The last such line is the one shown. */
export const formAt = (cells: FormLine[], values: string[]): FormLine | undefined => cells.filter((c) => same(c.values, values)).at(-1);

/** The line that decides a cell with none of its own: the one that names most of its values, the later of two. */
export function formBehind(cells: FormLine[], values: string[]): FormLine | undefined {
  let best: FormLine | undefined;
  for (const c of cells) if (c.values.length < values.length && c.values.every((x) => values.includes(x)) && (!best || c.values.length >= best.values.length)) best = c;
  return best;
}

/** The lines with one cell written, changed or (empty) taken out. */
export function setForm(rules: string[], values: string[], how: string): string[] {
  const at = formAt(formLines(rules).cells, values), text = how.trim();
  if (!at) return text ? [...rules, `${values.join(" ") || "*"}: ${text}`] : rules;
  if (at.how === text) return rules;
  if (!text) return rules.filter((_, i) => i !== at.line);
  const [t, note] = splitNote(rules[at.line]);
  return rules.map((r, i) => (i === at.line ? t.slice(0, t.indexOf(":") + 1) + " " + text + note : r));
}

export interface ChangeParts { when: string; from: string; to: string; where: string; note: string }

/** One sound change as its parts; null when it's a remark or does several things at once (`a > e; e > i`), which stays text. */
export function changeParts(raw: string): ChangeParts | null {
  const [t, n] = splitNote(raw.trim());
  if (!t || t.startsWith("#") || t.includes(";")) return null;
  const d = /^\[\s*((?:c\.?\s*|-)?\d[^\]]*)\]\s*/.exec(t), rest = d ? t.slice(d[0].length) : t;
  const m = /^(.+?)\s*(?:>|→)\s*(.+?)(?:\s+(\/.*|!.*))?$/.exec(rest);
  if (!m || /[>→]/.test(m[2])) return null;
  return { when: d ? d[1].trim() : "", from: m[1].trim(), to: m[2].trim(), where: (m[3] ?? "").replace(/^\/\s*/, "").trim(), note: n.replace(/^\s*\/\/\s*/, "").trim() };
}
export function changeLine(p: ChangeParts): string {
  const where = p.where.trim();
  return [p.when.trim() && `[${p.when.trim()}]`, p.from.trim() || "0", ">", p.to.trim() || "0", where && (where.startsWith("!") ? where : `/ ${where}`), p.note.trim() && `// ${p.note.trim()}`].filter(Boolean).join(" ");
}
/** The places most changes happen, as they are written. */
export const PLACES: [string, string][] = [
  ["", "everywhere"], ["#_", "at the start of a word"], ["_#", "at the end of a word"], ["V_V", "between vowels"], ["_V", "before a vowel"], ["V_", "after a vowel"],
  ["_C", "before a consonant"], ["C_", "after a consonant"], ["_[i e]", "before i or e"],
];
