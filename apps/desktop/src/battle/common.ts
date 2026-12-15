import { parseDocument } from "yaml";
import {
  compileScenario, newScenario, writeScenario, type Compiled, type Mutation, type NoteRecord, type Pt, type Scale, type Scenario, type Vault,
} from "@worldbuilder/core";
import { colorOf } from "../mapstyle.ts";
import { metresPerUnit } from "../scenariodraw.ts";
import { freeName } from "../shapeedit.ts";

export const CONFIG = "_worldbuilder/config.yaml";
export const SIDE_COLORS = ["#2e6fd1", "#c0392b", "#2a9d8f", "#e9c46a", "#8e44ad", "#e76f51", "#6c757d"];

export type Run = (label: string, ms: Mutation[]) => Promise<boolean>;

/** Compile a scenario the way the vault does (for drafts while dragging). */
export function compileFor(vault: Vault, n: NoteRecord, s: Scenario): Compiled | string {
  return compileScenario(s, vault.scenarioDayOf(n, s));
}

/** The mutation that writes a scenario over its file (fails if the file changed meanwhile). */
export function saveMutation(vault: Vault, path: string, s: Scenario): Mutation {
  return { kind: "setText", path, text: writeScenario(s), baseText: vault.fileText(path) };
}

export function sideColor(vault: Vault, s: Scenario) {
  const ids = Object.keys(s.sides);
  return (side?: string) => (side && s.sides[side]?.color) || (side ? SIDE_COLORS[ids.indexOf(side) % SIDE_COLORS.length] ?? "#adb5bd" : "#adb5bd");
}

