/** Notes that are linked but don't exist (WORKBENCH.md §5.1). */
import { useState } from "react";
import { folderFor, guessNote, ignoreLinkMutations, linkKey, splitLink, wantedNotes, type Vault, type Wanted, type WantedMention } from "@worldbuilder/core";
import type { NewNoteRequest } from "../NewNoteDialog.tsx";
import { RelinkDialog } from "./RelinkDialog.tsx";
import { More, PAGE, type WorkbenchProps } from "./WorkbenchView.tsx";

const plural = (k: number, one: string) => `${k} ${one}${k === 1 ? "" : "s"}`;
/** A line with its links as a reader sees them. */
const asRead = (s: string) => s.replace(/!?\[\[([^\]\n]+)\]\]/g, (_, inner: string) => { const l = splitLink(inner); return l.display ?? l.target.split("/").pop()!; });
/** Rows left open, so they still are after a visit to the Text view. */
const opened = new Set<string>();

export function WantedTab(p: WorkbenchProps & { list: Wanted[] }) {
  const { list, vault, prefs } = p;
  const [limit, setLimit] = useState(PAGE);
  const [relink, setRelink] = useState<Wanted | null>(null);
  const names = list.filter((w) => !w.date), dates = list.filter((w) => w.date);
  const row = (w: Wanted) => <WantedRow key={w.key} {...p} w={w} onRelink={() => setRelink(w)} />;
  return (
    <>
      <p className="muted">{prefs.notNeeded ? "Links you marked as not needing a note." : "Names that notes link to, with no note behind them. The ones most notes mention come first."}</p>
      {!list.length && <div className="empty" data-testid="wk-empty">{prefs.notNeeded ? "Nothing is marked as not needed." : prefs.scoped && p.match ? "In the notes that match the filter, every link leads to a note." : "Every link leads to a note."}</div>}
      {names.slice(0, limit).map(row)}
      <More total={names.length} shown={limit} onMore={() => setLimit(limit + PAGE)} />
      {dates.length > 0 && <details className="wk-dates"><summary>{plural(dates.length, "bare date")}</summary>{dates.map(row)}</details>}
      {relink && <RelinkDialog vault={vault} version={p.version} run={p.run} wanted={relink} onClose={() => setRelink(null)} />}
    </>
  );
}

/** What the New note dialog starts with for a missing note. */
export function wantedRequest(vault: Vault, w: Wanted): NewNoteRequest {
  const g = guessNote(vault, w), near = w.mentions.map((m) => m.path);
  return {
    name: w.name, linked: w.name, type: g.sure && g.type ? g.type : "", hint: g.sure ? undefined : g.type, folder: g.folder, props: g.props,
    // a folder in the link itself is where the note has to be
    folderFor: w.target.includes("/") ? undefined : (type, secret) => folderFor(vault, type, near, secret),
  };
}

/** The same for a link's target, wherever the broken link was seen. */
export function missingRequest(vault: Vault, target: string): NewNoteRequest {
  const key = linkKey(target);
  const w = wantedNotes(vault).find((x) => x.key === key) ?? wantedNotes(vault, { notNeeded: true }).find((x) => x.key === key);
  const name = target.replace(/\.md$/i, "").split("/").pop()!.trim();
  return w ? wantedRequest(vault, w) : { name, linked: name };
}

function WantedRow({ w, vault, run, onWrite, onOpen, onNewNote, onRelink, prefs }: WorkbenchProps & { w: Wanted; onRelink: () => void }) {
  const [open, setOpen] = useState(opened.has(w.key));
  const toggle = () => { if (open) opened.delete(w.key); else opened.add(w.key); setOpen(!open); };
  const title = (path: string) => vault.get(path)?.title ?? path;
  const near = w.near ? title(w.near) : null;
  const create = () => onNewNote(wantedRequest(vault, w));
  const go = (m: WantedMention) => { if (m.line) onWrite(m.path, m.line); else onOpen(m.path); };
  const mention = (m: WantedMention) => <><b>{title(m.path)}</b>{m.property && <span className="muted"> {m.property}</span>} <span className="wk-text">{asRead(m.text)}</span>{m.secret && <span className="wk-gm" title="Players don't see this mention"> GM only</span>}</>;
  return (
    <div className="wk-row" data-testid="wanted-row">
      <div className="wk-head">
        <button className="wk-main" aria-expanded={open} onClick={toggle}>
          <span className="wk-title"><span aria-hidden="true">{open ? "▾" : "▸"}</span> {w.name}</span>
          <span className="muted">{plural(w.notes, "note")} · {plural(w.mentions.length, "link")}{w.secretOnly && " · only in GM-only text"}</span>
        </button>
        <div className="wk-actions">
          {prefs.notNeeded
            ? <button onClick={() => void run(`List ${w.name} as wanted again`, ignoreLinkMutations(vault, w.target, false))}>Restore</button>
            : <>
                {near && <button className="primary" onClick={onRelink} title="Point these links at that note" data-testid="wanted-near">Link to {near}…</button>}
                <button onClick={create} data-testid="wanted-create">Create…</button>
                {!near && <button onClick={onRelink} data-testid="wanted-relink">Link to existing…</button>}
                <button onClick={() => void run(`${w.name} needs no note`, ignoreLinkMutations(vault, w.target, true))} disabled={vault.workbench.errors.length > 0} title="Leave it out of this list, for everyone who works on this world" data-testid="wanted-ignore">Not needed</button>
              </>}
        </div>
      </div>
      {open
        ? <ul className="wk-mentions">{w.mentions.map((m, i) => <li key={i}><button className="linkish" onClick={() => go(m)} title={m.line ? `Open at line ${m.line}` : "Show the note"}>{mention(m)}</button></li>)}</ul>
        : <div className="wk-first">{mention(w.mentions[0])}</div>}
    </div>
  );
}
