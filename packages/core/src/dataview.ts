/**
 * A Dataview-compatible evaluator for the common DQL subset (design §5.7), so ```dataview blocks
 * show results in Worldbuilder too:
 *
 *   LIST | TABLE [WITHOUT ID] expr [AS "Name"], … | TASK
 *   FROM "folder" | #tag | [[note]] | outgoing([[note]])   (and, or, -, parentheses)
 *   WHERE expr    SORT expr [ASC|DESC], …    GROUP BY expr [AS name]    LIMIT n
 *
 * Fields: frontmatter, inline `key:: value` fields, and `file.name / link / path / folder / tags /
 * aliases / inlinks / outlinks / tasks`. Dated keys are reachable as `row["ruler@1038"]` or by
 * Dataview's canonical name (`ruler1038`). Dates stay text: Worldbuilder writes them zero-padded,
 * so comparing them as text sorts by time. DataviewJS isn't run.
 *
 * Simplification: after GROUP BY, columns are evaluated per row inside each group
 * (`rows.x` and `x` both work), instead of Dataview's list-per-group values.
 */
import type { NoteRecord, VaultPath } from "./types.ts";
import { splitNote } from "./frontmatter.ts";
import { splitLink } from "./links.ts";

export interface DvLink { kind: "link"; path?: VaultPath; target: string; display?: string }
export type DvValue = null | boolean | number | string | DvLink | DvValue[] | { [k: string]: DvValue };

export interface DvTask { text: string; done: boolean; line: number; path: VaultPath }

export type DvResult =
  | { kind: "list"; groups: { key?: DvValue; items: { id?: DvLink; value?: DvValue }[] }[] }
  | { kind: "table"; headers: string[]; withId: boolean; groups: { key?: DvValue; rows: { id: DvLink; cells: DvValue[] }[] }[] }
  | { kind: "task"; groups: { file: DvLink; tasks: DvTask[] }[] }
  | { kind: "error"; message: string };

export interface DvContext {
  notes: Iterable<NoteRecord>;
  resolve(target: string): VaultPath | undefined;
  get(path: VaultPath): NoteRecord | undefined;
  backlinks(path: VaultPath): NoteRecord[];
  /** `wb.here(row, "biome")`: an attribute where the row's note is. Only in Worldbuilder. */
  here?(path: VaultPath, attr: string): string | number | string[] | undefined;
}

// ---------- lexer ----------

type T = { k: "id" | "str" | "num" | "op" | "link" | "tag" | "kw"; v: string; at: number };

const KW = new Set(["list", "table", "task", "from", "where", "sort", "group", "by", "limit", "flatten", "without", "id", "as", "asc", "desc", "ascending", "descending", "and", "or", "true", "false", "null"]);

function lex(src: string): T[] {
  const out: T[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (src.startsWith("//", i)) { while (i < src.length && src[i] !== "\n") i++; continue; }
    if (src.startsWith("[[", i)) {
      const e = src.indexOf("]]", i);
      if (e < 0) throw new Error("a link is missing its ]]");
      out.push({ k: "link", v: src.slice(i + 2, e), at: i }); i = e + 2; continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1, v = "";
      while (j < src.length && src[j] !== c) { if (src[j] === "\\" && j + 1 < src.length) { v += src[j + 1]; j += 2; } else v += src[j++]; }
      if (j >= src.length) throw new Error("a quote isn't closed");
      out.push({ k: "str", v, at: i }); i = j + 1; continue;
    }
    if (c === "#" && /[\p{L}\p{N}_/-]/u.test(src[i + 1] ?? "")) {
      const m = /^#[\p{L}\p{N}_/-]+/u.exec(src.slice(i))!;
      out.push({ k: "tag", v: m[0].slice(1), at: i }); i += m[0].length; continue;
    }
    const num = /^\d+(\.\d+)?/.exec(src.slice(i));
    if (num && !/[\p{L}_]/u.test(src[i + num[0].length] ?? "")) { out.push({ k: "num", v: num[0], at: i }); i += num[0].length; continue; }
    const op = /^(<=|>=|!=|=|<|>|\+|-|\*|\/|%|\(|\)|\[|\]|,|\.|!|&|\|)/.exec(src.slice(i));
    if (op) { out.push({ k: "op", v: op[1], at: i }); i += op[1].length; continue; }
    const id = /^[\p{L}\p{N}_][\p{L}\p{N}_-]*/u.exec(src.slice(i));
    if (id) {
      // "a-b" with no spaces is one identifier in Dataview; trailing "-" isn't
      let v = id[0].replace(/-+$/, "");
      out.push({ k: KW.has(v.toLowerCase()) ? "kw" : "id", v, at: i }); i += v.length; continue;
    }
    throw new Error(`unexpected "${c}"`);
  }
  return out;
}

