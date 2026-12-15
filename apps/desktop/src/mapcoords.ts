import L from "leaflet";

// Space coordinates: x right, y down (like images). Leaflet CRS.Simple: lng right, lat up.
export const toLL = (x: number, y: number) => L.latLng(-y, x);
export const fromLL = (ll: L.LatLng): [number, number] => [ll.lng, -ll.lat];

/** What tools attached from outside need: the map, and the canvas renderer markers use. */
export interface MapHandle { map: L.Map; renderer: L.Renderer; container: HTMLElement }
