// What can be done to the world's history from the Timeline, the Chronicle, the time bar and a note's
// own Timeline section (HISTORY-UX.md): each is one undo step, and says what it broke.
import { useState } from "react";
import { datedParts, editBookmark, folderFor, offsetWords, setConfigKey, shiftDates, type DateOffset, type HistoryIssue, type Mutation, type Vault } from "@worldbuilder/core";
import type { NewNoteRequest } from "../NewNoteDialog.tsx";
import type { VaultInfo } from "../platform.ts";
import type { WorldSection } from "../WorldWindow.tsx";
import type { Tool } from "../editor/tool.ts";
import { askText } from "../workspace/ask.tsx";
import type { Message } from "../workspace/toasts.ts";

export interface PickedPlace { space: string; x: number; y: number }
/** A form waiting for a click on the map; null: it was called off. */
export interface Picking { done: (at: PickedPlace | null) => void }

/** What a new history note starts with. No `type`: the dialog asks, offering `suggest` first. */
export interface NewHistory { type?: string; suggest?: string[]; props?: Record<string, unknown>; from: string; to?: string }

/** An issue whatever its dates say: moving something further out of its war is no new problem. */
const sameIssue = (i: HistoryIssue) => `${i.note.path}|${i.kind}|${i.related ?? ""}`;

interface Parts {
  vault: Vault; info: VaultInfo;
  run: (label: string, ms: Mutation[]) => Promise<boolean>;
  setStatus: (m: Message | null) => void;
  setNewNote: (r: NewNoteRequest) => void;
  selected: string | null;
  title: (path: string) => string;
  openWorld: (at: WorldSection, type?: string) => void;
  openNote: (path: string) => void; openAt: (path: string, line?: number) => void; showOnMap: (path: string) => void;
  reveal: (kind: string, opts?: { focus?: boolean }) => void;
  trash: (which: string | string[]) => Promise<void>;
  openDateChecks: () => void;
  setSetting: (paths: string[]) => void;
  setToolMode: (t: Tool) => void;
  setPicking: (p: Picking | null) => void;
  previewSession: (path: string) => void;
}

/** Properties that belong to one note and not to a copy of it. */
const OWN = /^(coords|shape|path|aliases|scenario|space|type|fc-date|fc-start|fc-end|fc-anchor|occurs|session|played-on)$|@/;

export function useHistoryEdits(p: Parts) {
  const { vault, run, setStatus } = p, cals = vault.calendars;
  /** "Shift dates…" for these notes; `all`: also offers everything the filter shows. */
  const [shifting, setShifting] = useState<{ paths: string[]; /** Only these dates, `path|key`. */ only?: string[] } | null>(null);
  const [bookmarksOpen, setBookmarksOpen] = useState(false);
  /** "Record a change": a dated value of this note, a new one or the one under `key`. */
  const [recording, setRecording] = useState<{ path: string; key?: string } | null>(null);
  const [anchoring, setAnchoring] = useState<string | null>(null);

  /** A change of dates. Says which contradictions are new, and offers to move the parts of what moved. */
  const move = async (label: string, ms: Mutation[], whole?: { path: string; offset: DateOffset }): Promise<boolean> => {
    if (!ms.length) return true;
    const before = new Set(vault.historyChecks().map(sameIssue));
    if (!(await run(label, ms))) return false;
    const fresh = vault.historyChecks().filter((i) => !before.has(sameIssue(i))), parts = whole ? datedParts(vault, whole.path) : [];
    if (!fresh.length && !parts.length) return true;
    const about = fresh.length ? ` · ${fresh.length === 1 ? "a new contradiction" : `${fresh.length} new contradictions`}: ${fresh[0].note.title}, ${fresh[0].text}` : "";
    const also = `Also move its ${parts.length === 1 ? "part" : `${parts.length} parts`}`;
    setStatus({
      text: label + about, kind: "info", undo: label, actions: [
        ...(parts.length ? [{ label: also, run: () => void run(`Move the parts of ${p.title(whole!.path)} ${offsetWords(whole!.offset)}`, shiftDates(vault, parts, whole!.offset, { dates: true }).mutations) }] : []),
        ...(fresh.length ? [{ label: "Show in Checks", run: p.openDateChecks }] : []),
      ],
    });
    return true;
  };

  const create = (r: NewHistory) => {
    const near = p.selected ? [p.selected] : [];
    p.setNewNote({
      type: r.type ?? "", suggest: r.suggest, folderFor: (t, secret) => folderFor(vault, t, near, secret) || "History",
      props: { "fc-date": r.from, ...(r.to && { "fc-end": r.to }), ...r.props },
    });
  };
  /** The dialog with what this note has, on another date and as long. */
  const duplicate = (path: string, day: number | null) => {
    const n = vault.get(path);
    if (!n) return;
    const t = vault.time.noteTime(n), pr = t.start?.precision ?? "day", from = day ?? t.start?.from ?? vault.present() ?? 0;
    const props = Object.fromEntries(Object.entries(n.data).filter(([k]) => !OWN.test(k)));
    if (t.calendar !== cals.default) props["fc-calendar"] = n.data["fc-calendar"];
    p.setNewNote({ type: n.type, folder: n.folder, name: n.title, props: { ...props, "fc-date": cals.fc(Math.floor(from), pr, t.calendar), ...(t.start && t.end && { "fc-end": cals.fc(Math.floor(from) + t.end.from - t.start.from, t.end.precision, t.calendar) }) }, what: `like ${n.title}` });
  };

  const setPresent = (day: number) => void run(`Set the present to ${cals.format(Math.floor(day))}`, [setConfigKey(vault, ["present"], cals.fc(Math.floor(day)))]);
  const nameProblem = (name: string, own?: string) => (name !== own && name in vault.config.bookmarks ? "There is a bookmark with this name already." : name.toLowerCase() === "present" ? "The present has a button of its own." : undefined);
  const addBookmark = async (day: number) => {
    const name = await askText({ title: `Bookmark ${cals.format(Math.floor(day))}`, placeholder: "The night of the coup", ok: "Bookmark", check: (v) => nameProblem(v) });
    if (name) await run(`Bookmark ${name}`, [setConfigKey(vault, ["bookmarks", name], cals.fc(Math.floor(day)))]);
  };
  const changeBookmark = (name: string, to: { name: string; date: string } | null) => run(to ? (to.name !== name ? `Rename the bookmark ${name} to ${to.name}` : `Move the bookmark ${name}`) : `Remove the bookmark ${name}`, [editBookmark(vault, name, to)]);

  /** One click on the map, for a form that is waiting for a place. */
  const pickPlace = (): Promise<PickedPlace | null> => new Promise((done) => {
    p.reveal("map", { focus: true });
    p.setToolMode({ kind: "place", type: "event", once: { name: "the new note" } });
    p.setPicking({ done });
  });

  return {
    move, create, duplicate, setPresent, addBookmark, changeBookmark, nameProblem, pickPlace,
    shifting, setShifting, bookmarksOpen, setBookmarksOpen, recording, setRecording, anchoring, setAnchoring,
    open: (path: string) => { p.openNote(path); p.reveal("inspector", { focus: true }); },
    openText: (path: string) => p.openAt(path), showOnMap: p.showOnMap, trash: p.trash, checks: p.openDateChecks, previewSession: p.previewSession,
    calendars: () => p.openWorld("calendars"), setProperty: p.setSetting, run,
  };
}
export type HistoryEdits = ReturnType<typeof useHistoryEdits>;
