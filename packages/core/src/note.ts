import { parseNote } from "./frontmatter.ts";
import { bodyLinks, propertyLinks } from "./links.ts";
import type { NoteRecord, Place, VaultPath } from "./types.ts";

export interface ParseOptions {
  defaultSpace: string;
  /** Obsidian's templates folder: notes in it are templates, kept as plain notes (no type, no place) even when they carry `type:` for the notes made from them. */
  templatesFolder?: string;
}

const asList = (v: unknown): string[] =>
  v === null || v === undefined ? [] : (Array.isArray(v) ? v : [v]).filter((x) => typeof x === "string" || typeof x === "number").map(String);

const INLINE_TAG = /(?:^|\s)#([\p{L}\p{N}_\-/]*[\p{L}_\-/][\p{L}\p{N}_\-/]*)/gu;

export function parsePlace(data: Record<string, unknown>, defaultSpace: string): { place?: Place; error?: string } {
  if (!("coords" in data) || data.coords === null) return {};
  const c = data.coords;
  if (!Array.isArray(c) || c.length !== 2 || !c.every((n) => typeof n === "number" && Number.isFinite(n))) {
    return { error: "coords must be a list of two numbers, like [1203.5, 884.2]" };
  }
  const space = typeof data.space === "string" && data.space.trim() ? data.space.trim() : defaultSpace;
  return { place: { space, x: c[0], y: c[1] } };
}

export function parseNoteRecord(path: VaultPath, text: string, hash: string, opts: ParseOptions): NoteRecord {
  const p = parseNote(text);
  const data = p.errors.length ? {} : p.data;
  const slash = path.lastIndexOf("/");
  const folder = slash >= 0 ? path.slice(0, slash) : "";
  const title = path.slice(slash + 1).replace(/\.md$/i, "");
  const body = p.split.body;
  // `tags: person, alive` is three tags in Obsidian and Dataview, as is `tags: person alive`
  const tags = new Set(asList(data.tags).flatMap((t) => t.split(/[\s,]+/)).map((t) => t.replace(/^#/, "")).filter(Boolean));
  // inline tags outside code
  const noCode = body.replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]*`/g, "");
  for (const m of noCode.matchAll(INLINE_TAG)) tags.add(m[1]);
  const isTemplate = !!opts.templatesFolder && path.startsWith(opts.templatesFolder + "/");
  const { place, error } = isTemplate ? {} : parsePlace(data, opts.defaultSpace);
  return {
    path, title, folder, hash, text, data,
    errors: p.errors,
    type: !isTemplate && typeof data.type === "string" && data.type.trim() ? data.type.trim() : "note",
    tags: [...tags],
    aliases: asList(data.aliases),
    links: [...propertyLinks(data), ...bodyLinks(body)],
    place,
    placeError: error,
  };
}