// ---------- expressions ----------

type Expr =
  | { t: "lit"; v: DvValue }
  | { t: "field"; name: string }
  | { t: "member"; obj: Expr; name: string }
  | { t: "index"; obj: Expr; idx: Expr }
  | { t: "call"; fn: string; args: Expr[] }
  | { t: "un"; op: string; e: Expr }
  | { t: "bin"; op: string; a: Expr; b: Expr }
  | { t: "list"; items: Expr[] };

type Source = { t: "folder"; v: string } | { t: "tag"; v: string } | { t: "in"; v: string } | { t: "out"; v: string } | { t: "not"; s: Source } | { t: "and" | "or"; a: Source; b: Source } | { t: "all" };

interface Query {
  kind: "list" | "table" | "task";
  withId: boolean;
  fields: { e: Expr; name: string }[];
  from: Source;
  steps: ({ t: "where"; e: Expr } | { t: "sort"; keys: { e: Expr; desc: boolean }[] } | { t: "group"; e: Expr; name: string } | { t: "limit"; n: number })[];
}

function exprText(e: Expr): string {
  switch (e.t) {
    case "field": return e.name;
    case "member": return exprText(e.obj) + "." + e.name;
    case "index": return exprText(e.obj) + "[…]";
    case "call": return e.fn + "(…)";
    case "lit": return String(e.v);
    default: return "value";
  }
}

