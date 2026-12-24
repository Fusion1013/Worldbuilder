import { useEffect, useMemo, useRef, useState } from "react";
import { compileQuery, findWords, fullTextSearch, nameIssue, renamedPath, type NoteRecord, type Vault } from "@worldbuilder/core";
import { colorOf } from "./mapstyle.ts";
import { NOTE_DRAG_TYPE } from "./MapView.tsx";
import { RenameField, type RenameFn } from "./NoteTitle.tsx";
import { MenuList, SEP, type MenuItem } from "./workspace/Menu.tsx";
import { askText } from "./workspace/ask.tsx";
import { unplacedNotes } from "./unplaced.ts";
import { store } from "./workspace/prefs.ts";

interface Props {
  vault: Vault;
  /** The vault's folder: what is open in the list is remembered per vault. */
  root: string;
  version: number;
  selected: string | null;
  onOpen: (path: string) => void;
  /** Double-click: open the note in the Text view. */
  onOpenText?: (path: string) => void;
  onNewNote: () => void;
  /** The map's current filter, for "only matching notes". */
  match: ((n: NoteRecord) => boolean) | null;
  /** Use a query or text as the map's filter. */
  onFilterMap: (query: string) => void;
  /** Focus the search tab (Ctrl+Shift+F). */
  searchNonce: number;
  /** Open a word in the language editor (not while previewing). */
  onOpenWord?: (lang: string, id: string) => void;
  /** Rename, move and delete notes (not while previewing). */
  onRename?: RenameFn;
  onMove?: (paths: string[], folder: string) => Promise<boolean>;
  onTrash?: (paths: string[]) => void;
  onShowOnMap?: (path: string) => void;
  onCopyLink?: (paths: string[]) => void;
  /** What else the menus do (not while previewing). */
  edit?: {
    newNoteIn: (folder: string) => void;
    renameFolder: (from: string, to: string) => Promise<boolean>;
    duplicate: (path: string) => void;
    /** Put a note on the map with the next click there. */
    place: (path: string) => void;
    setProperty: (paths: string[]) => void; /** Keep notes from players, or not. */ hide: (paths: string[], on: boolean) => void;
  };
}
/** The group of places that aren't on a map. */
const UNPLACED = "unplaced";
const parentOf = (folder: string) => folder.split("/").slice(0, -1).join("/");
const TOP = "(top folder)";

/** Folder keys ("dir:A", "dir:A/B") down to a folder. */
const dirKeys = (folder: string) => folder.split("/").filter(Boolean).map((_, i, a) => "dir:" + a.slice(0, i + 1).join("/"));

type Row =
  | { kind: "group"; key: string; label: string; depth: number; open: boolean; count?: number; color?: string }
  | { kind: "note"; key: string; note: NoteRecord; depth: number; sub?: string };

