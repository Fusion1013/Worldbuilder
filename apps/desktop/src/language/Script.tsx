/** Words in a script: in notes, on cards, and as a sheet to hand out (LANGUAGES.md §7.2, §13.5). */
import { useEffect, useMemo, useState } from "react";
import {
  DIRECTIONS, handout, handoutScript, layoutScript, pageSvg, PAPERS, picturePdf, scriptBlock, scriptFile, scriptsOf, directionOf,
  type Direction, type GlyphSet, type NoteRecord, type Paper, type Vault, type Written,
} from "@worldbuilder/core";
import { download } from "../battle/common.ts";
import { svgToPng } from "../battle/summary.ts";
import { useEscape } from "../util.ts";

/** Written words as a picture that takes the colour of the text around it. */
export function ScriptText({ set, written, direction = "ltr", size = 28, length, label, testid }: { set: GlyphSet; written: Written; direction?: Direction; size?: number; length?: number; label?: string; testid?: string }) {
  const { page, html } = useMemo(() => { const page = layoutScript(set, written.words, { size, direction, length }); return { page, html: pageSvg(set, page, size) }; }, [set, written, direction, size, length]);
  if (!page.items.length) return null;
  const m = size * 0.06;
  return <svg className="script-text" role="img" aria-label={label ?? "Words in a script"} width={page.w + 2 * m} height={page.h + 2 * m} viewBox={`${-m} ${-m} ${page.w + 2 * m} ${page.h + 2 * m}`} dangerouslySetInnerHTML={{ __html: html }} data-testid={testid} />;
}

/** A `wb-script` block in a note. */
export function ScriptCard({ vault, version, note, code, onOpen }: { vault: Vault; version?: number; note?: string; code: string; onOpen: (path: string) => void }) {
  const b = useMemo(() => scriptBlock(vault, note, code), [vault, version, note, code]);
  if (typeof b === "string") return <pre className="md-code"><code>{code}</code><div className="le-issue">{b}</div></pre>;
  return (
    <div className="script-card" title={vault.player ? undefined : b.text} data-testid="script-card">
      <ScriptText set={b.set} written={b.written} direction={b.direction} size={b.size} length={b.direction === "ttb" ? 300 : 620} label={b.text ?? "A text in a script"} />
      <div className="muted small"><button className="linkish" onClick={() => onOpen(b.script)}>{vault.get(b.script)?.title}</button>{b.written.missing.length > 0 && !vault.player && <span className="le-issue"> has no letter for {b.written.missing.join(", ")}</span>}</div>
    </div>
  );
}

