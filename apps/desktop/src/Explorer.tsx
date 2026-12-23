import { useEffect, useMemo, useRef, useState } from "react";
import { compileQuery, findWords, fullTextSearch, type NoteRecord, type Vault } from "@worldbuilder/core";
import { colorOf } from "./mapstyle.ts";
import { NOTE_DRAG_TYPE } from "./MapView.tsx";

interface Props {
  vault: Vault;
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
}

type Row =
  | { kind: "group"; key: string; label: string; depth: number; open: boolean; count?: number; color?: string }
  | { kind: "note"; key: string; note: NoteRecord; depth: number; sub?: string };

const ROW_H = 24;
const linkName = (v: unknown) => (typeof v === "string" ? /\[\[([^\]|#^]+)/.exec(v)?.[1].trim() : undefined);

/** A list that renders only the rows in view: stays fast with tens of thousands of notes. */
function VirtualList({ rows, render, label }: { rows: Row[]; render: (r: Row) => React.ReactNode; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(0);
  const [h, setH] = useState(600);
  useEffect(() => {
    const el = ref.current!;
    const ro = new ResizeObserver(() => setH(el.clientHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const first = Math.max(0, Math.floor(top / ROW_H) - 10);
  const last = Math.min(rows.length, Math.ceil((top + h) / ROW_H) + 10);
  return (
    <div className="tree" ref={ref} onScroll={(e) => setTop((e.target as HTMLDivElement).scrollTop)} role="tree" aria-label={label}>
      <div style={{ height: rows.length * ROW_H, position: "relative" }}>
        {rows.slice(first, last).map((r, i) => (
          <div key={r.key} className="row" style={{ top: (first + i) * ROW_H, height: ROW_H }}>{render(r)}</div>
        ))}
      </div>
    </div>
  );
}

export function Explorer({ vault, version, selected, onOpen, onOpenText, onNewNote, match, onFilterMap, searchNonce, onOpenWord }: Props) {
  const [tab, setTab] = useState<"files" | "types" | "search">("files");
  const [query, setQuery] = useState("");
  const [onlyMatching, setOnlyMatching] = useState(false);
  // Groups start collapsed; keeping only explicitly expanded keys also makes
  // newly discovered folders/types collapsed when the vault changes.
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const toggle = (k: string) => setExpanded((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => { if (searchNonce) { setTab("search"); setTimeout(() => searchRef.current?.focus(), 0); } }, [searchNonce]);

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
  }, [notes, q, tab, expanded, vault, version]);

  const renderRow = (r: Row) => r.kind === "group"
    ? (
      <button className="folder-name" onClick={() => toggle(r.key)} style={{ paddingLeft: 6 + r.depth * 12 }} aria-expanded={r.open}>
        {r.open ? "▾" : "▸"} {r.color && <span className="dot" style={{ background: r.color }} />}{r.label}{r.count !== undefined && <span className="count">{r.count}</span>}
      </button>
    )
    : <NoteRow n={r.note} depth={r.depth} sub={r.sub} vault={vault} selected={selected} onOpen={onOpen} onOpenText={onOpenText} />;

  return (
    <nav className="explorer">
      <div className="tabs" role="tablist">
        {(["files", "types", "search"] as const).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? "on" : ""} onClick={() => setTab(t)} title={t === "search" ? "Search (Ctrl+Shift+F)" : undefined}>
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
              {!query.trim() && groupKeys.length > 0 && <button className="icon" onClick={() => setExpanded(allExpanded ? new Set() : new Set(groupKeys))} title={allExpanded ? "Collapse all items" : "Expand all items"} aria-label={allExpanded ? "Collapse all items" : "Expand all items"}>{allExpanded ? "Collapse all" : "Expand all"}</button>}
            </div>
            {match && (
              <label className="toggle explorer-filter" title="Only list notes that match the map's filter">
                <input type="checkbox" checked={onlyMatching} onChange={(e) => setOnlyMatching(e.target.checked)} /> Only notes matching the filter
              </label>
            )}
            {rows.length ? <VirtualList rows={rows} render={renderRow} label="Notes" /> : <div className="muted pad">No notes</div>}
          </>
        )}
    </nav>
  );
}

function NoteRow({ n, depth, sub, vault, selected, onOpen, onOpenText }: { n: NoteRecord; depth: number; sub?: string; vault: Vault; selected: string | null; onOpen: (p: string) => void; onOpenText?: (p: string) => void }) {
  const c = colorOf(vault, n.type);
  return (
    <button className={"tree-note" + (n.path === selected ? " selected" : "")} onClick={() => onOpen(n.path)} onDoubleClick={onOpenText ? () => onOpenText(n.path) : undefined}
      title={n.path + (n.place ? "" : " · drag onto the map to place it") + (onOpenText ? " · double-click to write in it" : "")}
      style={{ paddingLeft: 8 + depth * 12 }} draggable
      onDragStart={(e) => { e.dataTransfer.setData(NOTE_DRAG_TYPE, n.path); e.dataTransfer.effectAllowed = "move"; }}>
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