function parseQuery(src: string): Query {
  const toks = lex(src);
  let i = 0;
  const peek = () => toks[i];
  const kw = (w: string, t = peek()) => !!t && (t.k === "kw" || t.k === "id") && t.v.toLowerCase() === w;
  const op = (o: string, t = peek()) => !!t && t.k === "op" && t.v === o;
  const fail = (m: string): never => { throw new Error(m); };
  const expect = (o: string) => { if (!op(o)) fail(`expected "${o}"`); i++; };

  const primary = (): Expr => {
    const t = toks[i++];
    if (!t) return fail("the query ends too early");
    if (t.k === "num") return { t: "lit", v: Number(t.v) };
    if (t.k === "str") return { t: "lit", v: t.v };
    if (t.k === "link") return { t: "lit", v: mkLink(t.v) };
    if (t.k === "kw" && t.v.toLowerCase() === "true") return { t: "lit", v: true };
    if (t.k === "kw" && t.v.toLowerCase() === "false") return { t: "lit", v: false };
    if (t.k === "kw" && t.v.toLowerCase() === "null") return { t: "lit", v: null };
    if (t.k === "op" && t.v === "(") { const e = expr(); expect(")"); return e; }
    if (t.k === "op" && t.v === "[") {
      const items: Expr[] = [];
      while (!op("]")) { items.push(expr()); if (op(",")) i++; else break; }
      expect("]");
      return { t: "list", items };
    }
    if (t.k === "id" || t.k === "kw") {
      if (op("(")) {
        i++;
        const args: Expr[] = [];
        while (!op(")")) { args.push(expr()); if (op(",")) i++; else break; }
        expect(")");
        return { t: "call", fn: t.v.toLowerCase(), args };
      }
      return { t: "field", name: t.v };
    }
    return fail(`unexpected "${t.v}"`);
  };
  const postfix = (): Expr => {
    let e = primary();
    for (;;) {
      if (op(".")) { i++; const n = toks[i++]; if (!n || (n.k !== "id" && n.k !== "kw")) fail("expected a field name after .");
        if (n!.v === "here" && e.t === "field" && e.name === "wb" && op("(")) { i++; const args: Expr[] = []; while (!op(")")) { args.push(expr()); if (op(",")) i++; else break; } expect(")"); e = { t: "call", fn: "wb.here", args }; continue; }
        e = { t: "member", obj: e, name: n!.v }; }
      else if (op("[")) { i++; const idx = expr(); expect("]"); e = { t: "index", obj: e, idx }; }
      else return e;
    }
  };
  const unary = (): Expr => {
    if (op("!")) { i++; return { t: "un", op: "!", e: unary() }; }
    if (op("-")) { i++; return { t: "un", op: "-", e: unary() }; }
    return postfix();
  };
  const level = (ops: string[], next: () => Expr) => (): Expr => {
    let a = next();
    for (;;) {
      const t = peek();
      const o = t && t.k === "op" && ops.includes(t.v) ? t.v : t && (t.k === "kw" || t.k === "id") && ops.includes(t.v.toLowerCase()) ? t.v.toLowerCase() : null;
      if (!o) return a;
      i++;
      a = { t: "bin", op: o === "&" ? "and" : o === "|" ? "or" : o, a, b: next() };
    }
  };
  const mul = level(["*", "/", "%"], unary);
  const add = level(["+", "-"], mul);
  const cmp = level(["=", "!=", "<", "<=", ">", ">="], add);
  const and = level(["and", "&"], cmp);
  const expr = level(["or", "|"], and);

  const source = (): Source => {
    const atom = (): Source => {
      const t = peek();
      if (!t) return fail("FROM needs a source");
      if (op("-") || op("!")) { i++; return { t: "not", s: atom() }; }
      if (op("(")) { i++; const s = sor(); expect(")"); return s; }
      i++;
      if (t.k === "str") return { t: "folder", v: t.v.replace(/^\/+|\/+$/g, "") };
      if (t.k === "tag") return { t: "tag", v: t.v };
      if (t.k === "link") return { t: "in", v: t.v };
      if ((t.k === "id" || t.k === "kw") && t.v.toLowerCase() === "outgoing" && op("(")) { i++; const l = toks[i++]; if (l?.k !== "link") fail("outgoing() needs a [[link]]"); expect(")"); return { t: "out", v: l!.v }; }
      return fail(`FROM doesn't understand "${t.v}"`);
    };
    const sand = (): Source => { let a = atom(); while (kw("and")) { i++; a = { t: "and", a, b: atom() }; } return a; };
    const sor = (): Source => { let a = sand(); while (kw("or")) { i++; a = { t: "or", a, b: sand() }; } return a; };
    return sor();
  };

  const head = toks[i++];
  const kind = head && head.k === "kw" ? head.v.toLowerCase() : "";
  if (kind !== "list" && kind !== "table" && kind !== "task") fail("a Dataview query starts with LIST, TABLE or TASK");
  const q: Query = { kind: kind as Query["kind"], withId: true, fields: [], from: { t: "all" }, steps: [] };
  if (kw("without") && kw("id", toks[i + 1])) { i += 2; q.withId = false; }
  const isClause = () => ["from", "where", "sort", "group", "limit", "flatten"].some((w) => kw(w));
  if (q.kind !== "task") {
    while (peek() && !isClause()) {
      const e = expr();
      let name = exprText(e);
      if (kw("as")) { i++; const n = toks[i++]; if (!n) fail("AS needs a name"); name = n!.v; }
      q.fields.push({ e, name });
      if (op(",")) i++; else break;
    }
    if (q.kind === "list" && q.fields.length > 1) fail("LIST takes one expression");
  }
  while (peek()) {
    if (kw("from")) { i++; q.from = source(); }
    else if (kw("where")) { i++; q.steps.push({ t: "where", e: expr() }); }
    else if (kw("sort")) {
      i++;
      const keys: { e: Expr; desc: boolean }[] = [];
      for (;;) {
        const e = expr();
        let desc = false;
        if (kw("desc") || kw("descending")) { i++; desc = true; } else if (kw("asc") || kw("ascending")) i++;
        keys.push({ e, desc });
        if (op(",")) i++; else break;
      }
      q.steps.push({ t: "sort", keys });
    } else if (kw("group")) {
      i++;
      if (!kw("by")) fail("GROUP needs BY");
      i++;
      const e = expr();
      let name = exprText(e);
      if (kw("as")) { i++; name = toks[i++]?.v ?? name; }
      q.steps.push({ t: "group", e, name });
    } else if (kw("limit")) {
      i++;
      const n = toks[i++];
      if (n?.k !== "num") fail("LIMIT needs a number");
      q.steps.push({ t: "limit", n: Number(n!.v) });
    } else if (kw("flatten")) fail("FLATTEN isn't supported yet");
    else fail(`unexpected "${peek()!.v}"`);
  }
  return q;
}

