// How a property is called on screen (UX review 2 §4.3): its field's label, else what is usual for the key,
// else the key as words. The file keeps its key, which the tooltips show.
import type { FieldDef, Vault } from "@worldbuilder/core";

const USUAL: Record<string, string> = {
  "fc-date": "Date", "fc-start": "Start", "fc-end": "End", "fc-calendar": "Calendar", "fc-display-name": "Name on the calendar", "fc-anchor": "Dated relative to",
  "date-precision": "How exact the date is", "name-lang": "Name's language", "name-meaning": "What the name means", "name-words": "Words in the name",
  "map-kind": "Kind of map", "map-hidden": "Hidden on the map", coords: "Position", bounds: "Size", space: "Map space", "revealed-in": "Revealed in", secret: "GM only",
  "found-in": "Found in", "not-found-in": "Not found in", "played-on": "Played on", "lang-data": "Language file",
};
const ABOUT: Record<string, string> = {
  coords: "Where it is on its map, as x and y", bounds: "The map's width and height, in its own units", space: "Which map its position is on", secret: "Players don't see this note",
  "revealed-in": "The session in which players learned of it", aliases: "Other names that links can use", tags: "Labels to filter by", "fc-calendar": "The calendar its dates are written in",
  occurs: "When it happens, if it happens again", lasts: "How long it takes", "not-needed": "Expected fields this note goes without",
};

/** `part-of` → Part of. A key with capitals or spaces is somebody's own wording and stays as it is. */
export const keyWords = (key: string) => (/^[a-z0-9]+([-_][a-z0-9]+)*$/.test(key) ? (key[0].toUpperCase() + key.slice(1)).replace(/[-_]/g, " ") : key);

export function fieldName(vault: Vault, type: string, key: string): string {
  const at = key.indexOf("@"), base = at > 0 ? key.slice(0, at) : key;
  const s = vault.schemas.resolve(type), label = s?.fields.find((f) => f.name === base)?.label;
  const date = base === "fc-date" || base === "fc-start" ? s?.dates?.start : base === "fc-end" ? s?.dates?.end : undefined;
  return (label ?? date ?? USUAL[base] ?? keyWords(base)) + (at > 0 ? ` from ${key.slice(at + 1)}` : "");
}

/** What a field is for, in a few words: what its type file says, else what kind of value it takes. */
export function fieldAbout(key: string, f?: FieldDef): string {
  if (f?.description) return f.description;
  if (ABOUT[key]) return ABOUT[key];
  if (!f) return "";
  const kinds = f.target?.length ? f.target.join(" or ") : "note";
  switch (f.type) {
    case "link": return `A link to a ${kinds}${f.relation ? ` (${f.relation})` : ""}`;
    case "links": return `Links to ${f.target?.length ? kinds : "other"} notes${f.relation ? ` (${f.relation})` : ""}`;
    case "enum": return f.values?.length ? f.values.slice(0, 5).join(", ") + (f.values.length > 5 ? "…" : "") : "One of a list";
    case "number": return `A number${f.temporal ? " that changes over time" : ""}`;
    case "bool": return "Yes or no";
    case "date": return "A date";
    case "image": return "A picture";
    case "where": return "Places that match a rule";
    default: return "Text";
  }
}

/** The tooltip of a field's name: its key, and what it's for. */
export const fieldTip = (key: string, f?: FieldDef) => { const a = fieldAbout(key, f); return a ? `${key}: ${a}` : key; };
