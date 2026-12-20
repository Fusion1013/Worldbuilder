/**
 * Plain-text helpers for note bodies, used by the Text view (TEXT-EDITOR.md §9.3).
 */

/**
 * Words in a note body, as a reader would count them: code blocks, inline code, %% comments %%,
 * HTML comments, link targets and URLs don't count; a link counts as the text it shows.
 */
export function wordCount(body: string): number {
  const t = withoutFences(body)
    .replace(/%%[\s\S]*?%%/g, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/`[^`\n]*`/g, " ")
    .replace(/!?\[\[([^\]|\n]*)\|([^\]\n]*)\]\]/g, " $2 ")                             // [[target|shown]]
    .replace(/!?\[\[([^\]\n]*)\]\]/g, (_, x: string) => " " + x.replace(/[#^]/g, " ") + " ")
    .replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, " $1 ")                                      // [shown](url)
    .replace(/\bhttps?:\/\/\S+/g, " ")
    .replace(/(^|\s)\^[\w-]+(?=\s|$)/g, " ");                                            // block ids
  return (t.match(/[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu) ?? []).length;
}

/** The body with fenced code blocks blanked out (an unclosed fence runs to the end). */
function withoutFences(body: string): string {
  const out: string[] = [];
  let fence: string | null = null;
  for (const ln of body.replace(/\r\n?/g, "\n").split("\n")) {
    const f = /^\s*(`{3,}|~{3,})/.exec(ln);
    if (fence === null) { if (f) fence = f[1]; else out.push(ln); continue; }
    if (f && f[1][0] === fence[0] && f[1].length >= fence.length && !ln.trim().slice(f[1].length).trim()) fence = null;
  }
  return out.join("\n");
}