// ---------- values ----------

const mkLink = (inner: string): DvLink => {
  const { target, display } = splitLink(inner);
  return { kind: "link", target, display };
};
const isLink = (v: unknown): v is DvLink => !!v && typeof v === "object" && (v as DvLink).kind === "link";
const LINK_RE = /^\s*!?\[\[([^\]]+)\]\]\s*$/;

/** Dataview's canonical field name: lower-case, punctuation dropped, spaces to dashes. */
export const canonicalKey = (k: string) => k.toLowerCase().replace(/[^\p{L}\p{N}_\s-]/gu, "").trim().replace(/\s+/g, "-");

function toValue(v: unknown, resolve: (t: string) => VaultPath | undefined): DvValue {
  if (v === undefined || v === null) return null;
  if (typeof v === "string") {
    const m = LINK_RE.exec(v);
    if (m) { const l = mkLink(m[1]); l.path = resolve(l.target); return l; }
    return v;
  }
  if (typeof v === "number" || typeof v === "boolean") return v;
  if (Array.isArray(v)) return v.map((x) => toValue(x, resolve));
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "object") return Object.fromEntries(Object.entries(v as object).map(([k, x]) => [k, toValue(x, resolve)]));
  return String(v);
}

function parseInline(raw: string, resolve: (t: string) => VaultPath | undefined): DvValue {
  const s = raw.trim();
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
  if (s === "true" || s === "false") return s === "true";
  return toValue(s.replace(/^"(.*)"$/, "$1"), resolve);
}

const INLINE = /(?:^|[\s[(])([\p{L}\p{N}_][\p{L}\p{N}_ \-/]*?)::\s*([^\]\n)]*)/gu;
const TASK = /^\s*[-*+]\s+\[(.)\]\s+(.*)$/;

