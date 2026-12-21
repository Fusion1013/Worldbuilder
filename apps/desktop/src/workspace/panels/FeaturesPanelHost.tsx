// Map features: the edit mode's list of features and sketches.
import { memo } from "react";
import { FeaturesPanel } from "../../editor/FeaturesPanel.tsx";
import { MAIN } from "../../MapPanes.tsx";
import { SKETCH_ACTIVE } from "../../editor/sketches.ts";
import { useWs } from "../store.ts";

export const FeaturesPanelHost = memo(function FeaturesPanelHost() {
  const { activeFeature, editCursor, extras, focusInfo, info, layers, locked, newFeature, openNote, run, selected, setActiveFeature, setEditPanel, setEditPin, setFocus, setGhost, setLayers, setLocked, setSelected, setSketchSel, setStatus, setTool, sketchSel, space, tool, vault, version } = useWs();
  return (
    <FeaturesPanel vault={vault} version={version} space={focusInfo.space} cursor={focusInfo.cursor} editCursor={focusInfo.id !== MAIN && extras.find((x) => x.id === focusInfo.id)?.own ? focusInfo.cursor : editCursor} selected={selected}
    onSelect={(p) => (p ? openNote(p) : setSelected(null))} onShow={(p) => setFocus({ path: p, nonce: Date.now() })}
    onOpenNote={(p) => { openNote(p); setEditPanel("note"); }} layers={layers} onLayers={setLayers} locked={locked} onLocked={setLocked}
    tool={tool} onTool={setTool} run={run} onNew={newFeature} onEditDate={(d) => setEditPin(d)} onGhost={setGhost}
    active={activeFeature && (activeFeature === SKETCH_ACTIVE || vault.get(activeFeature)) ? activeFeature : null} onActive={setActiveFeature}
    mapPath={focusInfo.info?.path} sketch={sketchSel} onSketch={setSketchSel}
    onStatus={(text, kind) => setStatus({ text, kind: kind ?? "info" })} />
  );
});
