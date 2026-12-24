// What the filter's box and its chips mean, apart from how they look (FilterButton.tsx).
import { compileQuery, type Vault } from "@worldbuilder/core";
import type { FilterState } from "./FilterBar.tsx";

/** Is it written as a query, more than as words to look for? */
export const isQuery = (s: string) => /[=<>()[\]:#"!]|\b(and|or|not|has|in)\b/i.test(s);

/** What's typed in the one box: a word looks in the text, several look for all of them, anything else is a query. */
export function readFilter(vault: Vault, typed: string): { text: string } | { query: string } | { error: string } {
  const s = typed.trim();
  if (/^[\p{L}\p{N}'’_-]*$/u.test(s)) return { text: s };
  const c = compileQuery(s, vault.queryContext());
  if (c.ok) return { query: s };
  return isQuery(s) ? { error: c.error } : { text: s };
}

export interface Chip { key: string; label: string; title?: string; off: Partial<FilterState> }

/** The filters that are on, each with what taking it away changes. */
export function filterChips(f: FilterState, mapDefault?: string): Chip[] {
  const out: Chip[] = [];
  const list = (what: string, key: "types" | "tags" | "regions", mark = "") => {
    if (f[key].length) out.push({ key, label: f[key].length > 2 ? `${f[key].length} ${what}` : f[key].map((x) => mark + x).join(", "), title: f[key].join(", "), off: { [key]: [] } });
  };
  list("types", "types"); list("tags", "tags", "#"); list("regions", "regions");
  if (f.text.trim()) out.push({ key: "text", label: `“${f.text.trim()}”`, off: { text: "" } });
  if (f.advanced.trim()) out.push({ key: "query", label: f.advanced.trim(), title: f.advanced.trim(), off: { advanced: "" } });
  if (f.timeActive) out.push({ key: "now", label: "there at this date", off: { timeActive: false } });
  if (f.timeFrom?.trim() || f.timeTo?.trim()) out.push({ key: "span", label: `${f.timeFrom?.trim() || "…"} to ${f.timeTo?.trim() || "…"}`, off: { timeFrom: "", timeTo: "" } });
  if (f.hideSecret) out.push({ key: "secret", label: "no GM-only", off: { hideSecret: false } });
  if (mapDefault && f.useMapDefault) out.push({ key: "map", label: "this map's filter", title: mapDefault, off: { useMapDefault: false } });
  return out;
}