class Page {
  n: NoteRecord;
  private ctx: DvContext;
  private fields: Map<string, DvValue> | null = null;
  private _tasks: DvTask[] | null = null;
  constructor(n: NoteRecord, ctx: DvContext) { this.n = n; this.ctx = ctx; }
  get link(): DvLink { return { kind: "link", target: this.n.title, path: this.n.path }; }
  tasks(): DvTask[] {
    if (!this._tasks) {
      const { body } = splitNote(this.n.text);
      const offset = this.n.text.slice(0, this.n.text.length - body.length).split("\n").length - 1;
      this._tasks = [];
      body.split("\n").forEach((l, k) => { const m = TASK.exec(l); if (m) this._tasks!.push({ text: m[2].trim(), done: m[1] !== " ", line: offset + k, path: this.n.path }); });
    }
    return this._tasks;
  }
  field(name: string): DvValue {
    if (!this.fields) {
      const f = new Map<string, DvValue>();
      const r = (t: string) => this.ctx.resolve(t);
      for (const [k, v] of Object.entries(this.n.data)) { const val = toValue(v, r); f.set(k, val); f.set(canonicalKey(k), val); }
      const { body } = splitNote(this.n.text);
      for (const m of body.replace(/```[\s\S]*?```/g, "").matchAll(INLINE)) {
        const k = m[1].trim();
        if (f.has(k)) continue;
        const val = parseInline(m[2], r);
        f.set(k, val); f.set(canonicalKey(k), val);
      }
      this.fields = f;
    }
    if (name === "file") return this.fileObject();
    return this.fields.get(name) ?? this.fields.get(canonicalKey(name)) ?? null;
  }
  fileObject(): DvValue {
    const n = this.n;
    const r = (t: string) => this.ctx.resolve(t);
    return {
      name: n.title, path: n.path, folder: n.folder, link: this.link, ext: "md",
      tags: n.tags.map((t) => "#" + t), etags: n.tags.map((t) => "#" + t), aliases: n.aliases,
      inlinks: this.ctx.backlinks(n.path).map((b) => ({ kind: "link", target: b.title, path: b.path }) as DvLink),
      outlinks: n.links.map((l) => ({ kind: "link", target: l.target, path: r(l.target) }) as DvLink),
      tasks: this.tasks().map((t) => ({ text: t.text, completed: t.done, line: t.line })),
    };
  }
}

type Row = { page: Page; task?: DvTask };

function truthy(v: DvValue): boolean {
  if (v === null || v === false || v === 0 || v === "") return false;
  if (Array.isArray(v)) return v.length > 0;
  return true;
}

function cmp(a: DvValue, b: DvValue): number {
  if (a === null && b === null) return 0;
  if (a === null) return -1;
  if (b === null) return 1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  if (typeof a === "boolean" && typeof b === "boolean") return Number(a) - Number(b);
  const s = (v: DvValue) => (isLink(v) ? (v.path ?? v.target).toLowerCase() : Array.isArray(v) ? v.map(display).join(", ") : typeof v === "object" ? JSON.stringify(v) : String(v));
  const x = s(a), y = s(b);
  return x < y ? -1 : x > y ? 1 : 0;
}

function equal(a: DvValue, b: DvValue): boolean {
  if (isLink(a) && isLink(b)) return (a.path ?? a.target.toLowerCase()) === (b.path ?? b.target.toLowerCase());
  if (isLink(a) && typeof b === "string") return a.target.toLowerCase() === b.toLowerCase();
  if (isLink(b) && typeof a === "string") return b.target.toLowerCase() === a.toLowerCase();
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, k) => equal(x, b[k]));
  return cmp(a, b) === 0 && typeof a === typeof b;
}

/** Plain text of a value (links by display or name). */
export function display(v: DvValue): string {
  if (v === null) return "";
  if (isLink(v)) return v.display ?? v.target.split("/").pop()!;
  if (Array.isArray(v)) return v.map(display).join(", ");
  if (typeof v === "object") return JSON.stringify(v);
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : String(Math.round(v * 1000) / 1000);
  return String(v);
}

export function runDataview(src: string, ctx: DvContext, self?: NoteRecord): DvResult {
  let q: Query;
  try { q = parseQuery(src); } catch (e) { return { kind: "error", message: (e as Error).message }; }
  try { return execute(q, ctx, self); } catch (e) { return { kind: "error", message: (e as Error).message }; }
}

