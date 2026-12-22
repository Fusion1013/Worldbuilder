/** A board as text (RELATIONS.md §10.9): its relations as CSV, or a Mermaid flowchart. What it shows is what goes out. */
import type { Vault } from "../vault.ts";
import type { BoardData } from "./board.ts";

const quote = (s: string) => (/[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
/** A cell a spreadsheet won't run as a formula. */
const cell = (v: unknown) => { const s = v === undefined || v === null ? "" : String(v); return quote(typeof v === "string" && /^[=+\-@\t]/.test(s) ? `'${s}` : s); };

export function boardCsv(vault: Vault, d: BoardData): string {
  const title = new Map(d.nodes.map((n) => [n.id, n.title]));
  const year = (t: number | undefined) => (t === undefined || !Number.isFinite(t) ? "" : vault.calendars.format(t, "year"));
  const marks = d.perspective === "truth" && !vault.player;   // only the GM's own version says what is secret
  const rows = [["from", "relation", "to", "category", "valence", "reasons", "since", "until", ...(marks ? ["known"] : [])].join(",")];
  for (const e of [...d.edges, ...d.ghosts]) {
    const known = !e.rel || e.rel.truth ? (e.secret ? "secret" : "") : e.rel.claim ? "claimed" : "believed";
    rows.push([title.get(e.from), e.label, title.get(e.to), e.category, e.valence, e.reasons.join("; "), year(e.rel?.since), year(e.rel?.until), ...(marks ? [known] : [])].map(cell).join(","));
  }
  return rows.join("\n") + "\n";
}

export function boardMermaid(d: BoardData): string {
  const text = (s: string) => `"${s.replace(/"/g, "#quot;").replace(/[\r\n]+/g, " ")}"`;
  const id = new Map(d.nodes.map((n, i) => [n.id, `n${i}`]));
  const out = [d.family ? "flowchart TD" : "flowchart LR", ...d.nodes.map((n) => `  ${id.get(n.id)}[${text(n.title)}]`)];
  const dotted = new Set(d.ghosts.map((e) => e.id));
  for (const e of [...d.edges, ...d.ghosts]) {
    if (e.derived && !e.parts) continue;
    const arrow = dotted.has(e.id) || e.dash ? (e.directed ? "-.->" : "-.-") : e.directed ? "-->" : "---";
    out.push(`  ${id.get(e.from)} ${arrow}|${text(e.label)}| ${id.get(e.to)}`);
  }
  return out.join("\n") + "\n";
}
