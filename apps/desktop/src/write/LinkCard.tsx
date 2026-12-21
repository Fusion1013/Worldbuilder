/**
 * The card shown when the pointer rests on a link (TEXT-EDITOR.md §6.4, §8.2): a preview of the
 * linked note, or what's wrong with the link and how to fix it.
 */
import { useMemo } from "react";
import { excerptOf, linkTarget, splitNote, type LinkIssue, type Vault } from "@worldbuilder/core";
import { colorOf } from "../mapstyle.ts";
import { Markdown, type MdContext } from "../markdown/render.tsx";

export interface CardAt {
  /** The link text's box on screen. */
  rect: { left: number; top: number; bottom: number };
  target: string;
  heading?: string;
  /** The note it resolves to. */
  path?: string;
  issue?: LinkIssue;
}

interface Props {
  vault: Vault;
  version: number;
  card: CardAt;
  onOpen: (path: string) => void;
  onOpenTab?: (path: string) => void;
  onCreate: (name: string) => void;
  /** Point the link at another note (a shared title's fix), given the new link target. */
  onRetarget?: (target: string) => void;
  onEnter: () => void;
  onLeave: () => void;
}

export function LinkCard({ vault, version, card, onOpen, onOpenTab, onCreate, onRetarget, onEnter, onLeave }: Props) {
  const { issue } = card;
  const n = card.path ? vault.get(card.path) : undefined;
  const below = card.rect.bottom + 300 < window.innerHeight;
  const style: React.CSSProperties = {
    left: Math.max(8, Math.min(card.rect.left, window.innerWidth - 380)),
    ...(below ? { top: card.rect.bottom + 4 } : { bottom: window.innerHeight - card.rect.top + 4 }),
  };
  const ctx = useMemo<MdContext | null>(() => (n ? { vault, note: n, onOpen, gm: true, depth: 2, version } : null), [vault, n, onOpen, version]);
  const excerpt = useMemo(() => (n ? excerptOf(splitNote(n.text).body, issue?.kind === "anchor" ? undefined : card.heading) : ""), [n, card.heading, issue?.kind]);

  return (
    <div className="link-card" style={style} onMouseEnter={onEnter} onMouseLeave={onLeave} role="dialog" aria-label="Link" data-testid="link-card">
      {issue?.kind === "missing" && (
        <div className="lc-issue">
          <p>No note is called <b>{card.target}</b> yet.</p>
          <button className="primary" onClick={() => onCreate(card.target)} data-testid="lc-create">Create note…</button>
        </div>
      )}
      {issue?.kind === "anchor" && (
        <div className="lc-issue"><p>{n ? <b>{n.title}</b> : "This note"} has no {card.heading?.startsWith("^") ? "block" : "heading"} <b>{card.heading?.replace(/^\^/, "")}</b>.</p></div>
      )}
      {issue?.kind === "ambiguous" && (
        <div className="lc-issue">
          <p>Several notes are called <b>{card.target}</b>. The link goes to the first; pick one to make it exact:</p>
          <div className="lc-choices">
            {issue.candidates!.map((p) => (
              <button key={p} onClick={() => onRetarget?.(linkTarget(vault, p))} title={`Link to ${p}`}>{p.replace(/\.md$/i, "")}</button>
            ))}
          </div>
        </div>
      )}
      {issue?.kind === "leak" && (
        <div className="lc-issue lc-leak"><p>🔒 <b>{n?.title}</b> is GM-only. Players will see the link text, but not the note.</p></div>
      )}
      {n && ctx && (
        <div className="lc-preview">
          <div className="lc-head">
            <b>{n.title}{card.heading && issue?.kind !== "anchor" ? ` › ${card.heading.replace(/^\^/, "")}` : ""}</b>
            <span className="type-badge" style={{ background: colorOf(vault, n.type) }}>{n.type}</span>
            {vault.isSecret(n) && <span className="gm">GM only</span>}
            <button className="lc-open" onClick={() => onOpen(n.path)}>Open</button>
            {onOpenTab && <button className="lc-open" onClick={() => onOpenTab(n.path)} title="Ctrl+click a link does the same">Open in new tab</button>}
          </div>
          {excerpt ? <Markdown text={excerpt} ctx={ctx} className="md-preview lc-body" /> : <p className="muted">This note has no text yet.</p>}
        </div>
      )}
    </div>
  );
}
