/** One row of an infobox that says something else than the property (PROSE-TO-STRUCTURE.md §5.6). */
import { leaveBoxMutations, boxToProperty, propertyToBox, type BoxDifference } from "@worldbuilder/core";
import type { WorkbenchProps } from "./WorkbenchView.tsx";

export function BoxRow({ d, vault, run, prefs, selected, onOpen, onWrite }: WorkbenchProps & { d: BoxDifference }) {
  const back = !!prefs.notNeeded, title = vault.get(d.note)?.title ?? d.note, both = `${d.label} of ${title}`;
  return (
    <div className={"wk-row wk-fact" + (selected === d.note ? " on" : "")} data-testid="box-row">
      <div className="wk-head">
        <button className="wk-main" onClick={() => onOpen(d.note)}><span className="wk-title">{title}</span> <span className="muted">{d.key}</span></button>
        <div className="wk-actions">
          {!back && d.value !== undefined && <button onClick={() => void run(`Set ${d.key} of ${title} from its infobox`, boxToProperty(vault, d))} title={`Sets the property to ${d.box}`} data-testid="box-use-box">Use the infobox's</button>}
          {!back && d.property && !d.secret && <button onClick={() => void run(`Set ${both} in the infobox`, propertyToBox(vault, d))} title={`Writes ${d.property} in the infobox`} data-testid="box-use-property">Use the property's</button>}
          <button disabled={vault.prose.errors.length > 0} onClick={() => void run(back ? `List ${both} again` : `Leave ${both} as it is`, leaveBoxMutations(vault, d, !back))} title={back ? undefined : "Both are meant to be there. It isn't listed until one of them changes."} data-testid="box-leave">{back ? "Restore" : "Leave both"}</button>
        </div>
      </div>
      <div className="wk-about">
        <button className="linkish" onClick={() => onWrite(d.note, d.line)} title={`Open it at line ${d.line}`}>Infobox: {d.box}</button> · Property: {d.property || "empty"}
        {d.value === undefined && <span className="muted"> · There is no note called {d.box}</span>}
        {d.secret && <span className="wk-gm"> Players can't see this property.</span>}
      </div>
    </div>
  );
}