const ROW_H = 24;
const linkName = (v: unknown) => (typeof v === "string" ? /\[\[([^\]|#^]+)/.exec(v)?.[1].trim() : undefined);

/** A list that renders only the rows in view: stays fast with tens of thousands of notes. */
function VirtualList({ rows, render, label, show, ...on }: { rows: Row[]; render: (r: Row) => React.ReactNode; label: string; /** Scroll to this row when it changes. */ show?: string | null }
  & Pick<React.HTMLAttributes<HTMLDivElement>, "className" | "onContextMenu" | "onDragEnter" | "onDragOver" | "onDragLeave" | "onDrop">) {
  const ref = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(0);
  const [h, setH] = useState(600);
  useEffect(() => {
    const el = ref.current!;
    const ro = new ResizeObserver(() => setH(el.clientHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const showAt = show ? rows.findIndex((r) => r.key === show) : -1;
  useEffect(() => {
    const el = ref.current!, y = showAt * ROW_H;
    if (showAt >= 0 && (y < el.scrollTop || y + ROW_H > el.scrollTop + el.clientHeight)) el.scrollTop = y - el.clientHeight / 2;
  }, [show, showAt < 0]);   // eslint-disable-line react-hooks/exhaustive-deps
  const first = Math.max(0, Math.floor(top / ROW_H) - 10);
  const last = Math.min(rows.length, Math.ceil((top + h) / ROW_H) + 10);
  return (
    <div {...on} className={"tree" + (on.className ? " " + on.className : "")} ref={ref} onScroll={(e) => setTop((e.target as HTMLDivElement).scrollTop)} role="tree" aria-label={label}>
      <div style={{ height: rows.length * ROW_H, position: "relative" }}>
        {rows.slice(first, last).map((r, i) => (
          <div key={r.key} className="row" style={{ top: (first + i) * ROW_H, height: ROW_H }}>{render(r)}</div>
        ))}
      </div>
    </div>
  );
}

export function Explorer({ vault, root, version, selected, onOpen, onOpenText, onNewNote, match, onFilterMap, searchNonce, onOpenWord, onRename, onMove, onTrash, onShowOnMap, onCopyLink, edit }: Props) {
  const [tab, setTab] = useState<"files" | "types" | "search">("files");
  const [query, setQuery] = useState("");
  const [onlyMatching, setOnlyMatching] = useState(false);
  // Groups start collapsed; keeping only explicitly expanded keys also makes
  // newly discovered folders/types collapsed when the vault changes.
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(store.get<string[]>(`wb.explorer:${root}`, [])));
  useEffect(() => store.set(`wb.explorer:${root}`, [...expanded]), [expanded, root]);
  /** Open the folders down to the current note and scroll to it, wherever it was picked. */
  const [follow, setFollowRaw] = useState(() => store.get<boolean>("wb.explorer.follow", true));
  const setFollow = (on: boolean) => { setFollowRaw(on); store.set("wb.explorer.follow", on); };
  const toggle = (k: string) => setExpanded((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => { if (searchNonce) { setTab("search"); setTimeout(() => searchRef.current?.focus(), 0); } }, [searchNonce]);

  /** Folders made here that hold no note yet: the vault only knows folders by their notes. */
  const [made, setMadeRaw] = useState<string[]>(() => store.get<string[]>(`wb.folders:${root}`, []));
  const setMade = (f: (x: string[]) => string[]) => setMadeRaw((x) => { const y = f(x); store.set(`wb.folders:${root}`, y); return y; });
  const inUse = useMemo(() => { const s = new Set<string>(); for (const n of vault.notes.values()) for (const k of dirKeys(n.folder)) s.add(k.slice(4)); return s; }, [vault, version]);
  useEffect(() => { if (made.some((f) => inUse.has(f))) setMade((x) => x.filter((f) => !inUse.has(f))); }, [inUse, made]);
  const allFolders = useMemo(() => [...new Set([...inUse, ...made.flatMap((f) => dirKeys(f).map((k) => k.slice(4)))])].sort((a, b) => a.localeCompare(b)), [inUse, made]);
  const unplaced = useMemo(() => unplacedNotes(vault), [vault, version]);

  const notes = useMemo(() => {
    const all = [...vault.notes.values()];
    return onlyMatching && match ? all.filter(match) : all;
  }, [vault, version, onlyMatching, match]);

  const groupKeys = useMemo(() => {
    const keys = new Set<string>();
    if (tab === "types") {
      const byType = new Map<string, NoteRecord[]>();
      for (const n of notes) { if (!byType.has(n.type)) byType.set(n.type, []); byType.get(n.type)!.push(n); }
      for (const [type, ns] of byType) {
        const key = "type:" + type;
        keys.add(key);
        if (ns.filter((n) => linkName(n.data.region)).length >= 2 && ns.length > 6) {
          for (const n of ns) keys.add(key + "/" + (linkName(n.data.region) ?? "(no region)"));
        }
      }
    } else {
      for (const n of notes) {
        const parts = n.folder.split("/").filter(Boolean);
        for (let i = 0; i < parts.length; i++) keys.add("dir:" + parts.slice(0, i + 1).join("/"));
      }
    }
    return [...keys];
  }, [notes, tab]);
  const allExpanded = groupKeys.length > 0 && groupKeys.every((k) => expanded.has(k));

  const q = query.trim().toLowerCase();
  const rows = useMemo<Row[]>(() => {
    const byTitle = (a: NoteRecord, b: NoteRecord) => a.title.localeCompare(b.title);
    if (q) {
      return notes.filter((n) => n.title.toLowerCase().includes(q) || n.aliases.some((a) => a.toLowerCase().includes(q)))
        .sort(byTitle).slice(0, 2000).map((n) => ({ kind: "note", key: n.path, note: n, depth: 0, sub: n.folder }));
    }
    const out: Row[] = [];
    if (tab === "types") {
      const groups = new Map<string, NoteRecord[]>();
      for (const n of notes) { if (!groups.has(n.type)) groups.set(n.type, []); groups.get(n.type)!.push(n); }
      for (const [t, ns] of [...groups].sort((a, b) => a[0].localeCompare(b[0]))) {
        const k = "type:" + t;
        out.push({ kind: "group", key: k, label: t, depth: 0, open: expanded.has(k), count: ns.length, color: colorOf(vault, t) });
        if (!expanded.has(k)) continue;
        // grouped by region when the type has regions (all cities, grouped by region)
        const withRegion = ns.filter((n) => linkName(n.data.region));
        if (withRegion.length >= 2 && ns.length > 6) {
          const byRegion = new Map<string, NoteRecord[]>();
          for (const n of ns) { const r = linkName(n.data.region) ?? "(no region)"; if (!byRegion.has(r)) byRegion.set(r, []); byRegion.get(r)!.push(n); }
          for (const [r, rs] of [...byRegion].sort((a, b) => a[0].localeCompare(b[0]))) {
            const rk = k + "/" + r;
            out.push({ kind: "group", key: rk, label: r, depth: 1, open: expanded.has(rk), count: rs.length });
            if (expanded.has(rk)) for (const n of rs.sort(byTitle)) out.push({ kind: "note", key: n.path, note: n, depth: 2 });
          }
        } else {
          for (const n of ns.sort(byTitle)) out.push({ kind: "note", key: n.path, note: n, depth: 1, sub: linkName(n.data.region) });
        }
      }
      return out;
    }
    // folders
    interface F { name: string; path: string; folders: Map<string, F>; notes: NoteRecord[] }
    const root: F = { name: "", path: "", folders: new Map(), notes: [] };
    for (const n of notes) {
      let f = root;
      if (n.folder) for (const part of n.folder.split("/")) {
        if (!f.folders.has(part)) f.folders.set(part, { name: part, path: f.path ? f.path + "/" + part : part, folders: new Map(), notes: [] });
        f = f.folders.get(part)!;
      }
      f.notes.push(n);
    }
    if (!onlyMatching) for (const m of made) {
      let f = root;
      for (const part of m.split("/")) {
        if (!f.folders.has(part)) f.folders.set(part, { name: part, path: f.path ? f.path + "/" + part : part, folders: new Map(), notes: [] });
        f = f.folders.get(part)!;
      }
    }
    // what still needs a place on the map comes first, closed until it's wanted
    const waiting = onlyMatching && match ? unplaced.filter(match) : unplaced;
    if (waiting.length) {
      out.push({ kind: "group", key: UNPLACED, label: "Unplaced", depth: 0, open: expanded.has(UNPLACED), count: waiting.length });
      if (expanded.has(UNPLACED)) for (const n of waiting) out.push({ kind: "note", key: UNPLACED + ":" + n.path, note: n, depth: 1, sub: n.type });
    }
    const walk = (f: F, depth: number) => {
      for (const c of [...f.folders.values()].sort((a, b) => a.name.localeCompare(b.name))) {
        const k = "dir:" + c.path;
        out.push({ kind: "group", key: k, label: c.name, depth, open: expanded.has(k) });
        if (expanded.has(k)) walk(c, depth + 1);
      }
      for (const n of f.notes.sort(byTitle)) out.push({ kind: "note", key: n.path, note: n, depth });
    };
    walk(root, 0);
    return out;
  }, [notes, q, tab, expanded, vault, version, made, unplaced, onlyMatching, match]);

  // ---- several notes: Ctrl+click adds one, Shift+click or Shift+arrows take all in between, Escape lets go
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const marked = useMemo(() => [...picked].filter((p) => vault.get(p)), [picked, vault, version]);
  const anchor = useRef<string | null>(null);
  /** The rows from the anchor to this one. */
  const span = (to: string) => {
    const ks = rows.map((r) => r.key), a = ks.indexOf(anchor.current ?? to), b = ks.indexOf(to);
    return rows.slice(Math.min(a < 0 ? b : a, b), Math.max(a, b) + 1).flatMap((r) => (r.kind === "note" ? [r.note.path] : []));
  };
  const clickNote = (key: string, path: string, e: React.MouseEvent) => {
    if (e.shiftKey && edit) { anchor.current ??= selected; setPicked(new Set(span(key))); return; }
    if ((e.ctrlKey || e.metaKey) && edit) {
      // the note that's open is the first of them
      const from = picked.size ? marked : selected && vault.get(selected) && selected !== path ? [selected] : [];
      setPicked(new Set(from.includes(path) ? from.filter((x) => x !== path) : [...from, path]));
      anchor.current = key;
      return;
    }
    anchor.current = key;
    if (picked.size) setPicked(new Set());
    onOpen(path);
  };
  /** What a menu or a drag on this note is about: all that are picked, when it is one of them. */
  const about = (path: string) => (marked.length > 1 && marked.includes(path) ? marked : [path]);

  // ---- folders
  const checkFolder = (parent: string, self?: string) => (v: string) => {
    const bad = v.split("/").map((x) => nameIssue(x.trim())).find(Boolean);
    if (bad) return bad;
    const to = (parent ? parent + "/" : "") + v;
    if (to !== self && allFolders.some((f) => f.toLowerCase() === to.toLowerCase() && f !== self)) return `There's already a folder ${to}.`;
    return undefined;
  };
  const newFolder = async (parent: string) => {
    const v = await askText({ title: parent ? `New folder in ${parent.split("/").pop()}` : "New folder", placeholder: "Name", ok: "Make it", check: checkFolder(parent),
      text: "It's kept in the vault once a note is in it." });
    if (!v) return;
    const f = (parent ? parent + "/" : "") + v.split("/").map((x) => x.trim()).join("/");
    setMade((x) => [...x, f]);
    expandTo(parent);
    setReveal("dir:" + f);
  };
  const renameFolder = async (from: string) => {
    const parent = parentOf(from);
    const v = await askText({ title: `Rename the folder ${from.split("/").pop()}`, value: from.split("/").pop(), ok: "Rename", text: inUse.has(from) ? "Its notes keep their links. Files that aren't notes stay in the old folder." : undefined,
      check: (x) => (/[\\/]/.test(x) ? "A name can't contain a slash." : checkFolder(parent, from)(x)) });
    if (!v) return;
    const to = (parent ? parent + "/" : "") + v, moved = (f: string) => (f === from || f.startsWith(from + "/") ? to + f.slice(from.length) : f);
    if (to === from || (inUse.has(from) && !(await edit!.renameFolder(from, to)))) return;
    setMade((x) => x.map(moved));
    setExpanded((s) => new Set([...s].map((k) => (k.startsWith("dir:") ? "dir:" + moved(k.slice(4)) : k))));
    setReveal("dir:" + to);
  };
  const moveTo = async (paths: string[]) => {
    const here = new Set(paths.map((p) => vault.get(p)?.folder ?? ""));
    const v = await askText({ title: paths.length === 1 ? `Move ${vault.get(paths[0])?.title} to` : `Move ${paths.length} notes to`, text: `A folder, or a new one. ${TOP} is the top one.`, placeholder: "Folder",
      value: here.size === 1 ? [...here][0] || TOP : "", options: [TOP, ...allFolders], ok: "Move", check: (x) => (x === TOP ? undefined : x.split("/").map((y) => nameIssue(y.trim())).find(Boolean)) });
    if (v === null) return;
    const folder = v === TOP ? "" : v.split("/").map((x) => x.trim()).join("/");
    if (await onMove!(paths, folder)) { setPicked(new Set()); expandTo(folder); setReveal((folder ? folder + "/" : "") + paths[0].split("/").pop()!); }
  };

  // ---- rename: F2 on the focused (or selected) note, or from its menu
  const [renaming, setRenaming] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ path?: string; /** A folder, or the empty space under the list. */ folder?: string; at: { x: number; y: number }; doc: Document } | null>(null);
  const nav = useRef<HTMLElement>(null);
  /** The note to give the keyboard back to once its row is there again. */
  const refocus = useRef<string | null>(null);
  const [reveal, setReveal] = useState<string | null>(null);
  useEffect(() => {
    if (!refocus.current || renaming) return;
    const sel = `button[data-path="${CSS.escape(refocus.current)}"]`;
    refocus.current = null;
    // the list may have to scroll to it first
    let tries = 0, id = 0;
    const look = () => {
      const el = nav.current?.querySelector<HTMLElement>(sel);
      if (el) el.focus({ preventScroll: true }); else if (tries++ < 10) id = window.setTimeout(look, 30);
    };
    look();
    return () => window.clearTimeout(id);
  }, [renaming]);
  const expandTo = (folder: string) => setExpanded((s) => new Set([...s, ...dirKeys(folder)]));
  useEffect(() => {
    const n = follow && tab !== "search" && selected ? vault.get(selected) : undefined;
    if (!n) return;
    const keys = tab === "files" ? dirKeys(n.folder) : ["type:" + n.type, `type:${n.type}/${linkName(n.data.region) ?? "(no region)"}`];
    setExpanded((s) => (keys.every((k) => s.has(k)) ? s : new Set([...s, ...keys])));
    setReveal(n.path);
  }, [selected, tab, follow]);   // eslint-disable-line react-hooks/exhaustive-deps
  const startRename = (path: string) => {
    const n = vault.get(path);
    if (!n || !onRename) return;
    if (tab === "files" && !q) expandTo(n.folder);
    setReveal(path);
    setRenaming(path);
  };
  const rename: RenameFn = async (path, name) => {
    const ok = await onRename!(path, name);
    if (ok) { refocus.current = renamedPath(path, name); setReveal(refocus.current); }
    return ok;
  };
  /** Give the keyboard to a row, scrolling just enough to show it. */
  const focusRow = (i: number) => {
    const r = rows[i], tree = nav.current?.querySelector<HTMLElement>(".tree");
    if (!r || !tree) return;
    const y = i * ROW_H;
    if (y < tree.scrollTop) tree.scrollTop = y; else if (y + ROW_H > tree.scrollTop + tree.clientHeight) tree.scrollTop = y + ROW_H - tree.clientHeight;
    let tries = 0;
    const look = () => {   // a row far away is drawn only after the scroll
      const el = tree.querySelector<HTMLElement>(`[data-row="${CSS.escape(r.key)}"]`);
      if (el) el.focus({ preventScroll: true }); else if (tries++ < 10) setTimeout(look, 20);
    };
    look();
  };
  /** Up and Down move, Right and Left open and close (or go in and out), Home and End go to the ends. */
  const onArrows = (e: React.KeyboardEvent): boolean => {
    if (e.ctrlKey || e.metaKey || e.altKey) return false;
    if (e.shiftKey) {
      const key = (e.target as HTMLElement).closest<HTMLElement>("[data-row]")?.dataset.row, i = rows.findIndex((r) => r.key === key), to = i + (e.key === "ArrowDown" ? 1 : -1);
      if (!edit || i < 0 || (e.key !== "ArrowDown" && e.key !== "ArrowUp") || !rows[to]) return false;
      if (!picked.size) anchor.current = key!;
      setPicked(new Set(span(rows[to].key)));
      focusRow(to);
      return true;
    }
    const t = e.target as HTMLElement, box = t.closest<HTMLInputElement>(".explorer-head input");
    if (tab === "search") {
      const hits = [...nav.current!.querySelectorAll<HTMLElement>(".hit")], i = hits.indexOf(t.closest<HTMLElement>(".hit")!);
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp" || (i < 0 && !box)) return false;
      if (e.key === "ArrowUp" && i <= 0) searchRef.current?.focus(); else hits[Math.min(hits.length - 1, i + (e.key === "ArrowDown" ? 1 : -1))]?.focus();
      return true;
    }
    if (box) {
      if (e.key === "ArrowDown") { focusRow(0); return rows.length > 0; }
      const first = e.key === "Enter" && q ? rows.find((r) => r.kind === "note") : undefined;
      if (first?.kind === "note") onOpen(first.note.path);
      return !!first;
    }
    const key = t.closest<HTMLElement>("[data-row]")?.dataset.row, i = rows.findIndex((r) => r.key === key), r = rows[i];
    if (!r) return false;
    if (e.key === "ArrowDown") focusRow(Math.min(rows.length - 1, i + 1));
    else if (e.key === "ArrowUp") { if (i) focusRow(i - 1); else nav.current?.querySelector<HTMLElement>(".explorer-head input")?.focus(); }
    else if (e.key === "Home") focusRow(0);
    else if (e.key === "End") focusRow(rows.length - 1);
    else if (e.key === "ArrowRight") { if (r.kind === "group") { if (!r.open) toggle(r.key); else if (rows[i + 1]?.depth > r.depth) focusRow(i + 1); } }
    else if (e.key === "ArrowLeft") {
      if (r.kind === "group" && r.open) toggle(r.key);
      else for (let j = i - 1; j >= 0; j--) if (rows[j].depth < r.depth) { focusRow(j); break; }
    } else return false;
    return true;
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (onArrows(e)) { e.preventDefault(); e.stopPropagation(); return; }
    const t = e.target as HTMLElement, typing = !!t.closest("input");
    if (e.key === "Escape" && picked.size && !typing) { e.preventDefault(); e.stopPropagation(); setPicked(new Set()); return; }
    if (e.key === "Delete" && onTrash && !typing) {
      const path = t.closest<HTMLElement>("[data-path]")?.dataset.path;
      if (path) { e.preventDefault(); e.stopPropagation(); onTrash(about(path)); }
      return;
    }
    if (e.key !== "F2" || !onRename || tab === "search") return;
    const folder = t.closest<HTMLElement>(".folder-name")?.dataset.folder;
    if (folder && edit) { e.preventDefault(); e.stopPropagation(); void renameFolder(folder); return; }
    const path = t.closest<HTMLElement>("[data-path]")?.dataset.path ?? selected;
    e.preventDefault(); e.stopPropagation();   // not the map's own F2 as well
    if (path) startRename(path);
  };

  // ---- drag a note onto a folder (or a note in it, or the empty space for the top folder) to move it there
  const dragged = useRef<string[] | null>(null);
  const [dropOn, setDropOn] = useState<string | null>(null);
  const opening = useRef<{ key: string; timer: ReturnType<typeof setTimeout> } | null>(null);
  const stopOpening = () => { if (opening.current) clearTimeout(opening.current.timer); opening.current = null; };
  useEffect(() => stopOpening, []);
  const folders = tab === "files" && !q && !!onMove;
  const folderAt = (e: React.DragEvent) => (e.target as Element).closest<HTMLElement>("[data-folder]")?.dataset.folder ?? "";
  const over = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes(NOTE_DRAG_TYPE)) return;
    if ((e.target as Element).closest(`[data-row^="${UNPLACED}"]`)) { setDropOn(null); stopOpening(); return; }   // not a folder
    const folder = folderAt(e), mine = dragged.current;
    // a closed folder held over opens
    const key = (e.target as Element).closest(".folder-name[data-folder]") && !expanded.has("dir:" + folder) ? "dir:" + folder : "";
    if (opening.current?.key !== key) {
      stopOpening();
      if (key) opening.current = { key, timer: setTimeout(() => setExpanded((s) => new Set([...s, key])), 700) };
    }
    if (mine?.every((x) => vault.get(x)?.folder === folder)) { setDropOn(null); return; }   // it's there already
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    setDropOn(folder);
  };
  const dnd = !folders ? {} : {
    className: dropOn === "" ? "drop-root" : undefined,
    // entering a row asks by itself whether it takes the drop
    onDragEnter: over, onDragOver: over,
    onDragLeave: (e: React.DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) { setDropOn(null); stopOpening(); } },
    onDrop: (e: React.DragEvent) => {
      const path = e.dataTransfer.getData(NOTE_DRAG_TYPE), folder = folderAt(e);
      setDropOn(null); stopOpening();
      if (!path || (e.target as Element).closest(`[data-row^="${UNPLACED}"]`)) return;
      e.preventDefault();
      const paths = dragged.current?.includes(path) ? dragged.current : [path];
      void onMove!(paths, folder).then((ok) => { if (ok) { setPicked(new Set()); expandTo(folder); setReveal((folder ? folder + "/" : "") + path.split("/").pop()!); } });
    },
  };

  const renderRow = (r: Row) => r.kind === "group"
    ? (
      <button data-row={r.key} className={"folder-name" + (folders && dropOn === r.key.slice(4) ? " drop" : "")} data-folder={r.key.startsWith("dir:") ? r.key.slice(4) : undefined} onClick={() => toggle(r.key)} style={{ paddingLeft: 6 + r.depth * 12 }} aria-expanded={r.open}
        title={r.key === UNPLACED ? "Places that aren't on a map yet: drag one onto the map to place it" : undefined} data-testid={r.key === UNPLACED ? "explorer-unplaced" : undefined}
        onContextMenu={edit && r.key.startsWith("dir:") ? (e) => { e.preventDefault(); e.stopPropagation(); setMenu({ folder: r.key.slice(4), at: { x: e.clientX, y: e.clientY }, doc: e.currentTarget.ownerDocument }); } : undefined}>
        {r.open ? "▾" : "▸"} {r.color && <span className="dot" style={{ background: r.color }} />}{r.label}{r.count !== undefined && <span className="count">{r.count}</span>}
      </button>
    )
    : r.key === renaming && onRename
    ? <div className="tree-note renaming" style={{ paddingLeft: 8 + r.depth * 12 }}><span className="dot" style={{ borderColor: colorOf(vault, r.note.type) }} />
        <RenameField path={r.note.path} title={r.note.title} onRename={rename} onDone={(byKey) => { if (byKey) refocus.current ??= r.note.path; else refocus.current = null; setRenaming(null); }} /></div>
    : <NoteRow n={r.note} depth={r.depth} sub={r.sub} vault={vault} selected={picked.size && !picked.has(r.note.path) ? null : selected} onOpen={(path, e) => clickNote(r.key, path, e)} onOpenText={onOpenText} canMove={folders && !r.key.startsWith(UNPLACED + ":")}
        rowKey={r.key} marked={picked.has(r.note.path)}
        onMenu={(path, e) => setMenu({ path, at: { x: e.clientX, y: e.clientY }, doc: e.currentTarget.ownerDocument })}
        onDrag={(path) => { dragged.current = path === null ? null : about(path); if (!path) { setDropOn(null); stopOpening(); } }} />;

  /** Hide the notes from players, or show those hidden by their own property. */
  const hideItem = (paths: string[]): MenuItem[] => {
    const ns = paths.map((x) => vault.get(x)).filter((n): n is NoteRecord => !!n), own = ns.every((n) => n.data.secret === true), kept = !own && ns.every((n) => vault.isSecret(n));
    return [{ label: own ? "Show to players" : kept ? "Hidden from players" : "Hide from players", testid: "explorer-hide", disabled: kept, title: kept ? "By the folder or the secrets it belongs to" : own ? undefined : "Players don't see it, nor links to it", onClick: () => edit!.hide(paths, !own) }];
  };
  const noteItems = (path: string): MenuItem[] => {
    const all = about(path), one = all.length === 1, n = vault.get(path);
    if (!one) return [
      { label: `Move ${all.length} notes to…`, testid: "explorer-move", onClick: () => void moveTo(all) },
      { label: "Set property…", testid: "explorer-set", onClick: () => edit!.setProperty(all) },
      ...hideItem(all),
      { label: "Copy links", onClick: () => onCopyLink?.(all) },
      SEP, { label: `Delete ${all.length} notes`, testid: "explorer-delete", hint: "Delete", onClick: () => onTrash!(all) },
    ];
    const onMap = !!n && (!!n.place || Object.keys(n.data).some((k) => /^(coords|shape|path)(@|$)/.test(k)));
    return [
      ...(onOpenText ? [{ label: "Open in the Text view", onClick: () => onOpenText(path) }] : []),
      ...(onShowOnMap && (onMap || !edit) ? [{ label: "Show on map", testid: "explorer-show", disabled: !onMap, onClick: () => onShowOnMap(path) }] : []),
      ...(edit && !onMap ? [{ label: "Place on the map…", testid: "explorer-place", title: "The next click on the map says where it is", onClick: () => edit.place(path) }] : []),
      ...(onCopyLink ? [{ label: "Copy link", testid: "explorer-copy", onClick: () => onCopyLink([path]) }] : []),
      ...(edit && onRename && onMove && onTrash ? [SEP,
        { label: "Rename…", hint: "F2", testid: "explorer-rename", onClick: () => startRename(path) },
        { label: "Move to…", testid: "explorer-move", onClick: () => void moveTo([path]) },
        { label: "Duplicate", testid: "explorer-duplicate", onClick: () => edit.duplicate(path) },
        ...hideItem([path]),
        SEP, { label: "Delete", hint: "Delete", testid: "explorer-delete", onClick: () => onTrash([path]) }] : []),
    ];
  };
  const folderItems = (f: string): MenuItem[] => [
    { label: "New note here…", testid: "folder-note", onClick: () => edit!.newNoteIn(f) },
    { label: "New folder…", testid: "folder-new", onClick: () => void newFolder(f) },
    ...(f ? [SEP, { label: "Rename…", hint: "F2", testid: "folder-rename", onClick: () => void renameFolder(f) }] : []),
    ...(f && !inUse.has(f) ? [{ label: "Remove from the list", onClick: () => setMade((x) => x.filter((y) => y !== f && !y.startsWith(f + "/"))) }] : []),
  ];
  const menuItems = !menu ? [] : menu.path ? noteItems(menu.path) : folderItems(menu.folder ?? "");

  return (
    <nav className="explorer" ref={nav} onKeyDown={onKeyDown}>
      <div className="tabs" role="tablist">
        {(["files", "types", "search"] as const).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? "on" : ""} onClick={() => { setTab(t); if (t === "search") setTimeout(() => searchRef.current?.focus(), 0); }} title={t === "search" ? "Search (Ctrl+Shift+F)" : undefined}>
            {t === "files" ? "Files" : t === "types" ? "Types" : "Search"}
          </button>
        ))}
        <div className="spacer" />
        <button className="icon" title="New note" onClick={onNewNote}>+</button>
      </div>
      {tab === "search"
        ? <SearchTab vault={vault} version={version} selected={selected} onOpen={onOpen} onFilterMap={onFilterMap} inputRef={searchRef} onOpenWord={onOpenWord} />
        : (
          <>
            <div className="explorer-head">
              <input type="search" placeholder="Find a note (Ctrl+O)" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Find a note" />
              <button className={"icon" + (follow ? " on" : "")} aria-pressed={follow} onClick={() => setFollow(!follow)} data-testid="explorer-follow" aria-label="Show the current note in the list"
                title={follow ? "The list opens at the current note. Click to stop." : "Open the list at the current note"}>⌖</button>
              {!query.trim() && groupKeys.length > 0 && <button className="icon" onClick={() => setExpanded(allExpanded ? new Set() : new Set(groupKeys))} title={allExpanded ? "Collapse all items" : "Expand all items"} aria-label={allExpanded ? "Collapse all items" : "Expand all items"}>{allExpanded ? "Collapse all" : "Expand all"}</button>}
            </div>
            {match && (
              <label className="toggle explorer-filter" title="Only list notes that match the map's filter">
                <input type="checkbox" checked={onlyMatching} onChange={(e) => setOnlyMatching(e.target.checked)} /> Only notes matching the filter
              </label>
            )}
            {marked.length > 1 && (
              <div className="picked-bar" role="toolbar" aria-label="The selected notes" data-testid="picked-bar">
                <b>{marked.length} selected</b>
                <button onClick={() => void moveTo(marked)}>Move to…</button>
                <button onClick={() => edit!.setProperty(marked)} data-testid="picked-set">Set property…</button>
                <button className="danger" onClick={() => onTrash!(marked)}>Delete</button>
                <button className="icon" title="Select none (Escape)" onClick={() => setPicked(new Set())}>×</button>
              </div>
            )}
            {rows.length ? <VirtualList rows={rows} render={renderRow} label="Notes" show={reveal} {...dnd}
              onContextMenu={edit && tab === "files" && !q ? (e) => { if ((e.target as Element).closest("[data-row]")) return; e.preventDefault(); setMenu({ folder: "", at: { x: e.clientX, y: e.clientY }, doc: e.currentTarget.ownerDocument }); } : undefined} /> : <div className="muted pad">No notes</div>}
          </>
        )}
      {menu && menuItems.length > 0 && <MenuList label={menu.path ? "Note" : "Folder"} at={menu.at} doc={menu.doc} onClose={() => setMenu(null)} items={menuItems} />}
    </nav>
  );
}

function NoteRow({ n, depth, sub, vault, selected, onOpen, onOpenText, canMove, onMenu, onDrag, rowKey, marked }: {
  n: NoteRecord; depth: number; sub?: string; vault: Vault; selected: string | null; onOpen: (p: string, e: React.MouseEvent) => void; onOpenText?: (p: string) => void;
  rowKey: string; /** One of several picked. */ marked: boolean; canMove: boolean; onMenu?: (path: string, e: React.MouseEvent) => void; onDrag: (path: string | null) => void;
}) {
  const c = colorOf(vault, n.type);
  return (
    <button className={"tree-note" + (n.path === selected ? " selected" : "") + (marked ? " marked" : "")} aria-selected={marked || n.path === selected} onClick={(e) => onOpen(n.path, e)} onDoubleClick={onOpenText ? (e) => { if (!e.ctrlKey && !e.shiftKey && !e.metaKey) onOpenText(n.path); } : undefined}
      title={n.path + (n.place ? "" : " · drag onto the map to place it") + (canMove ? " · drag onto a folder to move it" : "") + (onOpenText ? " · double-click to write in it" : "")}
      style={{ paddingLeft: 8 + depth * 12 }} draggable data-row={rowKey} data-path={n.path} data-folder={canMove ? n.folder : undefined}
      onContextMenu={onMenu && ((e) => { e.preventDefault(); onMenu(n.path, e); })} onDragEnd={() => onDrag(null)}
      onDragStart={(e) => { onDrag(n.path); e.dataTransfer.setData(NOTE_DRAG_TYPE, n.path); e.dataTransfer.effectAllowed = "move"; }}>
      <span className="dot" style={{ background: n.place ? c : "transparent", borderColor: c }} />
      <span className="title">{n.title}</span>
      {vault.isSecret(n) && <span className="gm" title="GM-only">GM</span>}
      {sub && <span className="sub">{sub}</span>}
    </button>
  );
}

function SearchTab({ vault, version, selected, onOpen, onFilterMap, inputRef, onOpenWord }: {
  vault: Vault; version: number; selected: string | null; onOpen: (p: string) => void; onFilterMap: (q: string) => void; inputRef: React.RefObject<HTMLInputElement | null>; onOpenWord?: (lang: string, id: string) => void;
}) {
  const [mode, setMode] = useState<"text" | "query">("text");
  const [text, setText] = useState("");
  const result = useMemo(() => {
    if (!text.trim()) return null;
    if (mode === "text") return { kind: "text" as const, hits: fullTextSearch(vault.notes.values(), text), words: findWords(vault, text) };
    const c = compileQuery(text, vault.queryContext());
    if (!c.ok) return { kind: "error" as const, error: c.error };
    return { kind: "query" as const, notes: [...vault.notes.values()].filter(c.test).sort((a, b) => a.title.localeCompare(b.title)) };
  }, [vault, version, text, mode]);
  const count = result?.kind === "text" ? result.hits.length : result?.kind === "query" ? result.notes.length : 0;
  const asQuery = mode === "query" ? text : [...text.matchAll(/"([^"]+)"|(\S+)/g)].map((m) => `"${m[1] ?? m[2]}"`).join(" and ");
  return (
    <div className="search-tab">
      <div className="explorer-head">
        <input ref={inputRef} type="search" placeholder={mode === "text" ? "Search all text" : "type = city and population > 1000"} value={text}
          onChange={(e) => setText(e.target.value)} aria-label="Search" />
      </div>
      <div className="search-opts">
        <div className="seg" role="group" aria-label="Search mode">
          <button className={mode === "text" ? "on" : ""} onClick={() => setMode("text")}>Text</button>
          <button className={mode === "query" ? "on" : ""} onClick={() => setMode("query")}>Query</button>
        </div>
        {result && result.kind !== "error" && <span className="muted">{count === 200 && mode === "text" ? "200+" : count} found</span>}
        <div className="spacer" />
        {result && result.kind !== "error" && count > 0 && <button onClick={() => onFilterMap(asQuery)} title="Use this as the map's filter">Filter map</button>}
      </div>
      {result?.kind === "error" && <div className="banner error">{result.error}</div>}
      <div className="search-results">
        {result?.kind === "text" && result.words.length > 0 && onOpenWord && <details className="search-words" open><summary>Words ({result.words.length === 40 ? "40+" : result.words.length})</summary>
          {result.words.map((w) => <button key={w.lang + w.entry.id} className="hit" onClick={() => onOpenWord(w.lang, w.entry.id)} data-testid="word-hit"><div className="hit-title">{w.entry.form}<span className="sub">{vault.get(w.lang)?.title}</span></div><div className="snippet">{w.entry.senses.map((s) => s.gloss).filter(Boolean).join("; ")}</div></button>)}
        </details>}
        {result?.kind === "text" && result.hits.map((h) => (
          <button key={h.note.path} className={"hit" + (h.note.path === selected ? " selected" : "")} onClick={() => onOpen(h.note.path)}>
            <div className="hit-title"><span className="dot" style={{ background: colorOf(vault, h.note.type) }} />{h.note.title}{vault.isSecret(h.note) && <span className="gm">GM</span>}</div>
            {h.snippets.map((s) => (
              <div key={s.line} className="snippet"><span className="ln">{s.line + 1}</span>{highlight(s.text, s.ranges)}</div>
            ))}
          </button>
        ))}
        {result?.kind === "query" && result.notes.slice(0, 500).map((n) => (
          <button key={n.path} className={"hit" + (n.path === selected ? " selected" : "")} onClick={() => onOpen(n.path)}>
            <div className="hit-title"><span className="dot" style={{ background: colorOf(vault, n.type) }} />{n.title}<span className="sub">{n.type}</span>{vault.isSecret(n) && <span className="gm">GM</span>}</div>
          </button>
        ))}
        {!result && (
          <div className="muted pad small">
            <p><b>Text</b> finds notes containing every word; use quotes for a phrase.</p>
            <p><b>Query</b> uses the filter language: <code>type in (city, town)</code>, <code>population &gt;= 10000</code>, <code>tag:port</code>, <code>region = [[Aldor]]</code>, <code>linksTo [[Varn]]</code>, <code>has ruler</code>, <code>secret</code>, joined with <code>and</code> / <code>or</code> / <code>not</code>.</p>
            <p><b>Relations</b>: <code>descendant-of [[Rodion]]</code>, <code>ancestor-of</code>, <code>kin-of [[Vanya]] depth 2</code>, <code>allied-with [[House Aldor]]</code>, <code>related-to [[Aleks]] via parent, spouse depth 3</code>, <code>path [[A]] to [[B]]</code>. They hold at the time cursor: a family that isn't born yet has no relations.</p>
          </div>
        )}
      </div>
    </div>
  );
}

function highlight(text: string, ranges: [number, number][]) {
  const out: React.ReactNode[] = [];
  let at = 0;
  for (const [a, b] of ranges) {
    if (a < at) continue;
    out.push(text.slice(at, a), <mark key={a}>{text.slice(a, b)}</mark>);
    at = b;
  }
  out.push(text.slice(at));
  return out;
}
