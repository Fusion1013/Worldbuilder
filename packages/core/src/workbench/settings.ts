/**
 * The workbench's settings (WORKBENCH.md §4.3): `_worldbuilder/workbench.yaml`. Optional; every key has
 * a default. Players never get this file: `ignore-links` can name secrets.
 */
import { isMap, parse as parseYaml, parseDocument, type Document } from "yaml";
import type { Mutation } from "../mutations.ts";
import type { NoteRecord } from "../types.ts";
import type { Vault } from "../vault.ts";
import { WB_FOLDER } from "../world.ts";

export const WORKBENCH_PATH = `${WB_FOLDER}/workbench.yaml`;
/** The property that says what a note is meant to go without (§4.2). */
export const NOT_NEEDED = "not-needed";

export interface CoverageSettings {
  /** The type whose notes are the columns; unset: nation, else region. */
  columns?: string;
  /** The types that are rows. A row counts its subtypes too, unless they have a row of their own. */
  rows: string[];
  /** Subtypes no row counts: gods are characters, but belong to no nation. */
  leaveOut: string[];
  /** The properties that lead to a column, the most telling first. */
  via: string[];
}

export interface WorkbenchSettings {
  /** Folders left out, besides the templates. */
  exclude: string[];
  markers: {
    /** Properties that say a note isn't done. */
    properties: string[];
    /** Placeholder words, as written. */
    text: string[];
    /** File names of placeholder pictures. */
    images: string[];
  };
  /** Wanted targets nobody intends to write. */
  ignoreLinks: string[];
  /** Title endings left off when names are compared: "Overview". */
  nameSuffixes: string[];
  coverage: CoverageSettings;
  /** How long nothing may be dated in a nation's history before it's worth a question: "100y". "0y" never asks. */
  historyGap: string;
  errors: string[];
}

const DEFAULTS = {
  exclude: [] as string[],
  properties: ["todo", "draft"],
  text: ["TBD", "TBA", "TODO", "QUOTE", "IMAGE HERE"],
  images: ["placeholder.png"],
  suffixes: ["Overview"],
  rows: ["city", "character", "faction", "event", "language", "lore"],
  leaveOut: ["deity"],
  via: ["region", "regions", "at", "place", "home", "seat", "base_of_operations", "faction", "house", "part-of"],
};

export function parseWorkbench(text: string | null): WorkbenchSettings {
  const s: WorkbenchSettings = {
    exclude: DEFAULTS.exclude, markers: { properties: DEFAULTS.properties, text: DEFAULTS.text, images: DEFAULTS.images },
    ignoreLinks: [], nameSuffixes: DEFAULTS.suffixes,
    coverage: { rows: DEFAULTS.rows, leaveOut: DEFAULTS.leaveOut, via: DEFAULTS.via }, historyGap: "100y", errors: [],
  };
  if (!text?.trim()) return s;
  let raw: any;
  try { raw = parseYaml(text); } catch (e) { s.errors.push("workbench.yaml can't be read: " + (e instanceof Error ? e.message : String(e))); return s; }
  if (raw === null || raw === undefined) return s;
  if (typeof raw !== "object" || Array.isArray(raw)) { s.errors.push("workbench.yaml should be a list of settings, like `exclude: [ Folder ]`"); return s; }
  const list = (v: unknown, name: string, d: string[]): string[] => {
    if (v === undefined || v === null) return d;
    const xs = Array.isArray(v) ? v : [v];
    if (!xs.every((x) => typeof x === "string" || typeof x === "number")) { s.errors.push(`workbench.yaml: ${name} should be a list of names`); return d; }
    return xs.map((x) => String(x).trim()).filter(Boolean);
  };
  s.exclude = list(raw.exclude, "exclude", s.exclude).map((f) => f.replace(/^\/+|\/+$/g, "")).filter(Boolean);
  const m = raw.markers;
  if (m && typeof m === "object" && !Array.isArray(m)) s.markers = {
    properties: list(m.properties, "markers.properties", s.markers.properties),
    text: list(m.text, "markers.text", s.markers.text),
    images: list(m.images, "markers.images", s.markers.images),
  };
  else if (m !== undefined && m !== null) s.errors.push("workbench.yaml: markers should have properties, text and images");
  s.ignoreLinks = list(raw["ignore-links"], "ignore-links", []);
  s.nameSuffixes = list(raw["name-suffixes"], "name-suffixes", s.nameSuffixes);
  const gap = raw["history-gap"];
  if (typeof gap === "string" && /^\s*\d+(\.\d+)?\s*[ymwd]\s*$/i.test(gap)) s.historyGap = gap.trim();
  else if (gap !== undefined && gap !== null) s.errors.push("workbench.yaml: history-gap should be a length of time, like 100y");
  const c = raw.coverage;
  if (c && typeof c === "object" && !Array.isArray(c)) {
    if (typeof c.columns === "string" && c.columns.trim()) s.coverage.columns = c.columns.trim();
    else if (c.columns !== undefined && c.columns !== null) s.errors.push("workbench.yaml: coverage.columns should be one type");
    s.coverage.rows = list(c.rows, "coverage.rows", s.coverage.rows);
    s.coverage.leaveOut = list(c["leave-out"], "coverage.leave-out", s.coverage.leaveOut);
    s.coverage.via = list(c.via, "coverage.via", s.coverage.via);
  } else if (c !== undefined && c !== null) s.errors.push("workbench.yaml: coverage should have columns, rows, leave-out and via");
  return s;
}