function execute(q: Query, ctx: DvContext, self?: NoteRecord): DvResult {
  const pages = new Map<VaultPath, Page>();
  const page = (n: NoteRecord) => { let p = pages.get(n.path); if (!p) { p = new Page(n, ctx); pages.set(n.path, p); } return p; };
  const resolveLink = (l: DvLink) => l.path ?? ctx.resolve(l.target);

  // ---- FROM
  const all = [...ctx.notes];
  const match = (s: Source, n: NoteRecord): boolean => {
    switch (s.t) {
      case "all": return true;
      case "folder": return s.v === "" || n.path === s.v + ".md" || n.path.startsWith(s.v + "/");
      case "tag": { const t = s.v.toLowerCase(); return n.tags.some((x) => x.toLowerCase() === t || x.toLowerCase().startsWith(t + "/")); }
      case "in": { const p = ctx.resolve(mkLink(s.v).target); return !!p && n.links.some((l) => ctx.resolve(l.target) === p); }
      case "out": { const p = ctx.resolve(mkLink(s.v).target); const src = p ? ctx.get(p) : undefined; return !!src && src.links.some((l) => ctx.resolve(l.target) === n.path); }
      case "not": return !match(s.s, n);
      case "and": return match(s.a, n) && match(s.b, n);
      case "or": return match(s.a, n) || match(s.b, n);
    }
  };
  let rows: Row[] = [];
  for (const n of all) {
    if (!match(q.from, n)) continue;
    if (q.kind === "task") for (const t of page(n).tasks()) rows.push({ page: page(n), task: t });
    else rows.push({ page: page(n) });
  }

  // ---- expressions
  const thisPage = self ? page(self) : undefined;
  const member = (obj: DvValue, name: string): DvValue => {
    if (obj === null) return null;
    if (isLink(obj)) {
      const p = resolveLink(obj);
      const n = p ? ctx.get(p) : undefined;
      return n ? page(n).field(name) : null;
    }
    if (Array.isArray(obj)) return obj.map((x) => member(x, name)).flat() as DvValue;
    if (typeof obj === "object") return (obj as Record<string, DvValue>)[name] ?? (obj as Record<string, DvValue>)[canonicalKey(name)] ?? null;
    return null;
  };
  const evalE = (e: Expr, r: Row): DvValue => {
    switch (e.t) {
      case "lit": { const v = e.v; if (isLink(v) && !v.path) return { ...v, path: ctx.resolve(v.target) }; return v; }
      case "list": return e.items.map((x) => evalE(x, r));
      case "field": {
        if (e.name === "this") return thisPage ? (Object.fromEntries([["file", thisPage.fileObject()]]) as DvValue) : null;
        if (e.name === "row") return { __row: true } as unknown as DvValue;
        if (e.name === "rows") return { __rows: true } as unknown as DvValue;
        if (r.task) {
          const t = r.task;
          const tf: Record<string, DvValue> = { text: t.text, completed: t.done, checked: t.done, status: t.done ? "x" : " ", line: t.line };
          if (e.name in tf) return tf[e.name];
        }
        return r.page.field(e.name);
      }
      case "member": {
        if (e.obj.t === "field" && e.obj.name === "this" && thisPage) return e.name === "file" ? thisPage.fileObject() : thisPage.field(e.name);
        if (e.obj.t === "field" && (e.obj.name === "rows" || e.obj.name === "row")) return evalE({ t: "field", name: e.name }, r);
        return member(evalE(e.obj, r), e.name);
      }
      case "index": {
        if (e.obj.t === "field" && (e.obj.name === "row" || e.obj.name === "rows")) {
          const k = evalE(e.idx, r);
          return r.page.field(String(k));
        }
        const o = evalE(e.obj, r), k = evalE(e.idx, r);
        if (Array.isArray(o) && typeof k === "number") return o[k < 0 ? o.length + k : k] ?? null;
        if (typeof k === "string") return member(o, k);
        return null;
      }
      case "un": { const v = evalE(e.e, r); return e.op === "!" ? !truthy(v) : typeof v === "number" ? -v : null; }
      case "bin": {
        if (e.op === "and") return truthy(evalE(e.a, r)) && truthy(evalE(e.b, r));
        if (e.op === "or") return truthy(evalE(e.a, r)) || truthy(evalE(e.b, r));
        const a = evalE(e.a, r), b = evalE(e.b, r);
        switch (e.op) {
          case "=": return equal(a, b);
          case "!=": return !equal(a, b);
          case "<": return a !== null && b !== null && cmp(a, b) < 0;
          case "<=": return a !== null && b !== null && cmp(a, b) <= 0;
          case ">": return a !== null && b !== null && cmp(a, b) > 0;
          case ">=": return a !== null && b !== null && cmp(a, b) >= 0;
          case "+": return typeof a === "number" && typeof b === "number" ? a + b : display(a) + display(b);
          case "-": return typeof a === "number" && typeof b === "number" ? a - b : null;
          case "*": return typeof a === "number" && typeof b === "number" ? a * b : null;
          case "/": return typeof a === "number" && typeof b === "number" && b !== 0 ? a / b : null;
          case "%": return typeof a === "number" && typeof b === "number" && b !== 0 ? a % b : null;
        }
        return null;
      }
      case "call":
        if (e.fn === "wb.here") { const a = e.args.length > 1 ? evalE(e.args[1], r) : null; return typeof a === "string" ? ctx.here?.(r.page.n.path, a) ?? null : null; }
        return call(e.fn, e.args.map((x) => evalE(x, r)));
    }
  };

  // ---- steps, in order
  let groups: { key?: DvValue; rows: Row[] }[] | null = null;
  for (const st of q.steps) {
    if (st.t === "where") {
      if (groups) groups = groups.map((g) => ({ ...g, rows: g.rows.filter((r) => truthy(evalE(st.e, r))) })).filter((g) => g.rows.length);
      else rows = rows.filter((r) => truthy(evalE(st.e, r)));
    } else if (st.t === "sort") {
      const sorter = (a: Row, b: Row) => {
        for (const k of st.keys) { const c = cmp(evalE(k.e, a), evalE(k.e, b)); if (c) return k.desc ? -c : c; }
        return 0;
      };
      if (groups) {
        const byKey = st.keys.every((k) => k.e.t === "field" && (k.e.name === "key" || k.e.name === "group"));
        if (byKey) groups.sort((a, b) => { const c = cmp(a.key ?? null, b.key ?? null); return st.keys[0].desc ? -c : c; });
        else for (const g of groups) g.rows.sort(sorter);
      } else rows.sort(sorter);
    } else if (st.t === "group") {
      const m = new Map<string, { key: DvValue; rows: Row[] }>();
      for (const r of groups ? groups.flatMap((g) => g.rows) : rows) {
        const key = evalE(st.e, r);
        const id = isLink(key) ? "l:" + (key.path ?? key.target) : JSON.stringify(key);
        if (!m.has(id)) m.set(id, { key, rows: [] });
        m.get(id)!.rows.push(r);
      }
      groups = [...m.values()];
    } else if (st.t === "limit") {
      if (groups) groups = groups.slice(0, st.n); else rows = rows.slice(0, st.n);
    }
  }
  const final = groups ?? [{ key: undefined, rows }];

  if (q.kind === "task") {
    const byFile = new Map<VaultPath, { file: DvLink; tasks: DvTask[] }>();
    for (const r of final.flatMap((g) => g.rows)) {
      if (!byFile.has(r.page.n.path)) byFile.set(r.page.n.path, { file: r.page.link, tasks: [] });
      byFile.get(r.page.n.path)!.tasks.push(r.task!);
    }
    return { kind: "task", groups: [...byFile.values()] };
  }
  if (q.kind === "list") {
    return {
      kind: "list",
      groups: final.map((g) => ({ key: g.key, items: g.rows.map((r) => ({ id: q.withId ? r.page.link : undefined, value: q.fields[0] ? evalE(q.fields[0].e, r) : undefined })) })),
    };
  }
  return {
    kind: "table", withId: q.withId,
    headers: [...(q.withId ? ["File"] : []), ...q.fields.map((f) => f.name)],
    groups: final.map((g) => ({ key: g.key, rows: g.rows.map((r) => ({ id: r.page.link, cells: q.fields.map((f) => evalE(f.e, r)) })) })),
  };
}

