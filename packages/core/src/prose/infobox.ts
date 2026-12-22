/** Rows of an infobox callout that say something else than the note's property (PROSE-TO-STRUCTURE.md §5.6). */
import { splitNote } from "../frontmatter.ts";
import { linkTarget } from "../linking.ts";
import { splitLink } from "../links.ts";
import type { Mutation } from "../mutations.ts";
import type { FieldDef } from "../schema.ts";
import type { NoteRecord, VaultPath } from "../types.ts";
import type { Vault } from "../vault.ts";
import { isFilled } from "../workbench/expected.ts";
import { inWorkbench } from "../workbench/settings.ts";
import { asRead } from "./sentences.ts";
import { mark } from "./dates.ts";
import { sameNote } from "./names.ts";
import { sentenceHash } from "./settings.ts";
import { reject } from "./suggest.ts";

export interface BoxDifference {
  id: string;
  note: VaultPath;
  /** The row's label, and the property it stands for. */
  label: string;
  key: string;
  /** What each says, as a reader sees it. `property` is "" when it is empty. */
  box: string;
  property: string;
  line: number;
  hash: string;
  /** What the property would become; undefined when the row can't be read as one, such as a name without a note. */
  value?: unknown;
  /** Only the GM sees the property, so its value can't be copied to the text. */
  secret: boolean;
}

/** Labels that go by another name in the properties. */
const ALSO: Record<string, string[]> = { legislative: ["legislature"], formed: ["fc-date"], founded: ["fc-date"], dissolved: ["fc-end"], estimatedpopulation: ["population"], race: ["species"] };
const FIELD = "infobox";
const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
/** Nothing filled in: "?", "-", "N/A", "00", "0 APC", or a list of what could go there. */
const BLANK = /^(?:[-–—_\s]*|n\/a|none|tbd|0+|0 \p{L}{2,4}|.*\?.*)$/iu;
const words = (s: string) => asRead(s.replace(/<br\s*\/?>/gi, " ")).replace(/[*_]/g, "").toLowerCase().replace(/[^\p{L}\p{N}%]+/gu, " ").trim();
const listOf = (v: unknown): unknown[] => (v === null || v === undefined || v === "" ? [] : Array.isArray(v) ? v : [v]);

