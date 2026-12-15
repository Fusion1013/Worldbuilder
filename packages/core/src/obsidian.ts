/**
 * Obsidian property types (design §4.6). Obsidian keeps the widget type of each property in
 * `.obsidian/types.json`; Worldbuilder adds entries for the fields of its schemas, so a number
 * field gets a number widget there too. It only adds keys that aren't set: what the user chose in
 * Obsidian stays. This is the only file under `.obsidian/` Worldbuilder writes.
 */
import type { FieldType } from "./schema.ts";
import type { Vault } from "./vault.ts";

export const OBSIDIAN_TYPES_PATH = ".obsidian/types.json";
export type ObsidianType = "text" | "multitext" | "number" | "checkbox" | "date" | "datetime" | "aliases" | "tags";

/** A schema field type as an Obsidian property type; undefined: leave it to Obsidian. */
export function obsidianTypeOf(t: FieldType): ObsidianType | undefined {
  switch (t) {
    case "number": return "number";
    case "bool": return "checkbox";
    case "links": return "multitext";
    // dates are in the world's calendars ("1012-03-04", "1012"): Obsidian's date widget would
    // reject them, and inferring a number for "1012" would rewrite it
    case "text": case "enum": case "link": case "image": case "shape": case "date": return "text";
    // [x, y] numbers: a multitext widget would turn them into strings
    case "coords": return undefined;
  }
}

/** Keys Worldbuilder itself uses, whatever the schemas say. */
const BUILT_IN: Record<string, ObsidianType> = {
  "fc-date": "text", "fc-start": "text", "fc-end": "text", "fc-calendar": "text", "space": "text", "shape": "text",
  "secret": "checkbox", "revealed-in": "text", "scenario": "text", "art": "text", "date-precision": "text",
};

export interface TypesPlan {
  /** Entries to add. */
  add: [string, ObsidianType][];
  /** Keys Obsidian already types differently from the schema: left as they are. */
  differ: { key: string; obsidian: string; schema: ObsidianType }[];
  /** A key typed differently by two schemas: the first type wins. */
  conflicts: { key: string; types: ObsidianType[] }[];
  /** The file's new text (unchanged if nothing is added). */
  text: string;
  error?: string;
}

/** What syncing would change, given the current `.obsidian/types.json` (null if there is none). */
export function planObsidianTypes(vault: Vault, current: string | null): TypesPlan {
  let doc: { types?: Record<string, string> } & Record<string, unknown> = { types: {} };
  if (current && current.trim()) {
    try {
      const j = JSON.parse(current);
      if (!j || typeof j !== "object" || Array.isArray(j)) throw new Error("not an object");
      doc = j;
      if (!doc.types || typeof doc.types !== "object") doc.types = {};
    } catch (e) {
      return { add: [], differ: [], conflicts: [], text: current, error: `${OBSIDIAN_TYPES_PATH} can't be read (${(e as Error).message}); nothing will be changed` };
    }
  }
  const have = doc.types!;
  // what the schemas want, key by key
  const want = new Map<string, ObsidianType[]>();
  const put = (k: string, t: ObsidianType) => { const l = want.get(k) ?? want.set(k, []).get(k)!; if (!l.includes(t)) l.push(t); };
  for (const [k, t] of Object.entries(BUILT_IN)) put(k, t);
  for (const type of vault.schemas.types()) {
    for (const f of vault.schemas.resolve(type)?.fields ?? []) {
      const t = obsidianTypeOf(f.type);
      if (t) put(f.name, t);
    }
  }
  // dated versions in use (population@1030) are keys of their own in Obsidian
  for (const n of vault.notes.values()) {
    for (const k of Object.keys(n.data)) {
      const at = k.indexOf("@");
      if (at <= 0) continue;
      const base = want.get(k.slice(0, at));
      if (base) put(k, base[0]);
    }
  }
  const add: [string, ObsidianType][] = [], differ: TypesPlan["differ"] = [], conflicts: TypesPlan["conflicts"] = [];
  for (const [k, ts] of [...want].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (ts.length > 1 && !k.includes("@")) conflicts.push({ key: k, types: ts });
    if (k in have) { if (have[k] !== ts[0]) differ.push({ key: k, obsidian: have[k], schema: ts[0] }); continue; }
    add.push([k, ts[0]]);
  }
  if (!add.length) return { add, differ, conflicts, text: current ?? "" };
  doc.types = { ...have, ...Object.fromEntries(add) };
  return { add, differ, conflicts, text: JSON.stringify(doc, null, 2) + "\n" };
}

/** Add the missing entries to `.obsidian/types.json`. Does nothing if the config turns it off. */
export async function syncObsidianTypes(vault: Vault): Promise<TypesPlan & { written: boolean }> {
  const cur = await vault.fs.read(OBSIDIAN_TYPES_PATH);
  const plan = planObsidianTypes(vault, cur?.text ?? null);
  if (!vault.config.obsidianTypes || plan.error || !plan.add.length || vault.player) return { ...plan, written: false };
  const r = await vault.fs.write(OBSIDIAN_TYPES_PATH, plan.text, cur ? cur.hash : null);
  if (!r.ok) return { ...plan, error: `Couldn't write ${OBSIDIAN_TYPES_PATH}: ${r.reason === "conflict" ? "it changed meanwhile; try again" : r.message}`, written: false };
  return { ...plan, written: true };
}