/** Change workbench.yaml, or make it. Comments and other settings stay. */
function editSettings(vault: Vault, change: (doc: Document) => void): Mutation[] {
  const prev = vault.fileText(WORKBENCH_PATH);
  if (vault.workbench.errors.length) return [];   // don't rewrite a file that couldn't be read
  const doc = parseDocument(prev ?? "# What the Workbench leaves out and looks for (all keys are optional)\n");
  if (!isMap(doc.contents)) { const c = doc.commentBefore; doc.contents = doc.createNode({}) as any; doc.commentBefore = c; }
  change(doc);
  const text = doc.toString({ lineWidth: 0 });
  return text === prev ? [] : [{ kind: "setText", path: WORKBENCH_PATH, text, baseText: prev }];
}

/** Choose the columns and rows of the coverage grid. */
export function coverageMutations(vault: Vault, c: { columns: string; rows: string[]; leaveOut: string[] }): Mutation[] {
  return editSettings(vault, (doc) => {
    if (doc.hasIn(["coverage"]) && !isMap(doc.getIn(["coverage"]))) doc.deleteIn(["coverage"]);
    doc.setIn(["coverage", "columns"], c.columns);
    doc.setIn(["coverage", "rows"], doc.createNode(c.rows, { flow: true }));
    doc.setIn(["coverage", "leave-out"], doc.createNode(c.leaveOut, { flow: true }));
  });
}

/** Put a wanted target on `ignore-links`, or take it off. */
export function ignoreLinkMutations(vault: Vault, target: string, on: boolean): Mutation[] {
  const key = linkKey(target);
  const rest = vault.workbench.ignoreLinks.filter((x) => linkKey(x) !== key);
  const next = on ? [...rest, target] : rest;
  if (next.length === vault.workbench.ignoreLinks.length) return [];
  return editSettings(vault, (doc) => { if (next.length) doc.setIn(["ignore-links"], doc.createNode(next)); else doc.deleteIn(["ignore-links"]); });
}

/** A title without its usual ending: "Saxum Sovereignty Overview" is "Saxum Sovereignty". */
export function shortTitle(vault: Vault, title: string): string {
  for (const x of vault.workbench.nameSuffixes) if (title.toLowerCase().endsWith(" " + x.toLowerCase())) return title.slice(0, -x.length - 1);
  return title;
}

/** What a link target is compared by: the file name, without folder, `.md` or case. */
export const linkKey = (target: string): string => target.replace(/\.md$/i, "").split("/").pop()!.trim().normalize("NFC").toLowerCase();

/** Is this note in the templates folder? */
export const isTemplate = (vault: Vault, n: NoteRecord): boolean => { const f = vault.templatesFolder.replace(/\/+$/, ""); return !!f && n.path.startsWith(f + "/"); };

/** Is this note part of the world the workbench looks at: not a template, nor in a folder left out? */
export function inWorkbench(vault: Vault, n: NoteRecord): boolean {
  const under = (f: string) => !!f && n.path.startsWith(f + "/");
  return !isTemplate(vault, n) && !vault.workbench.exclude.some(under);
}

/** What the note says it goes without, in lower case. */
export function notNeededOf(n: NoteRecord): Set<string> {
  const v = n.data[NOT_NEEDED];
  return new Set((Array.isArray(v) ? v : [v]).filter((x) => typeof x === "string").map((x: string) => x.trim().toLowerCase()).filter(Boolean));
}

/** Say that a note is meant to go without these (or, `on` false, that it isn't). */
export function notNeededMutations(n: NoteRecord, keys: string[], on: boolean): Mutation[] {
  const v = n.data[NOT_NEEDED];
  const had = (Array.isArray(v) ? v : v === undefined || v === null || v === "" ? [] : [v]).map(String);
  const want = new Set(keys.map((k) => k.toLowerCase()));
  const rest = had.filter((x) => !want.has(x.trim().toLowerCase()));
  const next = on ? [...rest, ...keys] : rest;
  if (on ? keys.every((k) => notNeededOf(n).has(k.toLowerCase())) : rest.length === had.length) return [];
  return next.length ? [{ kind: "setProperty", path: n.path, key: NOT_NEEDED, value: next }] : [{ kind: "deleteProperty", path: n.path, key: NOT_NEEDED }];
}