interface Row { label: string; text: string; line: number; from: number; to: number }
/** Rows of every infobox callout, `| **Label** | value |`, with where the value is in the body. */
export function infoboxRows(body: string): Row[] {
  const out: Row[] = [];
  let inside = false, at = 0;
  body.split("\n").forEach((raw, i) => {
    const ln = raw.replace(/\r$/, "");
    if (!/^\s*>/.test(ln)) inside = false;
    else if (/^\s*>\s*\[![\w-]+/.test(ln)) inside = /^\s*>\s*\[!infobox/i.test(ln);
    const m = inside ? /^(\s*>\s*\|\s*\*\*(.+?)\*\*\s*\|\s*)(.*?)\s*\|\s*$/.exec(ln) : null;
    if (m) out.push({ label: m[2].trim(), text: m[3], line: i + 1, from: at + m[1].length, to: at + m[1].length + m[3].length });
    at += raw.length + 1;
  });
  return out;
}

/** Every name a link or a plain word answers to: the note it leads to, its heading and its text. */
function answers(vault: Vault, s: string): Set<string> {
  const m = /\[\[([^\]\n]+)\]\]/.exec(s), l = m ? splitLink(m[1]) : { target: s.trim(), heading: undefined, display: undefined };
  const path = vault.resolveLoose(l.target);
  return new Set([...(path ? ["/" + path] : []), ...[l.target.split("/").pop()!, l.heading, l.display].filter((x): x is string => !!x).map(plain)]);
}
const meets = (a: Set<string>, b: Set<string>) => [...a].some((x) => b.has(x));

/** What a row says as a value of this field, or undefined when it can't be read as one. */
function read(vault: Vault, f: FieldDef | undefined, key: string, raw: string): unknown {
  const s = raw.replace(/\\\|/g, "|").trim();
  if (key === "fc-date" || key === "fc-end") { const d = vault.calendars.parse(s); return "error" in d ? undefined : vault.calendars.fc(d.from, d.precision); }
  if (f?.type === "number") return /^(?:\d{1,3}(?:[.,' ]\d{3})+|\d+)$/.test(s) ? Number(s.replace(/\D/g, "")) : undefined;
  if (f?.type === "enum") return f.values?.find((v) => plain(String(v)) === plain(s));
  if (f?.type === "link" || f?.type === "links") {
    const parts = s.match(/\[\[[^\]]+\]\]/g) ?? s.split(/\s*,\s*/).filter(Boolean);
    const found = parts.map((x) => (x.startsWith("[[") ? x : vault.resolveLoose(x) ? `[[${linkTarget(vault, vault.resolveLoose(x)!)}]]` : undefined));
    if (found.includes(undefined) || (f.type === "link" && found.length !== 1)) return undefined;
    return f.type === "links" ? found : found[0];
  }
  return f?.type === "text" || !f ? s.replace(/<br\s*\/?>\s*/gi, "; ").replace(/\*/g, "") : undefined;
}

function same(vault: Vault, f: FieldDef | undefined, value: unknown, raw: string, has: unknown): boolean {
  if (f?.type === "link" || f?.type === "links") {
    const s = raw.replace(/\\\|/g, "|"), box = (s.match(/\[\[[^\]]+\]\]/g) ?? s.split(/\s*,\s*/)).map((x) => answers(vault, x)), own = listOf(has).map((x) => answers(vault, String(x)));
    return box.length === own.length && box.every((b) => own.some((o) => meets(b, o)));
  }
  if (value !== undefined && f?.type !== "text") return String(value).toLowerCase() === String(has).toLowerCase();
  return words(raw.replace(/\\\|/g, "|")) === words(listOf(has).join(", "));
}

const cache = new WeakMap<Vault, { version: number; prose: unknown; list: (BoxDifference & { said: boolean })[] }>();

export function infoboxDifferences(vault: Vault, opts: { scope?: (n: NoteRecord) => boolean; rejected?: boolean } = {}): BoxDifference[] {
  if (vault.player) return [];
  let had = cache.get(vault);
  if (!had || had.version !== vault.version || had.prose !== vault.prose) cache.set(vault, (had = { version: vault.version, prose: vault.prose, list: find(vault) }));
  return had.list.filter((d) => d.said === !!opts.rejected && (!opts.scope || opts.scope(vault.get(d.note)!)));
}

function find(vault: Vault) {
  const out: (BoxDifference & { said: boolean })[] = [];
  for (const n of vault.notes.values()) {
    if (!/\[!infobox/i.test(n.text) || !inWorkbench(vault, n)) continue;
    const fields = vault.schemas.resolve(n.type)?.fields ?? [], done = new Set<string>();
    for (const r of infoboxRows(splitNote(n.text).body)) {
      if (BLANK.test(r.text)) continue;
      const names = [plain(r.label), ...(ALSO[plain(r.label)] ?? []).map(plain)];
      const key = [...fields.map((f) => f.name), "fc-date", "fc-end"].find((k) => names.includes(plain(k)));
      // a property with dated values has more to say than one row can
      if (!key || done.has(key) || Object.keys(n.data).some((k) => k.startsWith(key + "@"))) continue;
      const f = fields.find((x) => x.name === key), dated = key === "fc-date" || key === "fc-end";
      // "130.000 in 1350 APC" is about that year
      if (!dated && mark(vault, { text: r.text, names: [] }).dates.length) continue;
      const value = read(vault, f, key, r.text), has = n.data[key], filled = isFilled(vault, has);
      if (value === undefined && f?.type !== "link" && f?.type !== "links") continue;
      done.add(key);
      if (filled && same(vault, f, value, r.text, has)) continue;
      const box = asRead(r.text.replace(/\\\|/g, "|")), property = filled ? asRead(listOf(has).join(", ")) : "";
      const hash = sentenceHash(`${box} / ${property}`);
      out.push({ id: `${n.path}|infobox|${key}`, note: n.path, label: r.label, key, box, property, line: r.line, hash, ...(value !== undefined ? { value } : {}), secret: vault.isSecretProperty(n, key),
        said: vault.prose.rejected.some((x) => x.field === FIELD && x.value === key && sameNote(vault, x.note, n.path) && x.said.includes(hash)) });
    }
  }
  return out.sort((a, b) => a.note.localeCompare(b.note) || a.line - b.line);
}

const again = (vault: Vault, d: BoxDifference) => infoboxDifferences(vault).find((x) => x.id === d.id && x.hash === d.hash);

/** Give the property what the infobox says. */
export function boxToProperty(vault: Vault, d: BoxDifference): Mutation[] {
  const x = again(vault, d);
  return x?.value === undefined ? [] : [{ kind: "setProperty", path: d.note, key: d.key, value: x.value }];
}

/** Write the property's value in the infobox. Only that cell changes. */
export function propertyToBox(vault: Vault, d: BoxDifference): Mutation[] {
  const n = vault.get(d.note);
  if (!n || !again(vault, d) || d.secret || !d.property) return [];
  const body = splitNote(n.text).body, r = infoboxRows(body).find((x) => x.line === d.line)!;
  const dot = /\d([.,' ])\d{3}/.exec(r.text)?.[1];
  const v = n.data[d.key];
  const text = typeof v === "number" ? (dot ? String(v).replace(/\B(?=(\d{3})+$)/g, dot) : String(v))
    : d.key.startsWith("fc-") ? dateOf(vault, String(v)) : listOf(v).join(", ").replace(/\s*\n\s*/g, " ").replace(/\\?\|/g, "\\|");
  return [{ kind: "setBody", path: d.note, body: body.slice(0, r.from) + text + body.slice(r.to), baseBody: body }];
}
const dateOf = (vault: Vault, s: string) => { const d = vault.calendars.parse(s); return "error" in d ? s : vault.calendars.format(d.from, d.precision); };

/** Both are meant to be there, or (`on` false) not after all. It is listed again when either changes. */
export function leaveBoxMutations(vault: Vault, d: BoxDifference, on: boolean): Mutation[] {
  return reject(vault, [{ note: d.note, field: FIELD, value: d.key, said: [d.hash], same: (r) => r.field === FIELD && r.value === d.key && sameNote(vault, r.note, d.note) }], on);
}
