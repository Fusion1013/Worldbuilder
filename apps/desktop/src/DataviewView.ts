import { display, noteHere, runDataview, type DvLink, type DvResult, type DvValue, type NoteRecord, type Vault } from "@worldbuilder/core";

const isLink = (v: unknown): v is DvLink => !!v && typeof v === "object" && (v as DvLink).kind === "link";

/**
 * Render a ```dataview block's result as DOM (it sits inside CodeMirror as a block widget).
 * DataviewJS isn't run: scripts from a vault are code, and Worldbuilder doesn't execute them.
 */
export function renderDataview(vault: Vault, self: NoteRecord, query: string, js: boolean, open: (path: string) => void): HTMLElement {
  const box = document.createElement("div");
  box.className = "dv-result";
  if (js) {
    box.classList.add("muted");
    box.textContent = "DataviewJS isn't run here (it's code). Obsidian with Dataview shows it.";
    return box;
  }
  const t0 = performance.now();
  const r: DvResult = runDataview(query, { notes: vault.notes.values(), resolve: (x) => vault.resolve(x), get: (p) => vault.get(p), here: (p, a) => noteHere(vault, vault.get(p), a, vault.present())?.value, backlinks: (p) => vault.backlinks(p) }, self);
  const ms = performance.now() - t0;
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
    const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e;
  };
  const value = (v: DvValue | undefined): Node => {
    if (v === undefined || v === null) return document.createTextNode("");
    if (isLink(v)) {
      const path = v.path ?? vault.resolve(v.target);
      const a = el("a", "dv-link" + (path ? "" : " unresolved"), display(v));
      if (path) a.onclick = (e) => { e.preventDefault(); open(path); };
      return a;
    }
    if (Array.isArray(v)) {
      const span = el("span");
      v.forEach((x, k) => { if (k) span.append(", "); span.append(value(x)); });
      return span;
    }
    return document.createTextNode(display(v));
  };
  const heading = (key: DvValue | undefined) => { if (key === undefined) return; const h = el("div", "dv-group"); h.append(value(key)); box.append(h); };

  if (r.kind === "error") { box.classList.add("bad"); box.textContent = `Dataview: ${r.message}`; return box; }
  let rows = 0;
  if (r.kind === "list") {
    for (const g of r.groups) {
      heading(g.key);
      const ul = el("ul");
      for (const it of g.items) {
        const li = el("li");
        if (it.id) li.append(value(it.id));
        if (it.id && it.value !== undefined) li.append(": ");
        if (it.value !== undefined) li.append(value(it.value));
        ul.append(li); rows++;
      }
      box.append(ul);
    }
  } else if (r.kind === "table") {
    for (const g of r.groups) {
      heading(g.key);
      const table = el("table");
      const tr = el("tr");
      for (const h of r.headers) tr.append(el("th", undefined, h));   // includes "File" when the query has an ID column
      table.append(el("thead")); table.tHead!.append(tr);
      const body = el("tbody");
      for (const row of g.rows) {
        const rr = el("tr");
        if (r.withId) { const td = el("td"); td.append(value(row.id)); rr.append(td); }
        for (const c of row.cells) { const td = el("td"); td.append(value(c)); rr.append(td); }
        body.append(rr); rows++;
      }
      table.append(body);
      box.append(table);
    }
  } else if (r.kind === "task") {
    for (const g of r.groups) {
      heading(g.file);
      const ul = el("ul", "dv-tasks");
      for (const t of g.tasks) {
        const li = el("li", t.done ? "done" : "", (t.done ? "☑ " : "☐ ") + t.text);
        ul.append(li); rows++;
      }
      box.append(ul);
    }
  }
  if (!rows) box.append(el("div", "muted", "No results"));
  box.append(el("div", "dv-foot", `Dataview · ${rows} result${rows === 1 ? "" : "s"} · ${ms < 1 ? "<1" : Math.round(ms)} ms`));
  return box;
}
