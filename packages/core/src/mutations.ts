import { deleteProperty, joinNote, parseNote, setProperty } from "./frontmatter.ts";
import type { VaultPath } from "./types.ts";

/**
 * A change to one file, expressed so it can be replayed on a newer version of the file
 * (when someone else changed it between our read and our write).
 */
export type Mutation =
  | { kind: "setProperty"; path: VaultPath; key: string; value: unknown }
  | { kind: "deleteProperty"; path: VaultPath; key: string }
  /** Replace the body. `baseBody` is the body the edit started from; replay fails if it changed meanwhile. */
  | { kind: "setBody"; path: VaultPath; body: string; baseBody: string }
  | { kind: "create"; path: VaultPath; text: string }
  /** Replace a whole file (settings, schemas). `baseText` is what the edit started from (null = new file). */
  | { kind: "setText"; path: VaultPath; text: string; baseText: string | null }
  | { kind: "trash"; path: VaultPath };

export class MutationError extends Error {}

/** Apply a mutation to the current file text (null = file doesn't exist). Returns the new text (null = delete). */
export function applyMutation(m: Mutation, current: string | null): string | null {
  switch (m.kind) {
    case "create":
      if (current !== null) throw new MutationError(`${m.path} already exists`);
      return m.text;
    case "setText":
      if (current !== m.baseText) throw new MutationError(`${m.path} was changed elsewhere`);
      return m.text;
    case "trash":
      if (current === null) throw new MutationError(`${m.path} doesn't exist`);
      return null;
    case "setProperty":
      if (current === null) throw new MutationError(`${m.path} doesn't exist`);
      return setProperty(current, m.key, m.value);
    case "deleteProperty":
      if (current === null) throw new MutationError(`${m.path} doesn't exist`);
      return deleteProperty(current, m.key);
    case "setBody": {
      if (current === null) throw new MutationError(`${m.path} doesn't exist`);
      const p = parseNote(current);
      if (p.split.body !== m.baseBody) throw new MutationError(`the text of ${m.path} was changed elsewhere`);
      return joinNote({ ...p.split, body: m.body });
    }
  }
}

/** Build the text of a new note: frontmatter from `properties` (in order), then the body. */
export function newNoteText(properties: Record<string, unknown>, body = ""): string {
  let text = body;
  // insert keys one by one through the lossless writer so formatting matches edits made later
  for (const [k, v] of Object.entries(properties)) text = setProperty(text, k, v);
  return text;
}
