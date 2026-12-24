/**
 * Secrets and the player view (design §10).
 *
 * Players never get a filtered *view* of the GM's data: they get a separate, read-only vault
 * built from redacted copies of the files. Whatever renders that vault (the player window, the
 * "preview as player" mode, exports) can't show a secret, because the secret isn't in it.
 *
 * What counts as secret:
 * - notes with `secret: true` or in a `secret-folders` folder, until `revealed-in` names a session
 *   at or before the lens's session;
 * - `> [!secret]` callouts (revealed when the callout's title links to such a session), `%% … %%`
 *   comments and HTML comments;
 * - properties marked `secret: true` in the type schema or listed in `secret-properties`
 *   (revealed with the note's `revealed-in`), with their dated versions and inline fields;
 * - relations the public doesn't know (RELATIONS.md §10.2). What the public wrongly believes reaches
 *   players as plain fact, with nothing to say it isn't, until it is revealed;
 * - links to hidden notes (shown as their display text, or "an unknown place", "someone", "something");
 * - art layers marked `gm`, reference images, assets only GM content uses;
 * - scenario units, areas, points, annotations and moments marked `secret`;
 * - with `hideFuture`, everything after the lens's session: later notes and sessions, later dated
 *   values and end dates.
 */
import { fieldAttr, isField } from "./geography/fields.ts";
import { isEncounterTable } from "./geography/encounters.ts";
import { CALENDARS_FOLDER } from "./calendar.ts";
import { parseDocument, stringify, visit } from "yaml";
import { parseSky, SKY_PATH } from "./almanac/influences.ts";
import { eclipseWord, placedSkies } from "./almanac/sky.ts";
import { lex, type Tok } from "./query.ts";
import { deleteProperty, setProperty, splitNote } from "./frontmatter.ts";
import type { FileContent, FileEntry, FileService, NoteRecord, VaultPath, WriteResult } from "./types.ts";
import { LANG_DATA, PRESETS_FOLDER } from "./language/data.ts";
import { CALENDARIUM_PATHS, isNotePath, isSidecarPath, isWorldFile, Vault } from "./vault.ts";
import { CONFIG_PATH, WB_FOLDER } from "./world.ts";
import { TYPES_FOLDER, withoutExpected } from "./schema.ts";
import { splitLink } from "./links.ts";
import { parseArt, writeArt } from "./art.ts";
import { compileScenario, parseScenario, unitAt, writeScenario, type Keyframe } from "./scenario.ts";
import { fnv1a } from "./memory-file-service.ts";
import { ENVIRONMENT_PATH } from "./environment.ts";
import { SEASONAL, providedKeys } from "./locality.ts";
import { BLEED_RADIUS, BLEED_STRENGTH, BLEEDS_AS, PLANAR_BLEED, PLANAR_STRENGTH, hiddenBleedValues } from "./planes/bleed.ts";
import { isLanguage } from "./language/languages.ts";
import { blockTable, lexiconBlock } from "./language/wordio.ts";
import { redactGloss } from "./language/gloss.ts";
import { heardKey, heardWords, keptBack, redactInline, type PlayerWords } from "./language/inline.ts";
import { partyOf, partyReads } from "./language/people.ts";
import { NAMES } from "./language/placenames.ts";
import { drawnScript, lettersBlock, redactScripts, scriptOfText, writeTokens } from "./language/script.ts";
import { UNDERSTANDS } from "./language/family.ts";
import { LANGUAGES, NOT_SPOKEN_IN, parseSpeech, splitEntry, SPOKEN_IN } from "./language/speech.ts";
import { splitClause } from "./where.ts";
import { isPortal } from "./planes/portals.ts";
import { claimsOf, endId, heldBy, noteKind } from "./relations/perspective.ts";
import { PROSE_PATH } from "./prose/settings.ts";
import { NOT_NEEDED, WORKBENCH_PATH } from "./workbench/settings.ts";
import { findKind } from "./relations/registry.ts";

export interface Lens {
  /** Reveals count up to and including this session note. Undefined: every session so far. */
  session?: VaultPath;
  /** Leave out what happens after the session (its in-world end): later events, values and sessions. */
  hideFuture?: boolean;
}

export interface LensInfo {
  /** Sessions in play order. */
  sessions: NoteRecord[];
  /** Index of the lens's session in `sessions` (-1: none yet). */
  index: number;
  /** World day after which things are left out (hideFuture), or null. */
  cutoff: number | null;
}

const asList = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null || v === "" ? [] : [v]);
const baseKey = (k: string) => (k.includes("@") ? k.slice(0, k.indexOf("@")) : k);
/**
 * Properties that hold a condition (ALMANAC.md §4.5), and what players get in place of one that tells
 * too much. Without `opens` a portal counts as always open, so that one is replaced (PLANES.md §7).
 */
