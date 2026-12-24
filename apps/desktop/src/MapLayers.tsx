// What the map draws, in one place (UX review 2 §5.3): overlays, each with its options under it, then the types of note.
import { type ReactNode } from "react";
import type { Vault } from "@worldbuilder/core";
import { Ico, InlinePopovers, Popover } from "./FilterBar.tsx";
import { NoteTypes, PortalOptions } from "./LayersPanel.tsx";
import type { LayerState } from "./MapView.tsx";

export function MapLayers({ vault, types, layers, onChange, overlays, on }: {
  vault: Vault; types: [string, number][]; layers: LayerState; onChange: (l: LayerState) => void;
  overlays: ReactNode; /** How many overlays are shown. */ on: number;
}) {
  const hidden = types.filter(([t]) => layers.hidden.has(t)).length;
  const said = [on ? `${on} on` : "", hidden ? `${types.length - hidden}/${types.length}` : ""].filter(Boolean).join(", ");
  return (
    <Popover title="What the map shows: overlays, and which types of note" testid="layers" label={<Ico i="🗂" l="Layers" n={said ? ` (${said})` : ""} />} active={hidden > 0 || on > 0} wide>
      <InlinePopovers.Provider value={true}>
        <h4 className="layers-head">Overlays</h4>
        <div className="overlay-list" data-testid="overlays">{overlays}<PortalOptions vault={vault} types={types} layers={layers} onChange={onChange} /></div>
        <NoteTypes vault={vault} types={types} layers={layers} onChange={onChange} />
      </InlinePopovers.Provider>
    </Popover>
  );
}
