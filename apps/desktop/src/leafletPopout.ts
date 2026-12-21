// Leaflet in a pop-out window (DOCKING.md §8.2, PHASE11A.md "The Leaflet patch"): Draggable binds its
// move and up listeners to the global `document`, so a map in a pop-out never sees them and can't be
// dragged. This moves them to the map element's own document, checked at each drag, so a map keeps
// working after it moves between windows. Leaflet binds `_onDown` when dragging is enabled, so this
// module must load before the first map is made: MapView imports it.
import L from "leaflet";

const D = L.Draggable.prototype as any;
if (!D._wbPopoutPatch) {
  D._wbPopoutPatch = true;
  const down = D._onDown, finish = D.finishDrag;
  D._onDown = function (this: any, e: MouseEvent | TouchEvent) {
    down.call(this, e);
    const doc: Document = this._element.ownerDocument;
    if (doc !== document && (L.Draggable as any)._dragging === this) {
      const mouse = e.type === "mousedown";
      L.DomEvent.off(document as any, "mousemove touchmove", this._onMove, this);
      L.DomEvent.off(document as any, "mouseup touchend touchcancel", this._onUp, this);
      L.DomEvent.on(doc as any, mouse ? "mousemove" : "touchmove", this._onMove, this);
      L.DomEvent.on(doc as any, mouse ? "mouseup" : "touchend touchcancel", this._onUp, this);
      this._wbDoc = doc;
    }
  };
  D.finishDrag = function (this: any, noInertia?: boolean) {
    if (this._wbDoc) {
      L.DomEvent.off(this._wbDoc, "mousemove touchmove", this._onMove, this);
      L.DomEvent.off(this._wbDoc, "mouseup touchend touchcancel", this._onUp, this);
      this._wbDoc = null;
    }
    return finish.call(this, noInertia);
  };
}