const measurer = () => { const g = document.createElement("canvas").getContext("2d")!; return (text: string, size: number, italic: boolean) => { g.font = `${italic ? "italic " : ""}${size}px "Palatino Linotype", "Book Antiqua", Palatino, Georgia, serif`; return g.measureText(text).width; }; };
const jpegOf = async (png: Blob): Promise<{ bytes: Uint8Array; w: number; h: number }> => {
  const im = await createImageBitmap(png), c = document.createElement("canvas"), g = c.getContext("2d")!;
  c.width = im.width; c.height = im.height;
  g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(im, 0, 0);
  const b = await new Promise<Blob>((ok, no) => c.toBlob((x) => (x ? ok(x) : no(new Error("The page couldn't be drawn"))), "image/jpeg", 0.92));
  return { bytes: new Uint8Array(await b.arrayBuffer()), w: c.width, h: c.height };
};
/** A text as a sheet to print or show. */
export function HandoutDialog({ vault, version, note, onClose }: { vault: Vault; version: number; note: NoteRecord; onClose: () => void }) {
  useEscape(onClose);
  const drawn = useMemo(() => scriptsOf(vault).filter((s) => scriptFile(vault, s.path).set.glyphs.length > 0), [vault, version]);
  const [script, setScript] = useState(() => handoutScript(vault, note.path) ?? ""), [paper, setPaper] = useState<Paper>("parchment"), [title, setTitle] = useState(false), [translation, setTranslation] = useState(false), [size, setSize] = useState(44), [wrong, setWrong] = useState("");
  const measure = useMemo(measurer, []), h = useMemo(() => handout(vault, note.path, { script: script || undefined, paper, title, translation, size, measure }), [vault, version, note, script, paper, title, translation, size, measure]);
  const [url, setUrl] = useState("");
  useEffect(() => { if (typeof h === "string") { setUrl(""); return; } const u = URL.createObjectURL(new Blob([h.svg], { type: "image/svg+xml" })); setUrl(u); return () => URL.revokeObjectURL(u); }, [h]);
  const name = `${note.title} (handout)`.replace(/[\\/:*?"<>|]/g, "-"), fail = (e: unknown) => setWrong(e instanceof Error ? e.message : String(e));
  // A4 is 595 points wide; a long text gets a longer page
  const pdf = async (svg: string, w: number, hh: number) => { const j = await jpegOf(await svgToPng(svg, 3)); download(`${name}.pdf`, new Blob([picturePdf(j.bytes, j, 595, Math.round((595 * hh) / w)) as BlobPart], { type: "application/pdf" })); };
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal wide export-dialog" role="dialog" aria-label="Handout" data-testid="handout">
        <div className="modal-head"><h3>Handout: {note.title}</h3><div className="spacer" /><button onClick={onClose} aria-label="Close">×</button></div>
        <div className="export-body">
          <div className="export-opts">
            <label>Written in <select value={script} onChange={(e) => setScript(e.target.value)} data-testid="handout-script"><option value="">letters, as in the note</option>{drawn.map((s) => <option key={s.path} value={s.path}>{s.title}</option>)}</select></label>
            <label>On <select value={paper} onChange={(e) => setPaper(e.target.value as Paper)} data-testid="handout-paper">{(Object.keys(PAPERS) as Paper[]).map((k) => <option key={k} value={k}>{PAPERS[k]}</option>)}</select></label>
            <label>Size of the letters <input type="range" min={24} max={90} value={size} onChange={(e) => setSize(Number(e.target.value))} /></label>
            <label className="chk"><input type="checkbox" checked={title} onChange={(e) => setTitle(e.target.checked)} /> Title</label>
            <label className="chk"><input type="checkbox" checked={translation} onChange={(e) => setTranslation(e.target.checked)} data-testid="handout-translation" /> Translation under each sentence</label>
            {typeof h === "string" ? <div className="le-issue">{h}</div> : <>
              {h.missing.length > 0 && <div className="le-issue">The script has no letter for {h.missing.join(", ")}</div>}
              {h.secrets.length > 0 && <div className="le-issue">This shows words that are the GM's alone: {h.secrets.join(", ")}</div>}
            </>}
            {wrong && <div className="le-issue">{wrong}</div>}
            <div className="modal-buttons">
              <button disabled={typeof h === "string"} onClick={() => typeof h !== "string" && void pdf(h.svg, h.w, h.h).catch(fail)} data-testid="handout-pdf">Download PDF</button>
              <button className="primary" disabled={typeof h === "string"} onClick={() => typeof h !== "string" && void svgToPng(h.svg, 2).then((b) => download(`${name}.png`, b)).catch(fail)} data-testid="handout-png">Download PNG</button>
            </div>
          </div>
          <div className="export-preview">{url && <img src={url} alt="Preview of the handout" data-testid="handout-preview" />}</div>
        </div>
      </div>
    </div>
  );
}

/** What a script's note says of its letters, in its panel. */
export function NoteScript({ vault, version, note, onEdit }: { vault: Vault; version: number; note: NoteRecord; onEdit?: () => void }) {
  const { set } = useMemo(() => scriptFile(vault, note.path), [vault, version, note]);
  return (
    <section className="note-time" data-testid="note-script">
      <h3>Letters</h3>
      {set.glyphs.length ? <div className="script-letters">{set.glyphs.map((g) => <span key={g.name} title={g.writes.join(", ") || g.name}><ScriptText set={set} written={{ words: [[{ glyph: g }]], missing: [] }} size={26} label={g.name} /><small className="muted">{g.writes[0] ?? g.name}</small></span>)}</div> : <div className="muted small">None drawn yet.</div>}
      <div className="muted small">Written {DIRECTIONS[directionOf(vault, note.path)]}.{onEdit && <> <button className="linkish" onClick={onEdit} data-testid="open-letters">Draw its letters</button></>}</div>
    </section>
  );
}