const CONDITION_KEYS: Record<string, { on?: (vault: Vault, n: NoteRecord) => boolean; instead?: string }> = { occurs: {}, opens: { on: isPortal, instead: "unpredictable" } };
const conditionKey = (vault: Vault, n: NoteRecord, base: string) => {
  const c = Object.hasOwn(CONDITION_KEYS, base) ? CONDITION_KEYS[base] : undefined;
  return c && (!c.on || c.on(vault, n)) ? c : undefined;
};
const linkTarget = (s: string) => /^\s*!?\[\[([^\]|#^]+)/.exec(s)?.[1].trim();
const WIKILINK = /(!?)\[\[([^\]\n]+?)\]\]/g;

export function lensInfo(vault: Vault, lens: Lens): LensInfo {
  const sessions = vault.time.sessions(vault.notes.values());
  const index = lens.session ? sessions.findIndex((n) => n.path === lens.session) : sessions.length - 1;
  let cutoff: number | null = null;
  if (lens.hideFuture) {
    const played = sessions.slice(0, index + 1).filter((n) => n.data.flashback !== true && vault.time.noteTime(n).dated);
    const last = played.at(-1);
    if (last) { const t = vault.time.noteTime(last); cutoff = Number.isFinite(t.to) ? t.to : t.from; }
  }
  return { sessions, index, cutoff };
}

/**
 * Works out, for one lens, what players may see. Build it once per lens; it's cheap to query.
 */
export class Redactor {
  readonly info: LensInfo;
  private hidden = new Map<VaultPath, boolean>();
  private order = new Map<VaultPath, number>();

  readonly vault: Vault;
  readonly lens: Lens;

  constructor(vault: Vault, lens: Lens) {
    this.vault = vault; this.lens = lens;
    this.info = lensInfo(vault, lens);
    this.info.sessions.forEach((n, i) => this.order.set(n.path, i));
  }

  /** Does this value (a link, or a list of links) name a session players have reached? */
  revealedBy(v: unknown): boolean {
    const list = Array.isArray(v) ? v : [v];
    return list.some((x) => {
      if (typeof x !== "string") return false;
      const t = linkTarget(x) ?? x.trim();
      const p = this.vault.resolve(t) ?? this.vault.resolveLoose(t);
      const i = p !== undefined ? this.order.get(p) : undefined;
      return i !== undefined && i <= this.info.index;
    });
  }

  /** True if players don't know about this note at all. */
  isHidden(n: NoteRecord): boolean {
    let h = this.hidden.get(n.path);
    if (h !== undefined) return h;
    h = false;
    this.hidden.set(n.path, false);   // notes can name each other
    if (this.vault.isSecret(n) && !this.revealedBy(n.data["revealed-in"])) h = true;
    // encounter tables are the GM's, and a field of a secret attribute shows nothing else
    if (!h && (isEncounterTable(this.vault, n) || (isField(this.vault, n) && this.vault.environment.attributes.get(fieldAttr(n) ?? "")?.secret))) h = true;
    const si = this.order.get(n.path);
    if (!h && si !== undefined && this.lens.session && si > this.info.index) h = true;   // a later session
    if (!h && this.info.cutoff !== null) {
      const t = this.vault.time.noteTime(n);
      if (t.dated && t.from > this.info.cutoff) h = true;
    }
    if (!h && this.vault.schemas.isA(n.type, "relationship")) h = this.tellsTooMuch(n);
    // a board drawn around someone players don't know would name them
    if (!h && n.type === "board") h = ["scope", "bloodline", "center"].some((k) => typeof n.data[k] === "string" && [...(n.data[k] as string).matchAll(WIKILINK)].some((m) => this.hiddenTarget(splitLink(m[2]).target) !== null));
    this.hidden.set(n.path, h);
    return h;
  }

  /** A relationship note about someone players don't know, or one that gives away who a claim is really about. */
  private tellsTooMuch(n: NoteRecord): boolean {
    const known = (v: unknown) => { const p = endId(this.vault, v); const m = p ? this.vault.get(p) : undefined; return !m || !this.isHidden(m); };
    const list = (k: string) => Object.entries(n.data).filter(([x]) => baseKey(x) === k).flatMap(([, v]) => asList(v));
    const members = ["partners", "between", "members"].flatMap(list), from = list("from"), to = list("to");
    const ends = [...members, ...from, ...to];
    if (ends.length > 1 && ends.filter(known).length < 2) return true;
    if (heldBy(this.vault, n).explicit) return false;
    const kind = findKind(this.vault.relations, noteKind(this.vault, n));
    if (!kind) return false;
    return members.some((x) => members.some((y) => x !== y && this.givesAway(kind.id, "any", x, endId(this.vault, y))))
      || from.some((x) => to.some((y) => this.givesAway(kind.id, "from", x, endId(this.vault, y)) || this.givesAway(kind.id, "to", y, endId(this.vault, x))));
  }

  /** Would "`end` is related to `other`" contradict what `end`'s own note lets people believe? */
  private givesAway(kind: string, role: "from" | "to" | "any", end: unknown, other: string | undefined): boolean {
    const p = endId(this.vault, end), n = p ? this.vault.get(p) : undefined;
    if (!n || !other || this.revealedBy(n.data["revealed-in"])) return false;
    return claimsOf(this.vault, n).some((c) => c.kind === kind && c.role === role && !c.others.has(other));
  }

  /** A property's value without the relations that would give a claim away. */
  private hideTruths(n: NoteRecord, key: string, v: unknown): unknown {
    const base = baseKey(key), field = this.vault.schemas.field(n.type, base);
    let tells: (x: unknown) => boolean;
    if (base === "children" && this.vault.schemas.isA(n.type, "relationship")) {
      if (heldBy(this.vault, n).explicit) return v;
      const parent = [...this.vault.relations.kinds.values()].find((k) => k.layout === "descent");
      const partners = ["partners", "between", "members", "from"].flatMap((k) => asList(n.data[k])).map((x) => endId(this.vault, x));
      tells = (x) => !!parent && partners.some((p) => this.givesAway(parent.id, "to", x, p));
    } else if (field?.kind) {
      const kind = findKind(this.vault.relations, field.kind);
      if (!kind) return v;
      tells = (x) => this.givesAway(kind.id, kind.symmetric ? "any" : field.inverse ? "from" : "to", x, n.path);
    } else return v;
    if (!Array.isArray(v)) return tells(v) ? undefined : v;
    return v.filter((x) => !tells(x));
  }

  isHiddenPath(p: VaultPath): boolean { const n = this.vault.get(p); return n ? this.isHidden(n) : false; }

  /** Properties of this note players don't see. */
  secretKeys(n: NoteRecord): Set<string> {
    // sketches (MAP-EDITOR.md §8.6) are GM-only, and so is what the workbench was told a note goes without
    const out = new Set<string>(["secret", "revealed-in", "translated-in", "sketches", LANG_DATA, NOT_NEEDED]);
    const reveal = this.revealedBy(n.data["revealed-in"]);
    // values of secret environment attributes (magic) are GM-only everywhere, revealed or not
    const envSecret = new Set(providedKeys(this.vault, n).filter((p) => this.vault.environment.attributes.get(p.attr)?.secret).map((p) => p.key));
    if (this.vault.environment.attributes.get(PLANAR_BLEED)?.secret) envSecret.add(BLEED_RADIUS).add(BLEEDS_AS);
    if (this.vault.environment.attributes.get(PLANAR_STRENGTH)?.secret) envSecret.add(BLEED_STRENGTH);
    // a claim stands in for the truth: neither goes out under its own name (see redactNote)
    const claims = reveal ? [] : claimsOf(this.vault, n);
    const relationship = this.vault.schemas.isA(n.type, "relationship");
    for (const k of Object.keys(n.data)) {
      const base = baseKey(k);
      // what a date was worked out from is the GM's, and names the other note
      if (k === "fc-anchor") { out.add(k); continue; }
      if (claims.some((c) => c.truth === base || c.field.name === base)) { out.add(k); continue; }
      if (relationship && !reveal && (k === "perspective" || (k === "variant" && String(n.data[k]).trim().toLowerCase() === "claimed"))) { out.add(k); continue; }
      if (n.type === "board" && (k === "perspective" || k === "claims")) { out.add(k); continue; }
      if (envSecret.has(base)) { out.add(k); continue; }
      const secret = this.vault.schemas.field(n.type, base)?.secret === true || this.vault.config.secretProperties.includes(base) || this.vault.secretByKind(n.type, base);
      if (secret && !reveal) out.add(k);
      if (this.info.cutoff !== null && k.includes("@")) {
        const d = this.vault.time.noteTime(n).changes.get(base)?.find((x) => x.key === k);
        if (d && d.day > this.info.cutoff) out.add(k);
      }
    }
    if (this.info.cutoff !== null) {
      const e = this.vault.time.noteTime(n).end;
      if (e && e.from > this.info.cutoff && "fc-end" in n.data) out.add("fc-end");
    }
    return out;
  }

  /** A board's sidecar without the pins of notes players can't see (their paths would name them). */
  redactBoard(text: string): string {
    let raw: any;
    try { raw = JSON.parse(text); } catch { return "{}\n"; }
    const seen = (id: string): boolean => {
      // placeholders are "?<owner>#<text>": known if the owner's own note, as players get it, says so
      if (id.startsWith("?")) {
        const at = id.lastIndexOf(".md#"), n = at > 0 ? this.vault.get(id.slice(1, at + 3)) : undefined;
        return !!n && !!this.redactNote(n)?.toLowerCase().includes(id.slice(at + 4));
      }
      if (id.startsWith("!")) return false;   // a link to nowhere: who links to it isn't known here
      const n = this.vault.get(id);
      return !!n && !this.isHidden(n);
    };
    if (raw?.pins && typeof raw.pins === "object") {
      for (const id of Object.keys(raw.pins)) {
        if (!seen(id)) delete raw.pins[id];
      }
    }
    if (Array.isArray(raw?.collapsed)) raw.collapsed = raw.collapsed.filter((id: unknown) => typeof id === "string" && seen(id));
    return JSON.stringify(raw, null, 2) + "\n";
  }

  private words: PlayerWords | null = null;
  /** What the party knows of languages by now: words they have learned, and what one of them can read. */
  playerWords(): PlayerWords {
    if (this.words) return this.words;
    const { sessions, index, cutoff } = this.info, reached = sessions.slice(0, index + 1), party = partyOf(this.vault, reached), reads = new Map<VaultPath, boolean | undefined>();
    // people learn languages: what counts is what they know at the end of the last session
    const last = reached.filter((n) => n.data.flashback !== true && this.vault.time.noteTime(n).dated).at(-1), t = cutoff ?? (last ? this.vault.time.noteTime(last).from : null);
    return (this.words = { hidden: (p) => { const l = this.vault.get(p); return !l || this.isHidden(l); }, cutoff, heard: heardWords(this.vault, reached), reads: (l) => { if (!reads.has(l)) reads.set(l, partyReads(this.vault, party, l, t)); return reads.get(l); } });
  }

  /** What a link to a hidden note becomes. */
  placeholder(p: VaultPath | undefined): string {
    const n = p ? this.vault.get(p) : undefined;
    if (n && this.vault.schemas.isA(n.type, "place")) return "an unknown place";
    if (n && (this.vault.schemas.isA(n.type, "character") || this.vault.schemas.isA(n.type, "person"))) return "someone";
    return "something";
  }

  private hiddenTarget(target: string): VaultPath | null {
    const p = this.vault.resolve(target) ?? this.vault.resolveLoose(target);
    if (p && this.vault.get(p) && this.isHidden(this.vault.get(p)!)) return p;
    // an asset in a secret folder
    const a = this.vault.resolveAsset(target);
    if (a && this.secretAsset(a)) return a;
    return null;
  }

  secretAsset(a: VaultPath): boolean {
    return this.vault.config.secretFolders.some((f) => a.startsWith(f + "/"));
  }

  /** Text with links to hidden notes replaced; embeds of them removed. */
  redactLinks(text: string): string {
    return text.replace(WIKILINK, (all, bang: string, inner: string) => {
      const link = splitLink(inner);
      const target = link.target.split("^")[0].trim();
      if (!target) return all;
      const hidden = this.hiddenTarget(target);
      if (hidden === null) return all;
      if (bang) return "";
      return link.display || this.placeholder(hidden);
    }).replace(/\[([^\]\n]*)\]\(([^)\s]+)\)/g, (all, label: string, href: string) => {
      if (/^[a-z]+:/i.test(href)) return all;
      const target = decodeURIComponent(href.split("#")[0]).replace(/\.md$/i, "");
      return target && this.hiddenTarget(target) !== null ? label : all;
    });
  }

  /** The note's body, for players. */
  redactBody(n: NoteRecord, body: string): string {
    let b = body.replace(/%%[\s\S]*?%%/g, "").replace(/<!--[\s\S]*?-->/g, "");
    // players have no language files: the words a block shows go out as a table, without the secret ones
    const pw = this.playerWords(), translated = this.revealedBy(n.data["translated-in"]);
    b = b.replace(/^([ \t]*)```wb-lexicon[^\n]*\n([\s\S]*?)^[ \t]*```[ \t]*\r?$/gm, (_, _in: string, code: string) => {
      const hidden = (p: VaultPath) => { const l = this.vault.get(p); return !l || this.isHidden(l); };
      const w = lexiconBlock(this.vault, n.path, code, { players: { cutoff: this.info.cutoff, heard: pw.heard } });
      return typeof w === "string" || hidden(w.lang) ? "" : blockTable(this.vault, { ...w, words: w.words.filter((x) => !hidden(x.lang)) }, hidden);
    });
    b = redactGloss(this.vault, n.path, b, { hidden: pw.hidden, cutoff: pw.cutoff, learned: (l, w) => pw.heard.has(heardKey(l, w.entry.id)), reads: translated ? undefined : pw.reads,
      letters: (g, s, hide, read) => {
        // a text one can read is only shown in its script when it says it is in one
        const p = scriptOfText(this.vault, n) ?? (read ? undefined : drawnScript(this.vault, g.lang, g.t));
        return p && !pw.hidden(p) ? lettersBlock(this.vault, p, writeTokens(this.vault, g.lang, p, s.tokens, hide)) : undefined;
      } });
    b = redactScripts(this.vault, n.path, b, pw.hidden, (l, t) => t.ways.some((a) => keptBack(this.vault, pw, l, a.word)));
    b = redactInline(this.vault, n.path, b, pw, translated);
    // secret callouts: the whole `>` block
    const lines = b.split("\n");
    const out: string[] = [];
    for (let i = 0; i < lines.length; i++) {
      // `\r?`: in a CRLF note every line ends in \r, which `.` does not match
      const m = /^(\s*)>\s*\[!secret\][-+]?\s*(.*?)\r?$/i.exec(lines[i]);
      if (!m) { out.push(lines[i]); continue; }
      let j = i + 1;
      while (j < lines.length && /^\s*>/.test(lines[j])) j++;
      const title = m[2];
      const links = [...title.matchAll(WIKILINK)].map((x) => "[[" + x[2] + "]]");
      if (links.length && this.revealedBy(links)) {
        out.push(`${m[1]}> [!note] Revealed`, ...lines.slice(i + 1, j));
      }
      i = j - 1;
    }
    b = out.join("\n");
    // inline fields of secret properties
    const secret = new Set(this.secretKeys(n));
    // also those written only in the text
    if (!this.revealedBy(n.data["revealed-in"])) {
      for (const k of this.vault.config.secretProperties) secret.add(k);
      for (const f of this.vault.schemas.resolve(n.type)?.fields ?? []) if (f.claims || f.secret || this.vault.secretByKind(n.type, f.name)) secret.add(f.name);
      for (const c of claimsOf(this.vault, n)) secret.add(c.truth);
    }
    const keys = [...secret].filter((k) => k !== "secret" && k !== "revealed-in");
    for (const k of keys) {
      const e = k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      b = b.replace(new RegExp(`^[ \\t]*${e}::.*$\\n?`, "gim"), "").replace(new RegExp(`[\\[(]${e}::[^\\])]*[\\])]`, "gi"), "");
    }
    return this.redactLinks(b).replace(/\n{3,}/g, "\n\n");
  }

  /** A property value for players, or undefined to drop it. */
  redactValue(v: unknown): unknown {
    if (typeof v === "string") {
      const t = linkTarget(v);
      if (t !== undefined && v.trim().startsWith("[[") && v.trim().endsWith("]]") && this.hiddenTarget(t) !== null) return undefined;
      return this.redactLinks(redactInline(this.vault, undefined, v, this.playerWords(), false));
    }
    if (Array.isArray(v)) {
      const out = v.map((x) => this.redactValue(x)).filter((x) => x !== undefined);
      return out;
    }
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, this.redactValue(x)]).filter(([, x]) => x !== undefined));
    return v;
  }

  /**
   * Where languages are spoken, without languages and places players don't know, and without anything in a
   * `secret` role. Undefined: the property isn't about that. It is emptied rather than removed: without a
   * dated value the one before it would seem to go on.
   */
  private redactSpeech(n: NoteRecord, base: string, v: unknown): unknown {
    const list = base === LANGUAGES || base === NAMES || (base === UNDERSTANDS && isLanguage(this.vault, n)), clause = isLanguage(this.vault, n) && (base === SPOKEN_IN || base === NOT_SPOKEN_IN);
    if (!list && !clause) return undefined;
    const known = (x: unknown): unknown => {
      if (typeof x !== "string") return this.redactValue(x);
      if (list) { const e = splitEntry(x); return this.redactLinks(x) !== x || (e && base !== NAMES && parseSpeech(this.vault, e.words).roles.includes("secret")) ? undefined : x; }
      const { abundance, src } = splitClause(x);
      return this.tellsHidden(src) || parseSpeech(this.vault, abundance ?? "").roles.includes("secret") ? undefined : x;
    };
    return Array.isArray(v) ? v.map(known).filter((x) => x !== undefined) : known(v) ?? "";
  }

  /** A zone's values by season, without the properties players don't get. */
  private redactSeasonal(n: NoteRecord, v: unknown): unknown {
    if (!v || typeof v !== "object" || Array.isArray(v)) return v;
    const env = this.vault.environment.attributes, attrOf = new Map(providedKeys(this.vault, n).map((p) => [p.key, p.attr]));
    const shut = this.revealedBy(n.data["revealed-in"]) ? () => false : (k: string) => this.vault.schemas.field(n.type, k)?.secret === true || this.vault.config.secretProperties.includes(k) || this.vault.secretByKind(n.type, k);
    const hidden = (k: string) => !!env.get(attrOf.get(k) ?? k)?.secret || shut(k);
    return Object.fromEntries(Object.entries(v).map(([season, x]) => [season, x && typeof x === "object" ? Object.fromEntries(Object.entries(x).filter(([k]) => !hidden(k))) : x]));
  }

  /** A dated value from after what players have seen. */
  private isLater(n: NoteRecord, k: string): boolean {
    if (this.info.cutoff === null || !k.includes("@")) return false;
    const d = this.vault.time.noteTime(n).changes.get(baseKey(k))?.find((x) => x.key === k);
    return !!d && d.day > this.info.cutoff;
  }

  /** The note file for players, or null if they don't get it. */
  redactNote(n: NoteRecord): string | null {
    if (this.isHidden(n)) return null;
    let text = n.text;
    const gone = new Set<string>();
    for (const k of this.secretKeys(n)) if (k in n.data) {
      // without `opens` a portal would count as open; what only comes later just goes
      const instead = conditionKey(this.vault, n, baseKey(k))?.instead;
      text = instead === undefined || this.isLater(n, k) ? deleteProperty(text, k) : setProperty(text, k, instead);
    }
    // where it comes out says something about a place they don't know
    if (isPortal(this.vault, n) && Object.entries(n.data).some(([k, v]) => baseKey(k) === "leads-to" && (this.secretKeys(n).has(k) || asList(this.redactValue(v)).length < asList(v).length)))
      for (const k of Object.keys(n.data)) if (baseKey(k) === "exit") { text = deleteProperty(text, k); gone.add(k); }
    for (const [k, v] of Object.entries(n.data)) {
      if (this.secretKeys(n).has(k) || gone.has(k)) continue;
      // a condition about something players don't know goes as a whole, in every dated version
      const cond = conditionKey(this.vault, n, baseKey(k));
      if (cond && typeof v === "string" && this.tellsHidden(v)) { text = cond.instead === undefined ? deleteProperty(text, k) : setProperty(text, k, cond.instead); continue; }
      const speech = this.redactSpeech(n, baseKey(k), v);
      if (speech !== undefined) { if (JSON.stringify(speech) !== JSON.stringify(v)) text = setProperty(text, k, speech); continue; }
      const r = this.redactValue(baseKey(k) === SEASONAL ? this.redactSeasonal(n, v) : this.hideTruths(n, k, v));
      if (r === undefined) text = deleteProperty(text, k);
      else if (JSON.stringify(r) !== JSON.stringify(v)) text = setProperty(text, k, r);
    }
    // what people believe goes out as if it were so
    if (!this.revealedBy(n.data["revealed-in"])) for (const c of claimsOf(this.vault, n)) for (const [k, v] of Object.entries(n.data)) {
      if (baseKey(k) !== c.field.name) continue;
      const day = k.includes("@") ? this.vault.time.noteTime(n).changes.get(c.field.name)?.find((x) => x.key === k)?.day : undefined;
      if (this.info.cutoff !== null && day !== undefined && day > this.info.cutoff) continue;
      const r = this.redactValue(v);
      if (r !== undefined && !(Array.isArray(r) && !r.length)) text = setProperty(text, c.truth + k.slice(c.field.name.length), r);
    }
    const sp = splitNote(text);
    const body = this.redactBody(n, sp.body);
    return text.slice(0, text.length - sp.body.length) + body;
  }

  private hiddenWords: Set<string> | null = null;
  /**
   * Does a condition or filter name something players don't know: a hidden note (as a link, or by its
   * name), an eclipse only a hidden note places, or a property they don't get? If it can't be read, yes.
   */
  tellsHidden(src: string): boolean {
    if (this.redactLinks(src) !== src) return true;
    if (!this.hiddenWords) {
      const v = this.vault, words = this.hiddenWords = new Set(v.config.secretProperties.map((x) => x.toLowerCase()));
      for (const t of v.schemas.types()) for (const f of v.schemas.resolve(t)?.fields ?? []) if (f.secret || f.claims || v.secretByKind(t, f.name)) words.add(f.name.toLowerCase());
      for (const [name, a] of v.environment.attributes) if (a.secret) words.add(name.toLowerCase());
      const known = new Set((v.calendars.default.def.doubleEclipses ?? []).map((d) => eclipseWord(d.name))), placed = placedSkies(v).filter((p) => p.kind === "named");
      for (const p of placed) if (!this.isHidden(p.n)) known.add(eclipseWord(p.name));
      for (const p of placed) if (!known.has(eclipseWord(p.name))) words.add(eclipseWord(p.name));
    }
    let toks: Tok[];
    try { toks = lex(src); } catch { return true; }
    return toks.some((t) => "v" in t && typeof t.v === "string" && t.k !== "op" && (this.hiddenWords!.has(t.v.toLowerCase()) || this.hiddenWords!.has(eclipseWord(t.v)) || this.hiddenTarget(t.v) !== null));
  }

  /** The influences marked `known: true`, written anew so that no comment or other key goes along. */
  redactSky(text: string): string {
    const known = parseSky(text).influences.filter((i) => i.known && !this.tellsHidden(i.when) && !(i.on && this.tellsHidden(i.on)));
    return stringify({ influences: known.map(({ at: _, ...i }) => ({ ...i, name: this.redactLinks(i.name), effect: this.redactLinks(i.effect) })) }, { lineWidth: 0 });
  }

  /** A calendar without links to notes players don't know: on a moon or a planet, its note. */
  redactCalendar(text: string): string {
    const raw = parseDocument(text).toJS() as any;
    const hides = (v: unknown) => typeof v === "string" && this.hiddenTarget(splitLink(linkTarget(v) ?? v).target) !== null;
    const at = ["moons", "planets"].flatMap((k) => (Array.isArray(raw?.[k]) ? raw[k] : []).flatMap((x: any, i: number) => (hides(x?.note) ? [[k, i, "note"]] : [])));
    if (!at.length) return text;
    const doc = parseDocument(text);
    for (const p of at) doc.deleteIn(p);
    return doc.toString({ lineWidth: 0 });
  }

  /** The environment vocabulary without its secret attributes (and their defaults), or the names of planes players don't know. */
  redactEnvironment(text: string): string {
    const doc = parseDocument(text);
    if (doc.errors.length) return "";
    const attrs = doc.get("attributes");
    for (const [name, def] of this.vault.environment.attributes) {
      if (!def.secret) continue;
      if (attrs && typeof (attrs as any).delete === "function") (attrs as any).delete(name);
      if (doc.hasIn(["defaults", name])) doc.deleteIn(["defaults", name]);
    }
    // rules, travel costs and the description's text, without what players don't get
    const secret = (a: string | undefined) => !!a && !!this.vault.environment.attributes.get(a)?.secret, hiddenValue = (v: string) => { const as = [...this.vault.environment.attributes.values()].filter((a) => a.parents.has(v)); return as.length > 0 && as.every((a) => a.secret); };
    const rules = doc.get("rules") as any, runs = new Map(this.vault.environment.rules.map((r) => [r.at, r]));
    let cut = false;
    if (rules && Array.isArray(rules.items)) {
      const keep = rules.items.filter((_: unknown, i: number) => { const r = runs.get(i); return !!r && !(r.when && this.tellsHidden(r.when)) && !this.tellsHidden(JSON.stringify(r.name)) && !Object.keys(r.set ?? {}).some(secret) && !secret(r.table?.x) && !secret(r.table?.y) && !secret(r.table?.set); });
      cut = keep.length < rules.items.length;
      rules.items = keep;
    }
    for (const v of this.vault.environment.travel.costs.keys()) if (hiddenValue(v) && doc.hasIn(["travel", "costs", v])) { doc.deleteIn(["travel", "costs", v]); cut = true; }
    if (typeof doc.get("describe") === "string" && (this.redactLinks(String(doc.get("describe"))) !== doc.get("describe") || [...this.vault.environment.attributes.values()].some((a) => a.secret && String(doc.get("describe")).includes(a.name)))) { doc.delete("describe"); cut = true; }
    if (cut) { doc.comment = doc.commentBefore = null; visit(doc, { Node: (_, n) => { n.comment = null; n.commentBefore = null; } }); }
    const gone = hiddenBleedValues(this.vault, (n) => this.isHidden(n)), at = ["attributes", PLANAR_BLEED];
    if (gone.size && doc.hasIn(at)) {
      // what is listed under one that goes moves up in its place
      const keep = (x: unknown): unknown[] => (Array.isArray(x) ? x.flatMap(keep) : x && typeof x === "object" ? Object.entries(x).flatMap(([k, v]) => { const under = keep(v); return gone.has(k) ? under : [{ [k]: under }]; }) : x === null || x === undefined || gone.has(String(x)) ? [] : [x]);
      const def = (doc.toJS() as any).attributes[PLANAR_BLEED];
      for (const k of ["values", "order"]) if (def?.[k] !== undefined) doc.setIn([...at, k], doc.createNode(keep(def[k])));
      if (gone.has(String(doc.getIn(["defaults", PLANAR_BLEED])))) doc.deleteIn(["defaults", PLANAR_BLEED]);
      // a comment can name them too
      doc.comment = doc.commentBefore = null;
      visit(doc, { Node: (_, n) => { n.comment = null; n.commentBefore = null; } });
    }
    return doc.toString({ lineWidth: 0 });
  }

  redactConfig(text: string): string {
    const doc = parseDocument(text);
    for (const k of ["bookmarks", "filters", "secret-folders", "secret-properties"]) doc.delete(k);
    const spaces = doc.get("spaces") as any;
    if (spaces && typeof spaces.items === "object") {
      // a space's name can give away the plane it is on, so it goes too unless players have something there
      const used = new Set([this.vault.defaultSpace]), gone = new Set<string>();
      for (const n of this.vault.notes.values()) if (!this.isHidden(n)) for (const [k, v] of Object.entries(n.data)) if (baseKey(k) === "space" && typeof v === "string" && !this.secretKeys(n).has(k)) used.add(v.trim());
      for (const it of [...spaces.items]) {
        const anchor = it.value?.get?.("anchor");
        const t = typeof anchor === "string" ? linkTarget(anchor) ?? anchor : undefined;
        if (t && this.hiddenTarget(t) !== null) { gone.add(String(it.key)); spaces.delete(it.key); continue; }
        const plane = it.value?.get?.("plane"), pt = typeof plane === "string" ? linkTarget(plane) ?? plane : undefined;
        if (!pt || this.hiddenTarget(pt) === null) continue;
        if (used.has(String(it.key))) it.value.delete("plane");
        else { gone.add(String(it.key)); spaces.delete(it.key); }
      }
      // and what is inside one that went: gone as well, or on its own
      for (let more = gone.size > 0; more;) {
        more = false;
        for (const it of [...spaces.items]) {
          if (!gone.has(String(it.value?.get?.("parent")))) continue;
          if (used.has(String(it.key))) for (const k of ["parent", "extent"]) it.value.delete(k);
          else { gone.add(String(it.key)); spaces.delete(it.key); }
          more = true;
        }
      }
      // an echo of a map that went has no land to show
      for (const it of spaces.items) if (gone.has(String(it.value?.get?.("echo-of")))) for (const k of ["echo-of", "echo-keeps"]) it.value.delete(k);
    }
    if (this.info.cutoff !== null) doc.set("present", this.vault.calendars.fc(this.info.cutoff));
    // comments are the GM's
    doc.comment = doc.commentBefore = null;
    visit(doc, { Node: (_, n) => { n.comment = null; n.commentBefore = null; } });
    return doc.toString({ lineWidth: 0 });
  }

  redactArt(text: string): string | null {
    const r = parseArt(text);
    if (!r.doc) return null;
    const d = r.doc;
    d.images = d.images.filter((im) => im.role !== "reference" && !(this.vault.resolveAsset(im.src) && this.secretAsset(this.vault.resolveAsset(im.src)!)));
    d.layers = d.layers.filter((l) => !l.gm);
    return writeArt(d);
  }

  redactScenario(path: VaultPath, text: string, owner: NoteRecord | undefined): string | null {
    const r = parseScenario(text);
    if (!r.scenario) return null;
    const s = r.scenario;
    const keepNote = <T extends { note?: string }>(x: T): T => {
      if (x.note) { const t = linkTarget(x.note) ?? x.note; if (this.hiddenTarget(t) !== null) { const y = { ...x }; delete y.note; return y; } }
      return x;
    };
    const comp = owner ? compileScenario(s, this.vault.scenarioDayOf(owner, s)) : "no note";
    s.units = s.units.filter((u) => !u.secret).map((u) => {
      const v = keepNote(u);
      // a unit that's secret until some time: players get no keys before it
      if (v["secret-until"] && typeof comp !== "string") {
        const cu = comp.units.find((c) => c.u.id === v.id);
        if (cu?.secretUntil !== undefined) {
          const su = cu.secretUntil;
          const st = unitAt(cu, su);
          const later = v.track.filter((_, i) => cu.keys.find((k) => k.index === i)!.T >= su);
          const first: Keyframe | null = st ? { t: v["secret-until"], pos: st.pos, facing: st.facing, strength: st.strength, status: st.status } as Keyframe : null;
          return { ...v, track: first && !later.some((k) => k.t === v["secret-until"]) ? [first, ...later] : later };
        }
      }
      return v;
    });
    s.areas = s.areas.filter((a) => !a.secret);
    s.pois = s.pois.filter((p) => !p.secret).map(keepNote);
    s.annotations = s.annotations.filter((a) => !a.secret);
    s.moments = s.moments.filter((m) => !m.secret).map(keepNote);
    void path;
    return writeScenario(s);
  }
}

