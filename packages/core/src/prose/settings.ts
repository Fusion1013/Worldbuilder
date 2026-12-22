/**
 * What From text remembers (PROSE-TO-STRUCTURE.md §4.2): `_worldbuilder/prose.yaml`. Optional; the first
 * rejection makes it. Players never get this file: a rejected suggestion can name a secret note.
 */
import { isMap, parse as parseYaml, parseDocument, type Document } from "yaml";
import type { Mutation } from "../mutations.ts";
import type { Vault } from "../vault.ts";
import { WB_FOLDER } from "../world.ts";
import type { OwnRule } from "./rules.ts";

export const PROSE_PATH = `${WB_FOLDER}/prose.yaml`;

/** One fact the user turned down, and the sentences it was read from. */
export interface Rejection { note: string; field: string; value: string; said: string[] }

export interface ProseSettings {
  rejected: Rejection[];
  /** Rules switched off, by id. */
  off: string[];
  /** Titles skipped when names are compared: "Archmage". */
  titles: string[];
  /** Types whose text isn't read. */
  leaveOut: string[];
  /** Rules of this world's own. */
  rules: OwnRule[];
  errors: string[];
}

const TITLES = ["Archmage", "Mage", "Master", "Lord", "Lady", "Sir", "Dame", "King", "Queen", "Prince", "Princess", "Duke", "Duchess", "Count", "Countess", "Baron", "Baroness", "Commander", "Captain", "General", "Brother", "Sister", "Father", "Mother"];

export function parseProse(text: string | null): ProseSettings {
  const s: ProseSettings = { rejected: [], off: [], titles: TITLES, leaveOut: ["map"], rules: [], errors: [] };
  if (!text?.trim()) return s;
  let raw: any;
  try { raw = parseYaml(text); } catch (e) { s.errors.push("prose.yaml can't be read: " + (e instanceof Error ? e.message : String(e))); return s; }
  if (raw === null || raw === undefined) return s;
  if (typeof raw !== "object" || Array.isArray(raw)) { s.errors.push("prose.yaml should be a list of settings, like `off: [ based ]`"); return s; }
  const list = (v: unknown, name: string, d: string[]): string[] => {
    if (v === undefined || v === null) return d;
    const xs = Array.isArray(v) ? v : [v];
    if (!xs.every((x) => typeof x === "string" || typeof x === "number")) { s.errors.push(`prose.yaml: ${name} should be a list of names`); return d; }
    return xs.map((x) => String(x).trim()).filter(Boolean);
  };
  s.off = list(raw.off, "off", s.off);
  s.titles = list(raw.titles, "titles", s.titles);
  s.leaveOut = list(raw["leave-out"], "leave-out", s.leaveOut);
  if (raw.rules !== undefined && raw.rules !== null) {
    if (!Array.isArray(raw.rules)) s.errors.push("prose.yaml: rules should be a list");
    else for (const r of raw.rules) {
      const cues = list(r?.cues, "cues", []);
      if (!cues.length || typeof r.field !== "string" || !r.field.trim()) { s.errors.push("prose.yaml: each rule needs a field and cues, like `{ field: patron, cues: [ sworn to ] }`"); continue; }
      s.rules.push({ id: typeof r.id === "string" ? r.id : cues[0].toLowerCase(), field: r.field.trim(), cues, subject: list(r.subject, "subject", []), object: list(r.object, "object", []), on: r.on === "object" ? "object" : "subject" });
    }
  }
  if (raw.rejected !== undefined && raw.rejected !== null) {
    if (!Array.isArray(raw.rejected)) s.errors.push("prose.yaml: rejected should be a list");
    else for (const r of raw.rejected) {
      if (r && typeof r === "object" && typeof r.note === "string" && typeof r.field === "string" && typeof r.value === "string") s.rejected.push({ note: r.note, field: r.field, value: r.value, said: list(r.said, "said", []) });
      else s.errors.push("prose.yaml: each rejected entry needs a note, a field and a value");
    }
  }
  return s;
}

/** Change prose.yaml, or make it. Comments and other settings stay. */
export function editProse(vault: Vault, change: (doc: Document) => void): Mutation[] {
  const prev = vault.fileText(PROSE_PATH);
  if (vault.prose.errors.length) return [];   // don't rewrite a file that couldn't be read
  const doc = parseDocument(prev ?? "# What Workbench > From text remembers (all keys are optional)\n");
  if (!isMap(doc.contents)) { const c = doc.commentBefore; doc.contents = doc.createNode({}) as any; doc.commentBefore = c; }
  change(doc);
  const text = doc.toString({ lineWidth: 0 });
  return text === prev ? [] : [{ kind: "setText", path: PROSE_PATH, text, baseText: prev }];
}

/** Switch a rule off, or on again. */
export function ruleMutations(vault: Vault, rule: string, on: boolean): Mutation[] {
  const rest = vault.prose.off.filter((x) => x !== rule), next = on ? rest : [...rest, rule];
  if (next.length === vault.prose.off.length) return [];
  return editProse(vault, (doc) => { if (next.length) doc.setIn(["off"], doc.createNode(next, { flow: true })); else doc.deleteIn(["off"]); });
}

/** A sentence reduced to its words, so that linking a name or fixing a comma doesn't make it a new one. */
export const sentenceKey = (plain: string): string => plain.normalize("NFC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** A short fingerprint of a sentence (FNV-1a). The letter in front keeps YAML from reading it as a number. */
export function sentenceHash(plain: string): string {
  let h = 0x811c9dc5;
  for (const c of new TextEncoder().encode(sentenceKey(plain))) h = Math.imul(h ^ c, 0x01000193);
  return "s" + (h >>> 0).toString(16).padStart(8, "0");
}