function call(fn: string, a: DvValue[]): DvValue {
  const s = (v: DvValue) => display(v);
  const list = (v: DvValue): DvValue[] => (Array.isArray(v) ? v : v === null ? [] : [v]);
  const nums = (v: DvValue[]) => v.flatMap(list).filter((x): x is number => typeof x === "number");
  switch (fn) {
    case "contains": {
      const [h, n] = a;
      if (Array.isArray(h)) return h.some((x) => equal(x, n) || (typeof x === "string" && typeof n === "string" && x.includes(n)));
      if (isLink(h)) return equal(h, n);
      return s(h).includes(s(n));
    }
    case "icontains": return s(a[0]).toLowerCase().includes(s(a[1]).toLowerCase());
    case "econtains": return Array.isArray(a[0]) ? a[0].some((x) => equal(x, a[1])) : equal(a[0], a[1]);
    case "length": return Array.isArray(a[0]) ? a[0].length : a[0] === null ? 0 : typeof a[0] === "object" && !isLink(a[0]) ? Object.keys(a[0]).length : s(a[0]).length;
    case "lower": return s(a[0]).toLowerCase();
    case "upper": return s(a[0]).toUpperCase();
    case "round": { const x = a[0]; if (typeof x !== "number") return null; const d = typeof a[1] === "number" ? a[1] : 0; return Math.round(x * 10 ** d) / 10 ** d; }
    case "number": { if (typeof a[0] === "number") return a[0]; const m = /-?\d+(\.\d+)?/.exec(s(a[0])); return m ? Number(m[0]) : null; }
    case "string": return s(a[0]);
    case "link": return { kind: "link", target: s(a[0]), display: a[1] !== undefined && a[1] !== null ? s(a[1]) : undefined };
    case "choice": return truthy(a[0]) ? a[1] ?? null : a[2] ?? null;
    case "default": return a[0] === null || a[0] === undefined ? a[1] ?? null : a[0];
    case "nonnull": return list(a[0]).filter((x) => x !== null);
    case "sum": return nums(a).reduce((x, y) => x + y, 0);
    case "min": { const n = nums(a); return n.length ? Math.min(...n) : null; }
    case "max": { const n = nums(a); return n.length ? Math.max(...n) : null; }
    case "average": { const n = nums(a); return n.length ? n.reduce((x, y) => x + y, 0) / n.length : null; }
    case "join": return list(a[0]).map(s).join(a[1] !== undefined ? s(a[1]) : ", ");
    case "startswith": return s(a[0]).startsWith(s(a[1]));
    case "endswith": return s(a[0]).endsWith(s(a[1]));
    case "replace": return s(a[0]).split(s(a[1])).join(s(a[2]));
    case "regexmatch": try { return new RegExp("^(?:" + s(a[0]) + ")$").test(s(a[1])); } catch { return false; }
    case "regextest": try { return new RegExp(s(a[0])).test(s(a[1])); } catch { return false; }
    case "typeof": { const v = a[0]; return v === null ? "null" : isLink(v) ? "link" : Array.isArray(v) ? "array" : typeof v === "object" ? "object" : typeof v; }
    case "list": case "array": return a;
    case "reverse": return [...list(a[0])].reverse();
    case "sort": return [...list(a[0])].sort(cmp);
    case "date": return a[0] === null ? null : s(a[0]);
  }
  throw new Error(`unknown function ${fn}()`);
}

/** ```dataview blocks in a note body: their text and the body line they start on. */
export function dataviewBlocks(body: string): { query: string; from: number; to: number; js: boolean }[] {
  const out: { query: string; from: number; to: number; js: boolean }[] = [];
  const lines = body.split("\n");
  for (let k = 0; k < lines.length; k++) {
    const m = /^\s*(`{3,}|~{3,})\s*(dataview|dataviewjs)\s*$/i.exec(lines[k]);
    if (!m) continue;
    const fence = m[1];
    let e = k + 1;
    while (e < lines.length && !lines[e].trim().startsWith(fence)) e++;
    out.push({ query: lines.slice(k + 1, e).join("\n"), from: k, to: Math.min(e, lines.length - 1), js: m[2].toLowerCase() === "dataviewjs" });
    k = e;
  }
  return out;
}
