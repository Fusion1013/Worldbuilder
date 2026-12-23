import { writeArt, writeShapeFile, type ArtDoc, type Cursor, type MultiPoly, type Mutation, type NoteRecord, type Shape, type Vault } from "@worldbuilder/core";
import { worldRange } from "./timeui.ts";

/** A file-name stem from a title ("Port Salen" -> "port-salen"). */
const slug = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9.]+/g, "-").replace(/^-+|-+$/g, "") || "shape";
const folderOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
const join = (folder: string, name: string) => (folder ? `${folder}/${name}` : name);

/** A file name that no other vault file has (links to sidecars go by name). */
export function freeName(vault: Vault, folder: string, base: string, ext: string): string {
  let name = `${base}${ext}`, k = 2;
  while (vault.resolveAsset(name) || vault.fileText(join(folder, name)) !== null) name = `${base}-${k++}${ext}`;
  return name;
}

/**
 * Save a note's shape: rewrite the file in force at the cursor, or create a new file next to the
 * note and link it with `shape`.
 */
export function shapeMutations(vault: Vault, n: NoteRecord, cursor: Cursor, shape: Shape, space: string): Mutation[] {
  const cur = vault.shapeAt(n, cursor);
  if (cur) {
    const base = vault.fileText(cur.path);
    return [{ kind: "setText", path: cur.path, text: writeShapeFile({ ...cur.file, shape, space: cur.file.space ?? space }), baseText: base }];
  }
  const folder = folderOf(n.path);
  const name = freeName(vault, folder, slug(n.title), ".geojson");
  return [
    { kind: "create", path: join(folder, name), text: writeShapeFile({ shape, space, props: {} }) },
    { kind: "setProperty", path: n.path, key: "shape", value: `[[${name}]]` },
  ];
}

/**
 * A new version of a note's shape from the cursor's date (a border change): a copy of the shape in
 * force, linked as `shape@date`. The plain `shape` is the present, so it follows the newest version.
 * If this is the first dated version, the old shape gets a dated key from the note's start (or the
 * start of history), so it still applies before the change.
 */
export function newVersionMutations(vault: Vault, n: NoteRecord, cursor: number, replace?: { shape: Shape; space: string }): Mutation[] | string {
  const cur = vault.shapeAt(n, cursor);
  if (!cur && !replace) return "There's no shape in force at this date to start from.";
  const cal = vault.time.noteTime(n).calendar;
  const date = vault.calendars.fc(Math.floor(cursor), "day", cal);
  const key = `shape@${date}`;
  if (key in n.data) return `${n.title} already has a version on ${date}.`;
  const folder = folderOf(cur?.path ?? n.path);
  const name = freeName(vault, folder, `${slug(n.title)}.${date}`, ".geojson");
  const ms: Mutation[] = [
    { kind: "create", path: join(folder, name), text: writeShapeFile(replace ? { props: {}, ...cur?.file, shape: replace.shape, space: replace.space } : cur!.file) },
    { kind: "setProperty", path: n.path, key, value: `[[${name}]]` },
  ];
  const dated = vault.time.noteTime(n).changes.get("shape") ?? [];
  if (!dated.some((d) => d.day > cursor)) ms.push({ kind: "setProperty", path: n.path, key: "shape", value: `[[${name}]]` });
  if (cur && !dated.length) {
    const start = vault.time.noteTime(n).from;
    const from = Number.isFinite(start) ? vault.calendars.fc(start, "day", cal) : vault.calendars.fc(worldRange(vault)[0], "year", cal);
    if (from !== date) ms.push({ kind: "setProperty", path: n.path, key: `shape@${from}`, value: n.data[cur.key] });
  }
  return ms;
}

/** Save map art: rewrite its file, or create one next to the map note and link it with `art`. */
export function artMutations(vault: Vault, mapPath: string, cursor: Cursor, doc: ArtDoc): Mutation[] {
  const a = vault.artFor(mapPath, cursor);
  if (a.path && !a.from) return [{ kind: "setText", path: a.path, text: writeArt(doc), baseText: vault.fileText(a.path) }];
  const n = vault.get(mapPath)!;
  const folder = folderOf(mapPath);
  const name = freeName(vault, folder, slug(n.title), ".art.json");
  return [
    { kind: "create", path: join(folder, name), text: writeArt(doc) },
    { kind: "setProperty", path: mapPath, key: "art", value: `[[${name}]]` },
  ];
}

