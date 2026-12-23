/** The Languages panel (LANGUAGES.md §19, L1): every language by family, and where it is spoken at the date shown. */
import { useMemo } from "react";
import {
  familyTree, formatArea, languageIndex, LANGUAGES, spokenArea, speechCells, speechPoints, languageSetup, spokenNatively,
  type Cursor, type LanguageInfo, type Mutation, type NoteRecord, type Vault,
} from "@worldbuilder/core";
import type { NewNoteRequest } from "../NewNoteDialog.tsx";
import { Alike, Borrowed, FamilyChart, type AlikePrefs } from "./Family.tsx";
import { People, type PeoplePrefs } from "./People.tsx";
import { LAYER_ROLES, type LanguagesLayerState } from "./layerState.ts";

const VIEWS = { list: "List", tree: "Tree", alike: "Alike", borrowed: "Borrowed", people: "People" } as const;
type View = keyof typeof VIEWS;
export interface LanguagesPrefs { find?: string; here?: boolean; view?: View; loans?: boolean; alike?: AlikePrefs; people?: PeoplePrefs }

export function LanguagesView({ vault, version, space, cursor, match, selected, layer, onLayer, prefs, onPrefs, onOpen, onNew, onEdit, run }: {
  vault: Vault; version: number; space: string; cursor: Cursor; match: ((n: NoteRecord) => boolean) | null; selected: string | null;
  layer: LanguagesLayerState; onLayer: (s: LanguagesLayerState) => void; prefs: LanguagesPrefs; onPrefs: (p: LanguagesPrefs) => void;
  onOpen: (path: string) => void; onNew?: (r: NewNoteRequest) => void; onEdit?: (path: string, word?: string) => void; run?: (label: string, ms: Mutation[]) => Promise<boolean>;
}) {
  const { byPath, familyColors } = languageIndex(vault);
  // the same objects until something dated changes: moving through time doesn't measure every area again
  const now = LAYER_ROLES.flatMap((r) => [speechCells(vault, space, cursor, r), speechPoints(vault, space, cursor, r)] as unknown[]);
  const where = useMemo(() => new Map([...byPath.keys()].map((p) => [p, spokenArea(vault, p, space, cursor)])), [vault, version, space, ...now]);   // eslint-disable-line react-hooks/exhaustive-deps

  const view = prefs.view ?? "list";
  const find = (prefs.find ?? "").trim().toLowerCase();
  const shown = (l: LanguageInfo) => {
    const n = l.note, w = where.get(n.path);
    return (!match || match(n)) && (!prefs.here || !!w && (w.area > 0 || w.places > 0))
      && (!find || [n.title, n.data["native-name"], ...n.aliases, vault.get(l.family)?.title].some((x) => typeof x === "string" && x.toLowerCase().includes(find)));
  };
  const units = vault.spaceDef(space).units ?? "", mapName = vault.maps(space)[0]?.title ?? space;
  const families = [...familyColors.keys()].map((f) => ({ f, rows: familyTree(vault, f).filter((x) => shown(x.info)) })).filter((x) => x.rows.length);
  const setup = useMemo(() => (run ? languageSetup(vault) : []), [vault, version, run]);   // eslint-disable-line react-hooks/exhaustive-deps

  const status = (n: NoteRecord) => {
    if (cursor !== null && !vault.time.exists(n, cursor)) return "not at this date";
    const s = vault.time.valueAt(n, "status", cursor), w = where.get(n.path)!;
    const spoken = [w.area > 0 && formatArea(w.area, units), w.places > 0 && `${w.places} town${w.places > 1 ? "s" : ""}`].filter(Boolean).join(" and ");
    return [typeof s === "string" && s !== "living" && s, spoken || (spokenNatively(vault, n, cursor) ? `no place on ${mapName} yet` : "")].filter(Boolean).join(" · ");
  };
  const only = (p: string) => { const on = layer.on && layer.only === p; onLayer(on ? { ...layer, only: null } : { ...layer, on: true, only: p, role: roleFor(p) }); };
  /** The role it is spoken in here: showing a trade language among native ones would show nothing. */
  const roleFor = (p: string) => LAYER_ROLES.find((r) => speechCells(vault, space, cursor, r).some((c) => c.langs.some((l) => l.lang === p)) || speechPoints(vault, space, cursor, r).some((c) => c.langs.some((l) => l.lang === p))) ?? layer.role;

  return (
    <div className="workbench languages" data-testid="languages-panel">
      <header>
        {byPath.size > 0 && <div className="seg" role="group" aria-label="View">{(Object.keys(VIEWS) as View[]).map((x) => <button key={x} className={view === x ? "on" : ""} aria-pressed={view === x} onClick={() => onPrefs({ ...prefs, view: x })} data-testid={`languages-${x}`}>{VIEWS[x]}</button>)}</div>}
        {view === "tree" && <label className="chk"><input type="checkbox" checked={!!prefs.loans} onChange={(e) => onPrefs({ ...prefs, loans: e.target.checked })} /> Borrowing</label>}
        {view === "list" && <><input type="search" placeholder="Find a language" aria-label="Find a language" value={prefs.find ?? ""} onChange={(e) => onPrefs({ ...prefs, find: e.target.value })} />
        <label className="chk"><input type="checkbox" checked={!!prefs.here} onChange={(e) => onPrefs({ ...prefs, here: e.target.checked })} /> Spoken now on {mapName}</label></>}
        <span className="spacer" />
        {onNew && <button data-testid="new-language" onClick={() => onNew({ type: "language", folder: "Languages", props: { status: "living" } })}>New language…</button>}
      </header>
      {setup.length > 0 && <div className="banner warn">This world's types are missing something for languages: {setup.map((m) => ("path" in m ? (m.kind === "create" ? `the ${m.path.split("/").pop()!.replace(".yaml", "")} type` : `fields on ${m.path.split("/").pop()!.replace(".yaml", "")}`) : "")).join(", ")}. <button data-testid="language-setup" onClick={() => void run!("Set up language types", setup)}>Add</button></div>}
      <div className="wk-body">
        {byPath.size === 0 && <div className="empty">No languages yet. Make one, then say where it is spoken with <code>spoken-in</code>, such as <code>[majority] within [[a region]]</code>, or draw its area. A town can list its own in <code>{LANGUAGES}</code>.</div>}
        {byPath.size > 0 && view === "tree" && <FamilyChart {...{ vault, version, cursor, mark: selected, loans: prefs.loans, onOpen }} />}
        {byPath.size > 0 && view === "alike" && <Alike {...{ vault, version, cursor, onOpen, run }} prefs={prefs.alike ?? {}} onPrefs={(x) => onPrefs({ ...prefs, alike: x })} onWord={onEdit} />}
        {byPath.size > 0 && view === "borrowed" && <Borrowed {...{ vault, version, cursor, onOpen }} onWord={onEdit} />}
        {byPath.size > 0 && view === "people" && <People {...{ vault, version, cursor, onOpen }} prefs={prefs.people ?? {}} onPrefs={(x) => onPrefs({ ...prefs, people: x })} onWord={onEdit} />}
        {view === "list" && byPath.size > 0 && families.length === 0 && <div className="empty">No language fits.</div>}
        {view === "list" && families.map(({ f, rows }) => {
          const group = vault.get(f), alone = rows.length === 1 && rows[0].info.note.path === f;
          return (
            <section key={f} className="lg-family" data-testid="language-family">
              {!alone && <h3><span className="dot" style={{ background: familyColors.get(f) }} /><button className="linkish" onClick={() => onOpen(f)}>{group?.title ?? f}</button> <span className="count">{rows.length}</span></h3>}
              {rows.map(({ info: l, depth }) => (
                <div key={l.note.path} className={"wk-row lg-row" + (selected === l.note.path ? " on" : "")} style={{ paddingLeft: 6 + (alone ? 0 : 14 * (depth + 1)) }} data-testid="language-row">
                  <button className="wk-main" onClick={() => onOpen(l.note.path)}>
                    <span className="wk-title"><span className="lg-swatch" style={{ background: l.color }} />{l.note.title}</span>
                    {typeof l.note.data["native-name"] === "string" && <i>{l.note.data["native-name"]}</i>}
                    <span className="muted">{status(l.note)}</span>
                  </button>
                  {onEdit && <button className="chip" title="Its sounds, spelling and names" onClick={() => onEdit(l.note.path)} data-testid="edit-language">Edit</button>}
                  <button className={"chip" + (layer.on && layer.only === l.note.path ? " active" : "")} aria-pressed={layer.on && layer.only === l.note.path} title="Show only this language on the map" onClick={() => only(l.note.path)}>On map</button>
                </div>
              ))}
            </section>
          );
        })}
      </div>
    </div>
  );
}