/** A read-only file service over files already redacted for players. */
export class PlayerFileService implements FileService {
  readonly files: Map<VaultPath, string>;
  readonly assets: Set<VaultPath>;
  private url: (p: VaultPath) => string;
  constructor(files: Map<VaultPath, string>, assets: Set<VaultPath>, url: (p: VaultPath) => string) { this.files = files; this.assets = assets; this.url = url; }
  async list(): Promise<FileEntry[]> {
    return [...[...this.files.keys()].filter((p) => !p.startsWith(".")).map((path) => ({ path, mtime: 0, size: this.files.get(path)!.length })),
      ...[...this.assets].map((path) => ({ path, mtime: 0, size: 0 }))];
  }
  async read(path: VaultPath): Promise<FileContent | null> {
    const t = this.files.get(path);
    return t === undefined ? null : { text: t, hash: fnv1a(t) };
  }
  async readMany(paths: VaultPath[]) { return Promise.all(paths.map((p) => this.read(p))); }
  async write(): Promise<WriteResult> { return { ok: false, reason: "error", message: "The players' view is read-only." }; }
  async trash(): Promise<WriteResult> { return { ok: false, reason: "error", message: "The players' view is read-only." }; }
  watch() { return () => {}; }
  assetUrl(path: VaultPath) { return this.assets.has(path) ? this.url(path) : ""; }
}

