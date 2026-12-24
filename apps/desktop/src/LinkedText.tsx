// Text with [[links]] in it, shown as it reads (UX review 2 §4.5): each link is its display text, a button when its note exists.
import type { ReactNode } from "react";
import type { Vault } from "@worldbuilder/core";

export const INLINE_LINK = /!?\[\[([^\]|]+?)(?:\|([^\]]+))?\]\]/g;
/** `"[[Gulstad, City of Gold|Gulstad]] is founded"` → "Gulstad is founded". */
export const plainText = (s: string) => s.replace(INLINE_LINK, (_m, t: string, a?: string) => (a ?? t.split(/[#^]/)[0]).trim());

/** Is there a link in it? A list written in brackets, `[[0, 0], [10, 10]]`, isn't one. */
export const hasLink = (s: string) => [...s.matchAll(INLINE_LINK)].some((m) => !/^[\s\d.,+-]*$/.test(m[1]) && !m[1].includes("["));

export function LinkedText({ vault, text, onOpen }: { vault: Vault; text: string; onOpen?: (path: string) => void }) {
  if (!text.includes("[[")) return <>{text}</>;
  const out: ReactNode[] = [];
  let at = 0, k = 0;
  for (const m of text.matchAll(INLINE_LINK)) {
    if (m.index! > at) out.push(text.slice(at, m.index));
    const target = m[1].split(/[#^]/)[0].trim(), shown = (m[2] ?? target).trim(), path = vault.resolve(target);
    out.push(path && onOpen ? <button key={k++} type="button" className="linkish" title={`Open ${vault.get(path)?.title ?? shown}`} onClick={(e) => { e.stopPropagation(); onOpen(path); }}>{shown}</button>
      : path ? shown : <span key={k++} className="link-missing" title={`There is no note called "${target}"`}>{shown}</span>);
    at = m.index! + m[0].length;
  }
  if (at < text.length) out.push(text.slice(at));
  return <>{out}</>;
}