export function sideName(vault: Vault, s: Scenario, side?: string): string {
  if (!side) return "No side";
  const d = s.sides[side];
  if (d?.name) return d.name;
  const f = d?.faction?.match(/\[\[([^\]|#]+)/)?.[1];
  return f ? (vault.get(vault.resolve(f) ?? "")?.title ?? f) : side;
}

const linkPath = (vault: Vault, v?: string) => { const m = v?.match(/\[\[([^\]|#]+)/); return m ? vault.resolve(m[1].trim()) : undefined; };
export { linkPath };

/** The note's narrative: its level-2 headings (or level 1 below the title) with their text. */
export function narrative(n: NoteRecord): { heading: string; text: string }[] {
  const body = n.text.replace(/^---\n[\s\S]*?\n---\n?/, "");
  const lines = body.split("\n");
  const levels = lines.map((l) => /^(#{1,6})\s+(.+?)\s*#*$/.exec(l)).filter(Boolean).map((m) => m![1].length);
  const want = levels.includes(2) ? 2 : levels.filter((x) => x === 1).length > 1 ? 1 : 2;
  const out: { heading: string; text: string }[] = [];
  let cur: { heading: string; text: string } | null = null;
  for (const l of lines) {
    const m = /^(#{1,6})\s+(.+?)\s*#*$/.exec(l);
    if (m && m[1].length <= want) { cur = m[1].length === want ? { heading: m[2], text: "" } : null; if (cur) out.push(cur); continue; }
    if (cur) cur.text += l + "\n";
  }
  for (const s of out) s.text = s.text.trim();
  return out;
}

/** Plain text of a bit of Markdown for the narrative panel (links shown by name). */
export function plain(md: string): string {
  return md.replace(/!?\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2").replace(/!?\[\[([^\]#|]+)(#[^\]]*)?\]\]/g, "$1").replace(/[*_`]/g, "");
}

/** Which narrative section a phase points at. */
export function phaseSection(n: NoteRecord, sections: { heading: string }[], narrativeLink?: string, phaseName?: string): number {
  const h = narrativeLink?.match(/#([^\]|]+)/)?.[1]?.trim() ?? phaseName;
  if (!h) return -1;
  const i = sections.findIndex((s) => s.heading.toLowerCase() === h.toLowerCase());
  return i;
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "battle";
const folderOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
const join = (f: string, n: string) => (f ? `${f}/${n}` : n);

/** Sides from the note's `sides` (or the participants that are factions or armies). */
export function suggestSides(vault: Vault, n: NoteRecord): Scenario["sides"] {
  const list = (v: unknown) => (Array.isArray(v) ? v : v ? [v] : []).filter((x): x is string => typeof x === "string");
  let links = list(n.data.sides);
  if (!links.length) links = list(n.data.participants).filter((l) => { const p = linkPath(vault, l); const t = p ? vault.get(p)?.type : undefined; return !!t && (vault.schemas.isA(t, "faction") || vault.schemas.isA(t, "army")); });
  const out: Scenario["sides"] = {};
  links.slice(0, 6).forEach((l, i) => {
    const p = linkPath(vault, l);
    const t = p ? vault.get(p) : undefined;
    const id = slug(t?.title ?? l.replace(/\[\[|\]\]/g, "")).split("-").filter((w) => !["the", "of", "kingdom", "house"].includes(w))[0] ?? `side${i + 1}`;
    out[out[id] ? `${id}${i}` : id] = { faction: `[[${t?.title ?? l.replace(/\[\[|\]\]/g, "")}]]`, color: typeof t?.data.color === "string" ? t.data.color : SIDE_COLORS[i] };
  });
  return out;
}

export interface SetupChoice {
  scale: Scale;
  /** An existing space, or "new" for a new battlefield map anchored at the note. */
  space: string;
  start: string;   // "06:00"
  end: string;     // "14:00"
  sides: Scenario["sides"];
  /** For a new battlefield: width and height in metres. */
  size?: [number, number];
}

/** Everything needed to give a history note a scenario (and maybe a battlefield map). */
export function setupMutations(vault: Vault, n: NoteRecord, ch: SetupChoice): { ms: Mutation[]; space: string } | string {
  const nt = vault.time.noteTime(n);
  if (!nt.dated) return "Give the note a date (fc-date) first: the scenario starts on that day.";
  const cal = nt.calendar;
  const date = vault.calendars.fc(nt.from, "day", cal);
  const folder = folderOf(n.path);
  const ms: Mutation[] = [];
  let space = ch.space;
  if (space === "new") {
    if (!n.place) return "Place the note on a map first: its battlefield is anchored there.";
    const parent = n.place.space;
    const skirmish = ch.scale === "skirmish";
    const units = skirmish ? "ft" : "m";
    const [wm, hm] = ch.size ?? (skirmish ? [36.576, 24.384] : [3000, 2000]);   // 120 × 80 ft, or 3 × 2 km
    const w = wm / metresPerUnit(units), h = hm / metresPerUnit(units);
    const pu = metresPerUnit(vault.spaceDef(parent).units);
    const ew = wm / pu, eh = hm / pu;
    const r = (x: number) => Math.round(x * 1000) / 1000;
    let name = slug(n.title.replace(/^(battle|fight|skirmish|siege) (of|at) /i, "")) + (skirmish ? "-map" : "-field");
    while (vault.config.spaces[name]) name += "-2";
    const prev = vault.fileText(CONFIG);
    const doc = parseDocument(prev ?? "");
    doc.setIn(["spaces", name], doc.createNode({ units, parent, anchor: `[[${n.title}]]`, extent: [[r(n.place.x - ew / 2), r(n.place.y - eh / 2)], [r(n.place.x + ew / 2), r(n.place.y + eh / 2)]], bounds: [[0, 0], [r(w), r(h)]] }, { flow: true }));
    ms.push({ kind: "setText", path: CONFIG, text: doc.toString({ lineWidth: 0 }), baseText: prev });
    const mapTitle = skirmish ? `${n.title} - Map` : `${n.title.replace(/^Battle of /i, "")} Field`;
    const mapPath = join(vault.maps()[0] ? folderOf(vault.maps()[0].path) : "Maps", `${mapTitle}.md`);
    if (!vault.get(mapPath)) {
      const grid = skirmish ? `grid: square\ngrid-size: 5\n` : "";
      ms.push({ kind: "create", path: mapPath, text: `---\ntype: map\nspace: ${name}\nmap-kind: battle\nbounds: [[0, 0], [${r(w)}, ${r(h)}]]\ndate: "${date}"\n${grid}---\n# ${mapTitle}\n\nThe battlefield of [[${n.title}]].\n` });
    }
    ms.push({ kind: "setProperty", path: n.path, key: "battle-map", value: `[[${mapTitle}]]` });
    space = name;
  }
  const file = freeName(vault, folder, slug(n.title), ".scenario.json");
  const s = newScenario({ note: `[[${n.title}]]`, space, scale: ch.scale, start: `${date}T${ch.start}`, end: ch.scale === "skirmish" ? undefined : ch.end });
  s.sides = ch.sides;
  ms.push({ kind: "create", path: join(folder, file), text: writeScenario(s) });
  ms.push({ kind: "setProperty", path: n.path, key: "scenario", value: `[[${file}]]` });
  return { ms, space };
}

/** A unit promoted to a note: `Units/<name>.md`, linked back from the scenario. */
export function promoteUnitMutations(vault: Vault, s: Scenario, unitId: string, scenarioPath: string): { ms: Mutation[]; s: Scenario } | string {
  const u = s.units.find((x) => x.id === unitId);
  if (!u) return "No such unit.";
  if (u.note) return `${u.name} is already a note.`;
  const path = `Units/${u.name.replace(/[\\/:*?"<>|#^[\]]/g, "")}.md`;
  if (vault.get(path)) return `There's already a note ${path}.`;
  const faction = u.side ? s.sides[u.side]?.faction : undefined;
  const type = u.kind === "army" ? "army" : vault.schemas.resolve("unit") ? "unit" : "army";
  const props = [`type: ${type}`, faction ? `faction: "${faction}"` : "", u.kind && type === "unit" ? `kind: ${u.kind}` : "", u.strength !== undefined ? `strength: ${u.strength}` : ""].filter(Boolean).join("\n");
  const n: Scenario = JSON.parse(JSON.stringify(s));
  n.units.find((x) => x.id === unitId)!.note = `[[${u.name}]]`;
  return { ms: [{ kind: "create", path, text: `---\n${props}\n---\n# ${u.name}\n` }, saveMutation(vault, scenarioPath, n)], s: n };
}

export const fmtNum = (n: number) => Math.round(n).toLocaleString();
export function download(name: string, blob: Blob) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
export const typeColorOf = colorOf;
export type { Pt };
