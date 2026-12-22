/**
 * GEDCOM (RELATIONS.md §10.9), the file genealogy programs share: family trees out (5.5.1), and in
 * as character notes with parents and marriages. Pure: the import returns mutations and says what
 * it left out.
 */
import { newNoteText, type Mutation } from "../mutations.ts";
import type { NoteRecord, VaultPath } from "../types.ts";
import type { Vault } from "../vault.ts";
import { kinField } from "./kin.ts";
import type { Perspective } from "./perspective.ts";

// ---------------------------------------------------------------- out

/** The people among `ids` (notes, or placeholders), with their parents and partners among them. */
export function gedcomOf(vault: Vault, ids: Iterable<string>, perspective?: Perspective): string {
  const g = vault.relationGraph(null, perspective);
  const role = (kind: string) => g.kind(kind)?.layout;
  const inFamily = (id: string) => g.of(id).some((v) => role(v.rel.kind) === "descent" || role(v.rel.kind) === "union");
  const people = [...new Set(ids)].filter((id) => { const n = vault.get(id); return n ? vault.schemas.isA(n.type, "character") : g.nodes.has(id) && inFamily(id); }).sort((a, b) => a.localeCompare(b));
  const no = new Map(people.map((id, i) => [id, `@I${i + 1}@`]));
  const sexOf = (id: string) => { const s = String(vault.get(id)?.data.sex ?? "").toLowerCase(); return s.startsWith("m") ? "M" : s.startsWith("f") ? "F" : undefined; };
  interface Fam { partners: string[]; children: string[]; married?: boolean; since?: number }
  const fams = new Map<string, Fam>();
  const fam = (ps: string[]) => { const key = [...ps].sort().join("\n"); return fams.get(key) ?? fams.set(key, { partners: [...ps].sort(), children: [] }).get(key)!; };
  for (const e of g.edges) if (role(e.kind) === "union" && no.has(e.from) && no.has(e.to)) {
    const f = fam([e.from, e.to]);
    if (g.kind(e.kind)?.unionKind === "marriage") { f.married = true; f.since ??= e.since; }
  }
  const order = new Map<string, number>();
  for (const id of people) {
    const up = g.of(id).filter((v) => role(v.rel.kind) === "descent" && !v.outgoing && no.has(v.other.id));
    // a family has two parents: more (adoptive ones) get a family of their own
    const blood = up.filter((v) => v.rel.variant !== "adoptive" && v.rel.variant !== "foster"), other = up.filter((v) => !blood.includes(v));
    for (const set of [blood, other]) for (let i = 0; i < set.length; i += 2) { const two = set.slice(i, i + 2); order.set(id, two[0].rel.order ?? 0); fam(two.map((v) => v.other.id)).children.push(id); }
  }
  const list = [...fams.values()];
  const year = (d: number) => { const y = vault.calendars.default.fromDay(Math.floor(d)).year; return y > 0 ? String(y) : `${1 - y} B.C.`; };
  const clean = (s: string) => s.replace(/[\r\n]+/g, " ").replace(/@/g, "@@");
  const out = ["0 HEAD", "1 SOUR WORLDBUILDER", "1 GEDC", "2 VERS 5.5.1", "2 FORM LINEAGE-LINKED", "1 CHAR UTF-8"];
  for (const id of people) {
    const n = vault.get(id), t = n && vault.time.noteTime(n), words = (g.nodes.get(id)?.title ?? n?.title ?? id).replace(/\//g, " ").trim().split(/\s+/);
    const last = words.length > 1 ? words.pop()! : "";
    out.push(`0 ${no.get(id)} INDI`, `1 NAME ${clean(words.join(" "))}${last ? ` /${clean(last)}/` : ""}`);
    if (sexOf(id)) out.push(`1 SEX ${sexOf(id)}`);
    if (t?.start) out.push("1 BIRT", `2 DATE ${year(t.start.from)}`);
    if (t?.end) out.push("1 DEAT", `2 DATE ${year(t.end.from)}`);
    list.forEach((f, i) => { if (f.partners.includes(id)) out.push(`1 FAMS @F${i + 1}@`); });
    list.forEach((f, i) => { if (f.children.includes(id)) out.push(`1 FAMC @F${i + 1}@`); });
  }
  list.forEach((f, i) => {
    out.push(`0 @F${i + 1}@ FAM`);
    const wife = f.partners.find((p) => sexOf(p) === "F"), husb = f.partners.find((p) => p !== wife && sexOf(p) === "M") ?? f.partners.find((p) => p !== wife);
    const second = wife ?? f.partners.find((p) => p !== husb);
    if (husb) out.push(`1 HUSB ${no.get(husb)}`);
    if (second) out.push(`1 WIFE ${no.get(second)}`);
    if (f.married) { out.push(f.since === undefined ? "1 MARR Y" : "1 MARR"); if (f.since !== undefined) out.push(`2 DATE ${year(f.since)}`); }
    for (const c of f.children.sort((a, b) => order.get(a)! - order.get(b)!)) out.push(`1 CHIL ${no.get(c)}`);
  });
  out.push("0 TRLR");
  return out.join("\r\n") + "\r\n";
}

// ---------------------------------------------------------------- in

interface Line { tag: string; id?: string; value: string; kids: Line[] }

export function parseGedcom(text: string): { records: Line[] } | { error: string } {
  const records: Line[] = [], stack: Line[] = [];
  let read = 0;
  for (const raw of text.replace(/^\uFEFF/, "").split(/\r\n|\r|\n/)) {
    const m = /^\s*(\d{1,2})\s+(?:(@[^@\s]+@)\s+)?([A-Za-z0-9_]+)(?: (.*))?$/.exec(raw);
    if (!m) { const last = stack.at(-1); if (raw.trim() && last) last.value += "\n" + raw; continue; }
    read++;
    const level = Number(m[1]), line: Line = { tag: m[3].toUpperCase(), id: m[2], value: m[4] ?? "", kids: [] };
    if (level > stack.length) continue;   // skips a level: broken, and there's nothing to hang it on
    stack.length = level;
    const parent = stack.at(-1);
    if (parent && (line.tag === "CONT" || line.tag === "CONC")) { parent.value += (line.tag === "CONT" ? "\n" : "") + line.value; stack.push(line); continue; }
    if (parent) parent.kids.push(line); else records.push(line);
    stack.push(line);
  }
  if (!read || records[0]?.tag !== "HEAD") return { error: "This isn't a GEDCOM file: it should start with a line 0 HEAD" };
  return { records };
}

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

/** A GEDCOM date as this world writes one: the day if its calendar has it, else the year. */
export function gedcomDate(vault: Vault, value: string): { date: string; about: boolean } | undefined {
  const s = value.toUpperCase().replace(/@#[^@]*@/g, " ").trim();
  const about = /^(ABT|CAL|EST|BEF|AFT|BET|FROM|TO|INT)\b/.test(s);
  const m = /(?:(\d{1,2})\s+)?(?:([A-Z]{3})\s+)?(\d{1,5})(?:\/\d{2,4})?(\s*B\.?\s*C\.?)?/.exec(s.replace(/^(ABT|CAL|EST|BEF|AFT|BET|FROM|TO|INT)\b/, "").trim());
  if (!m) return undefined;
  const y = m[4] ? 1 - Number(m[3]) : Number(m[3]);
  const year = y < 0 ? `-${String(-y).padStart(4, "0")}` : String(y).padStart(4, "0");
  const month = m[2] ? MONTHS.indexOf(m[2]) + 1 : 0, two = (x: number) => String(x).padStart(2, "0");
  const tries = [month && m[1] ? `${year}-${two(month)}-${two(Number(m[1]))}` : "", month ? `${year}-${two(month)}` : "", year];
  const date = tries.find((d) => d && !("error" in vault.calendars.parse(d)));
  return date ? { date, about } : undefined;
}

export interface GedcomPlan {
  mutations: Mutation[];
  people: { path: VaultPath; title: string; creates: boolean; gains: string[] }[];
  marriages: number;
  /** What wasn't taken over, and why. */
  warnings: string[];
}

export function planGedcom(vault: Vault, records: Line[], o: { folder?: string; tag?: string } = {}): GedcomPlan {
  const kid = (l: Line | undefined, tag: string) => l?.kids.find((k) => k.tag === tag);
  const all = (l: Line, tag: string) => l.kids.filter((k) => k.tag === tag);
  const warnings: string[] = [], lost = new Map<string, number>();
  const sub = (o.folder ?? "").replace(/[\\:*?"<>|#^[\]]/g, "").split("/").map((x) => x.trim()).filter((x) => x && x !== "." && x !== "..").join("/");
  const inFolder = (base: string) => (sub ? `${base}/${sub}` : base);
  const parentsKey = kinField(vault, "character", "parent") ?? "parents", spouseKey = kinField(vault, "character", "spouse") ?? "spouse";
  interface Person { ref: string; title: string; path: VaultPath; note?: NoteRecord; data: Record<string, unknown>; body: string; born?: string }
  const people = new Map<string, Person>(), taken = new Set<string>();
  const yearOf = (d: unknown) => /^-?\d+/.exec(String(d ?? ""))?.[0];
  for (const r of records) {
    if (r.tag !== "INDI" || !r.id) continue;
    const name = kid(r, "NAME");
    const said = name?.value.replace(/\//g, " ") || [kid(name, "GIVN")?.value, kid(name, "SURN")?.value].filter(Boolean).join(" ");
    const base = said.replace(/@@/g, "@").replace(/[\\/:*?"<>|#^[\]]/g, " ").replace(/\s+/g, " ").trim() || `Unnamed ${r.id.replace(/@/g, "")}`;
    const data: Record<string, unknown> = {};
    const sex = kid(r, "SEX")?.value.trim().toUpperCase();
    if (sex === "M" || sex === "F") data.sex = sex === "M" ? "male" : "female";
    const dates: [string, string][] = [["BIRT", "fc-date"], ["DEAT", "fc-end"]];
    for (const [tag, key] of dates) {
      const v = kid(kid(r, tag), "DATE")?.value;
      if (!v) { if (tag === "DEAT" && kid(r, tag)) warnings.push(`${base} is dead, but the file doesn't say since when`); continue; }
      const d = gedcomDate(vault, v);
      if (!d) { warnings.push(`${base}: the date "${v}" can't be read`); continue; }
      data[key] = d.date;
      if (d.about) data["date-precision"] = "approximate";
    }
    for (const k of r.kids) if (!["NAME", "SEX", "BIRT", "DEAT", "NOTE", "FAMS", "FAMC", "CHAN", "RIN", "REFN", "_UID"].includes(k.tag)) lost.set(k.tag, (lost.get(k.tag) ?? 0) + 1);
    // someone with this name and birth year (or no birth year) is the same person; anyone else is new
    const born = yearOf(data["fc-date"]);
    let title = base, note: NoteRecord | undefined;
    const p = vault.resolve(base), found = p ? vault.get(p) : undefined;
    const year = found && yearOf(found.data["fc-date"]);
    if (found && !taken.has(found.path) && vault.schemas.isA(found.type, "character") && (!born || !year || Number(born) === Number(year))) note = found;
    else {
      const free = (t: string) => !vault.resolve(t) && !taken.has(t.toLowerCase());
      if (!free(title) && born) title = `${base} (${Number(born)})`;
      for (let i = 2; !free(title); i++) title = `${base} ${i}`;
    }
    const path = note?.path ?? `${inFolder("People")}/${title}.md`;
    taken.add(note ? note.path : title.toLowerCase());
    people.set(r.id, { ref: r.id, title: note?.title ?? title, path, note, data, born, body: all(r, "NOTE").map((k) => k.value).filter((v) => v && !/^@[^@]+@$/.test(v)).join("\n\n") });
  }
  const link = (p: Person) => `[[${p.note && vault.resolve(p.title) !== p.path ? p.path.replace(/\.md$/i, "") : p.title}]]`;
  const add = (p: Person, key: string, v: string) => { const cur = (p.data[key] as string[] | undefined) ?? []; if (!cur.includes(v)) p.data[key] = [...cur, v]; };
  const mutations: Mutation[] = [];
  const g = vault.relationGraph(null);
  const names = new Set<string>();
  let marriages = 0;
  for (const r of records) {
    if (r.tag !== "FAM") continue;
    const who = (tag: string) => all(r, tag).map((k) => { const p = people.get(k.value.trim()); if (!p) warnings.push(`A family names ${k.value.trim()}, who isn't in the file`); return p; }).filter((p): p is Person => !!p);
    const partners = [...who("HUSB"), ...who("WIFE")], children = who("CHIL");
    const [a, b] = partners;
    const marr = kid(r, "MARR"), div = kid(r, "DIV");
    if (a && b && a !== b) {
      const known = g.of(a.path).some((v) => v.other.path === b.path && g.kind(v.rel.kind)?.layout === "union");
      const from = marr && gedcomDate(vault, kid(marr, "DATE")?.value ?? ""), to = div && gedcomDate(vault, kid(div, "DATE")?.value ?? "");
      if (known) { /* the vault says so already */ }
      else if (!marr && !div && children.length) warnings.push(`${a.title} and ${b.title} have children, but the file doesn't say they married`);
      else {
        marriages++;
        if (div && !to) warnings.push(`${a.title} and ${b.title} divorced, but the file doesn't say when`);
        if (from || to) {
          const name = `${a.title} - ${b.title} Marriage`;
          let path = `${inFolder("Relations")}/${name}.md`;
          for (let i = 2; vault.get(path) || names.has(path); i++) path = `${inFolder("Relations")}/${name} ${i}.md`;
          names.add(path);
          const data: Record<string, unknown> = { type: "union", partners: [link(a), link(b)] };
          if (from) data["fc-date"] = from.date;
          if (to) data["fc-end"] = to.date;
          if (o.tag) data.tags = [o.tag];
          mutations.push({ kind: "create", path, text: newNoteText(data, "") });
        } else add(a, spouseKey, link(b));
      }
    }
    const undated = children.length > 1 && children.some((c) => !c.born);
    children.forEach((c, i) => {
      if (partners.includes(c)) { warnings.push(`${c.title} is written as their own parent: left out`); return; }
      for (const p of partners) add(c, parentsKey, link(p));
      if (undated && c.data["birth-order"] === undefined) c.data["birth-order"] = i + 1;
    });
  }
  const out: GedcomPlan["people"] = [];
  for (const p of people.values()) {
    if (!p.note) {
      const data: Record<string, unknown> = { type: "character", ...p.data };
      if (o.tag) data.tags = [o.tag];
      mutations.unshift({ kind: "create", path: p.path, text: newNoteText(data, p.body ? `# ${p.title}\n\n${p.body}\n` : "") });
      out.push({ path: p.path, title: p.title, creates: true, gains: Object.entries(p.data).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(", ").replace(/\[\[|\]\]/g, "") : v}`) });
      continue;
    }
    // a note that is there only gains what it lacks
    const gains: string[] = [], n = p.note;
    // what the vault says another way (a relationship note) counts as well
    const ids = new Map([...people.values()].map((x) => [link(x), x.path]));
    const says = (k: string, l: string) => g.of(n.path).some((v) => v.other.id === ids.get(l) && (k === parentsKey ? !v.outgoing && g.kind(v.rel.kind)?.layout === "descent" : g.kind(v.rel.kind)?.layout === "union"));
    for (const [k, v0] of Object.entries(p.data)) {
      const v = (k === parentsKey || k === spouseKey) && Array.isArray(v0) ? v0.filter((l) => !says(k, l)) : v0;
      if (Array.isArray(v) && !v.length) continue;
      if (Object.keys(n.data).some((x) => x === k || x.startsWith(k + "@"))) {
        if (JSON.stringify(n.data[k]) !== JSON.stringify(v) && !(k.startsWith("fc-") && Number(yearOf(n.data[k])) === Number(yearOf(v)))) warnings.push(`${p.title} already has ${k}: the note was kept`);
        continue;
      }
      if (k === "date-precision" || k === "birth-order") continue;
      mutations.push({ kind: "setProperty", path: n.path, key: k, value: v });
      gains.push(k);
    }
    if (gains.length) out.push({ path: p.path, title: p.title, creates: false, gains });
  }
  if (lost.size) warnings.push(`Not taken over: ${[...lost].sort((a, b) => b[1] - a[1]).map(([t, n]) => `${t} (${n})`).join(", ")}`);
  return { mutations, people: out, marriages, warnings: [...new Set(warnings)] };
}