/** Every file players get, already redacted, and the assets they may load. */
export function playerFiles(vault: Vault, lens: Lens): { files: Map<VaultPath, string>; assets: Set<VaultPath>; redactor: Redactor } {
  const r = new Redactor(vault, lens);
  const files = new Map<VaultPath, string>();
  const refs = new Set<string>();
  const addRefs = (text: string) => { for (const m of text.matchAll(WIKILINK)) refs.add(splitLink(m[2]).target); };
  for (const n of vault.notes.values()) {
    const t = r.redactNote(n);
    if (t === null) continue;
    files.set(n.path, t);
    addRefs(t);
    for (const v of Object.values(n.data)) if (typeof v === "string" && !v.includes("[[")) refs.add(v.trim());
  }
  // sidecars: only those a players' note links to
  const owners = new Map<VaultPath, NoteRecord>();
  for (const p of files.keys()) {
    const n = vault.get(p)!;
    for (const m of files.get(p)!.matchAll(WIKILINK)) { const a = vault.resolveAsset(splitLink(m[2]).target); if (a && !owners.has(a)) owners.set(a, n); }
  }
  for (const [path, c] of vault.files) {
    if (isNotePath(path)) continue;
    if (path === CONFIG_PATH) { files.set(path, r.redactConfig(c.text)); continue; }
    if (path === ENVIRONMENT_PATH) { files.set(path, r.redactEnvironment(c.text)); continue; }
    if (path === WORKBENCH_PATH || path === PROSE_PATH || path.startsWith(PRESETS_FOLDER + "/")) continue;   // they can name secrets
    if (path === SKY_PATH) { files.set(path, r.redactSky(c.text)); continue; }
    if (path.startsWith(CALENDARS_FOLDER + "/")) { files.set(path, r.redactCalendar(c.text)); continue; }
    // what a type expects is a note to the GM: its questions can give things away
    if (isWorldFile(path)) { files.set(path, path.startsWith(TYPES_FOLDER + "/") ? withoutExpected(c.text) : c.text); continue; }
    if (isSidecarPath(path)) {
      if (!owners.has(path) || r.secretAsset(path) || /\.(sketch\.geojson|lang\.json)$/i.test(path)) continue;   // GM-only
      const out = /\.art\.json$/i.test(path) ? r.redactArt(c.text) : /\.scenario\.json$/i.test(path) ? r.redactScenario(path, c.text, owners.get(path)) : /\.board\.json$/i.test(path) ? r.redactBoard(c.text) : c.text;
      if (out !== null) { files.set(path, out); if (/\.art\.json$/i.test(path)) for (const m of out.matchAll(/"src":\s*"([^"]+)"/g)) refs.add(m[1]); }
    }
  }
  if (vault.calendarium) files.set(vault.calendarium.path, vault.calendarium.text);
  // assets: the world's own (icons, unit images) and those players' content refers to
  const assets = new Set<VaultPath>();
  for (const a of vault.assetMtime.keys()) if (a.startsWith(WB_FOLDER + "/assets/") && !r.secretAsset(a)) assets.add(a);
  for (const ref of refs) { const a = vault.resolveAsset(ref); if (a && !r.secretAsset(a) && !isSidecarPath(a)) assets.add(a); }
  void CALENDARIUM_PATHS;
  return { files, assets, redactor: r };
}

/** A read-only vault of what players know through `lens`. */
export async function playerVault(vault: Vault, lens: Lens): Promise<Vault> {
  const { files, assets } = playerFiles(vault, lens);
  const v = new Vault(new PlayerFileService(files, assets, (p) => vault.assetUrl(p)), { player: true, defaultSpace: vault.defaultSpace });
  const read = vault.fs.readBinary?.bind(vault.fs);
  if (read) v.fs.readBinary = (p) => (assets.has(p) ? read(p) : Promise.reject(new Error("can't be read")));
  await v.load();
  await v.fieldsReady();   // an export shouldn't miss what a height map says
  return v;
}

/** Notes that become known in this session (their `revealed-in` names it). */
export function revealsIn(vault: Vault, session: NoteRecord): NoteRecord[] {
  return [...vault.notes.values()].filter((n) => {
    const v = n.data["revealed-in"];
    const list = Array.isArray(v) ? v : [v];
    return list.some((x) => typeof x === "string" && (vault.resolve(linkTarget(x) ?? x) ?? vault.resolveLoose(linkTarget(x) ?? x)) === session.path);
  }).sort((a, b) => a.title.localeCompare(b.title));
}