/** Turn a drawn river or road into a note with its own shape (it deserves lore). */
export function promoteMutations(vault: Vault, mapPath: string, cursor: Cursor, doc: ArtDoc, name: string, type: string, line: [number, number][], space: string): Mutation[] | string {
  const clean = name.trim();
  if (!clean) return "Give it a name.";
  const folder = "Places";
  const notePath = join(folder, `${clean}.md`);
  if (vault.get(notePath)) return `${notePath} already exists.`;
  const file = freeName(vault, folder, slug(clean), ".geojson");
  return [
    { kind: "create", path: join(folder, file), text: writeShapeFile({ shape: { kind: "line", lines: [line] }, space, props: {} }) },
    { kind: "create", path: notePath, text: `---\ntype: ${type}\nspace: ${space}\nshape: "[[${file}]]"\n---\n# ${clean}\n` },
    ...artMutations(vault, mapPath, cursor, doc),
  ];
}

/**
 * A zone note (an island, a biome…) with a one-time copy of an art outline (GEOGRAPHY.md §3.1).
 * The art stays as it is: from now on the note is the fact, and repainting the map never moves it.
 */
export function zoneFromArtMutations(vault: Vault, name: string, type: string, polys: MultiPoly, space: string): Mutation[] | string {
  const clean = name.trim();
  if (!clean) return "Give it a name.";
  if (/[\\/:*?"<>|#^[\]]/.test(clean)) return "A note name can't contain \\ / : * ? \" < > | # ^ [ or ].";
  const folder = "Places";
  const notePath = join(folder, `${clean}.md`);
  if (vault.get(notePath)) return `${notePath} already exists.`;
  const file = freeName(vault, folder, slug(clean), ".geojson");
  const lines = [`type: ${type}`, ...(space !== vault.defaultSpace ? [`space: ${space}`] : []), `shape: "[[${file}]]"`];
  return [
    { kind: "create", path: join(folder, file), text: writeShapeFile({ shape: { kind: "area", polys }, space, props: {} }) },
    { kind: "create", path: notePath, text: `---\n${lines.join("\n")}\n---\n# ${clean}\n` },
  ];
}

/**
 * A new feature note with its own shape file, in a folder (a part split off another, a subdivision).
 * `from`: the shape applies from that date on (`shape@from`), as for a border change.
 */
export function newFeatureMutations(vault: Vault, o: { folder: string; name: string; type: string; space: string; shape: Shape; props?: Record<string, unknown>; from?: string }): Mutation[] | string {
  const clean = o.name.trim();
  if (!clean) return "Give the new feature a name.";
  if (/[\\/:*?"<>|#^[\]]/.test(clean)) return "A note name can't contain \\ / : * ? \" < > | # ^ [ or ].";
  const notePath = join(o.folder, `${clean}.md`);
  if (vault.get(notePath)) return `${notePath} already exists.`;
  const file = freeName(vault, o.folder, slug(clean), ".geojson");
  const yaml = (v: unknown): string => (typeof v === "string" ? JSON.stringify(v) : Array.isArray(v) ? `[${v.map(yaml).join(", ")}]` : String(v));
  const lines = [`type: ${o.type}`, ...(o.space !== vault.defaultSpace ? [`space: ${o.space}`] : []),
    ...Object.entries(o.props ?? {}).map(([k, v]) => `${k}: ${yaml(v)}`),
    `shape: "[[${file}]]"`, ...(o.from ? [`shape@${o.from}: "[[${file}]]"`] : [])];
  return [
    { kind: "create", path: join(o.folder, file), text: writeShapeFile({ shape: o.shape, space: o.space, props: {} }) },
    { kind: "create", path: notePath, text: `---\n${lines.join("\n")}\n---\n# ${clean}\n` },
  ];
}
