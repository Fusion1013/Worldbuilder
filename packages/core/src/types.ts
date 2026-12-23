/** Paths are always vault-relative, with forward slashes: "Places/Varn.md". */
export type VaultPath = string;

export interface FileEntry { path: VaultPath; mtime: number; size: number }
export interface FileContent { text: string; hash: string }

export type WriteResult =
  | { ok: true; hash: string }
  | { ok: false; reason: "conflict"; current: FileContent | null }   // file isn't what the caller expected
  | { ok: false; reason: "error"; message: string };

/**
 * Everything the core needs from the outside world. Implemented by the Tauri backend (Rust),
 * by a Node implementation (dev bridge, scripts) and in memory (tests).
 * Hashes are opaque strings computed by the implementation; the core only compares them.
 */
export interface FileService {
  /** All files in the vault (notes, attachments and the `_worldbuilder` folder), skipping dot-folders and temp files. */
  list(): Promise<FileEntry[]>;
  /** null if the file doesn't exist. */
  read(path: VaultPath): Promise<FileContent | null>;
  /** Several files in one call (much faster over IPC/HTTP). Unreadable or missing files come back as null. */
  readMany?(paths: VaultPath[]): Promise<(FileContent | null)[]>;
  /**
   * Atomic write. `expectHash`: a hash = only write if the file currently has that hash;
   * null = only write if the file doesn't exist; undefined = write unconditionally.
   */
  write(path: VaultPath, text: string, expectHash?: string | null): Promise<WriteResult>;
  /** Atomic, unconditional write of a binary file (icon overrides and other assets). */
  writeBinary?(path: VaultPath, data: Uint8Array): Promise<WriteResult>;
  /** The bytes of an attachment, where there is a quicker way than fetching `assetUrl`. */
  readBinary?(path: VaultPath): Promise<Uint8Array>;
  /** Move to the vault's .trash folder (Obsidian's convention). Fails with "conflict" if the hash differs. */
  trash(path: VaultPath, expectHash?: string): Promise<WriteResult>;
  /** Changed paths (created, modified or deleted), already debounced by the implementation. */
  watch(onChange: (paths: VaultPath[]) => void): () => void;
  /** URL the UI can load an image from (map backgrounds). */
  assetUrl(path: VaultPath): string;
}

export interface Place { space: string; x: number; y: number; /** Shown through from this space, which the place's own space echoes (PLANES.md §4.5). */ echo?: string }

export interface LinkRef {
  target: string;            // as written, without alias/heading: "Varn" or "Places/Varn"
  display?: string;
  heading?: string;
  embed: boolean;
  source: "body" | `property:${string}`;
  line?: number;             // body line (0-based) for body links
}

export interface NoteRecord {
  path: VaultPath;
  title: string;             // file name without .md
  folder: string;
  hash: string;
  text: string;
  data: Record<string, unknown>;   // parsed frontmatter ({} if none or invalid)
  errors: string[];                // frontmatter parse errors
  type: string;
  tags: string[];
  aliases: string[];
  links: LinkRef[];
  place?: Place;
  placeError?: string;
}
