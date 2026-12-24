// World settings (UX review 2 §8.4): one window for types, icons, calendars and the environment, with the
// list on the left and Close in one place. Each section draws its own middle in it.
import type { ReactNode } from "react";

export type WorldSection = "types" | "icons" | "calendars" | "environment";
export const WORLD_SECTIONS: [WorldSection, string, string][] = [
  ["types", "Types", "What kinds of notes there are, and their fields"],
  ["icons", "Icons", "The markers on the map"],
  ["calendars", "Calendars", "Months, weeks, eras, seasons and the sky"],
  ["environment", "Environment", "Biomes, climate, heights and travel"],
];

export function WorldWindow({ at, onGo, onClose, outside, prompt, tools, saving, children, testid }: {
  at: WorldSection;
  /** Go to another section, or close: a section with unsaved changes asks first. */
  onGo: (s: WorldSection) => void;
  onClose: () => void;
  /** A click on the backdrop. */
  outside?: (e: React.MouseEvent) => void;
  prompt?: ReactNode;
  /** The section's own buttons, in the head. */
  tools?: ReactNode;
  /** The section's Save and Revert. Without it, changes are saved as they are made. */
  saving?: ReactNode;
  children: ReactNode;
  testid?: string;
}) {
  return (
    <div className="modal-backdrop" onMouseDown={outside ?? ((e) => { if (e.target === e.currentTarget) onClose(); })}>
      {prompt}
      <div className="modal world-window" role="dialog" aria-label="World settings" data-testid="world-window">
        <div className="modal-head"><h3>World settings</h3><div className="spacer" /><button onClick={onClose} data-testid="world-close">Close</button></div>
        <div className="world-body">
          <nav className="world-list" aria-label="World settings">
            {WORLD_SECTIONS.map(([id, label, about]) => (
              <button key={id} className={id === at ? "on" : ""} aria-current={id === at ? "page" : undefined} onClick={() => { if (id !== at) onGo(id); }} data-testid={`world-go-${id}`}><b>{label}</b><span className="muted small">{about}</span></button>
            ))}
          </nav>
          <section className={"world-main world-" + at} aria-label={WORLD_SECTIONS.find((s) => s[0] === at)![1]} data-testid={testid}>
            {tools && <div className="world-tools">{tools}</div>}
            {children}
            <div className="world-foot">{saving ?? <span className="muted small">Changes here are saved as you make them. Ctrl+Z takes one back.</span>}</div>
          </section>
        </div>
      </div>
    </div>
  );
}
