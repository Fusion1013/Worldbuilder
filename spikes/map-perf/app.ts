/**
 * Phase 0 spike: Leaflet CRS.Simple + 16k tile pyramid + 5,000 canvas markers + a PixiJS overlay
 * animating a 300-unit battle. Open the page and press "Run benchmark" (or call window.runBench()).
 */
import * as L from "leaflet";
import { Application, Container, Graphics, Sprite, Texture } from "pixi.js";
import { compile, newFrame, stateAt, synthetic } from "./playback.ts";

declare global { interface Window { runBench: () => Promise<Record<string, unknown>>; benchResults?: Record<string, unknown> } }

const log = (s: string) => { const el = document.getElementById("log")!; el.textContent += s + "\n"; console.log(s); };

async function main() {
  const meta = await (await fetch(".out/tiles/meta.json")).json();
  const maxZ: number = meta.maxZoom;
  const size: number = meta.width;

  // ---------- Leaflet base map ----------
  const map = L.map("map", { crs: L.CRS.Simple, minZoom: 0, maxZoom: maxZ + 2, preferCanvas: true, zoomSnap: 0.25, attributionControl: false });
  const toLL = (x: number, y: number) => map.unproject([x, y], maxZ);
  const bounds = L.latLngBounds(toLL(0, size), toLL(size, 0));
  L.tileLayer(`.out/tiles/{z}/{x}/{y}.${meta.ext}`, { tileSize: meta.tileSize, minZoom: 0, maxZoom: maxZ + 2, maxNativeZoom: maxZ, noWrap: true, bounds }).addTo(map);
  map.fitBounds(bounds);

  // 5,000 note markers on the canvas renderer
  const renderer = L.canvas({ padding: 0.3 });
  let s = 1;
  const rnd = () => ((s = (s * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  const markers = L.layerGroup();
  for (let i = 0; i < 5000; i++) {
    L.circleMarker(toLL(rnd() * size, rnd() * size), { renderer, radius: 4 + (i % 3), color: "#222", weight: 1, fillColor: ["#c0392b", "#2e6fd1", "#27ae60", "#f39c12"][i % 4], fillOpacity: 0.9 })
      .bindTooltip(`Note ${i}`).addTo(markers);
  }
  markers.addTo(map);

  // ---------- PixiJS overlay ----------
  const container = map.getContainer();
  const app = new Application();
  await app.init({ resizeTo: container, backgroundAlpha: 0, antialias: true, autoStart: false, preference: "webgl" });
  Object.assign(app.canvas.style, { position: "absolute", inset: "0", pointerEvents: "none", zIndex: "450" });
  container.appendChild(app.canvas);

  const scenario = compile(synthetic(300, 100, 60, size));
  const frame = newFrame(scenario);
  const world = new Container();
  app.stage.addChild(world);
  const areasG = new Graphics(); world.addChild(areasG);
  const trailsG = new Graphics(); world.addChild(trailsG);
  const sideColor = [0x2e6fd1, 0xc0392b, 0x7f8c8d];
  const sprites = scenario.s.units.map((u) => {
    const sp = new Sprite(Texture.WHITE);
    sp.anchor.set(0.5); sp.width = 180; sp.height = 30; sp.tint = sideColor[u.side];
    world.addChild(sp);
    return sp;
  });
  const trailFrame = newFrame(scenario);
  let t = scenario.s.start;
  let showOverlay = true;

  /** Map world (space) units -> screen. Pixi container gets one transform; units stay in world coords. */
  function syncTransform() {
    const o = map.latLngToContainerPoint(toLL(0, 0));
    const scale = Math.pow(2, map.getZoom() - maxZ);
    world.position.set(o.x, o.y);
    world.scale.set(scale);
  }

  function draw() {
    syncTransform();
    stateAt(scenario, t, frame);
    for (let i = 0; i < sprites.length; i++) {
      const sp = sprites[i];
      sp.position.set(frame.x[i], frame.y[i]);
      sp.rotation = (frame.facing[i] * Math.PI) / 180;
      sp.alpha = frame.status[i] === 2 ? 0.4 : 1;
    }
    // trails: 8 past samples per unit
    trailsG.clear();
    for (let k = 1; k <= 8; k++) {
      stateAt(scenario, t - k * 4, trailFrame);
      for (let i = 0; i < sprites.length; i += 1) trailsG.circle(trailFrame.x[i], trailFrame.y[i], 6);
    }
    trailsG.fill({ color: 0x000000, alpha: 0.25 });
    areasG.clear();
    for (let j = 0; j < frame.areas.length; j++) {
      if (!frame.areaAlpha[j]) continue;
      areasG.poly(Array.from(frame.areas[j])).fill({ color: sideColor[scenario.s.areas[j].side], alpha: 0.25 });
    }
    world.visible = showOverlay;
    app.render();
  }
  map.on("move zoom", draw);

  // ---------- benchmark ----------
  type Stat = { frames: number; fps: number; p95FrameMs: number; maxFrameMs: number; avgWorkMs: number; p95WorkMs: number };
  async function measure(name: string, ms: number, step: (elapsed: number) => void): Promise<Stat> {
    const intervals: number[] = []; const work: number[] = [];
    await new Promise<void>((resolve) => {
      const t0 = performance.now(); let last = t0;
      const tick = (now: number) => {
        intervals.push(now - last); last = now;
        const w0 = performance.now(); step(now - t0); work.push(performance.now() - w0);
        if (now - t0 < ms) requestAnimationFrame(tick); else resolve();
      };
      requestAnimationFrame(tick);
    });
    intervals.shift();
    const sorted = [...intervals].sort((a, b) => a - b); const ws = [...work].sort((a, b) => a - b);
    const st: Stat = {
      frames: intervals.length,
      fps: +(1000 / (intervals.reduce((a, b) => a + b, 0) / intervals.length)).toFixed(1),
      p95FrameMs: +sorted[Math.floor(sorted.length * 0.95)].toFixed(2),
      maxFrameMs: +sorted[sorted.length - 1].toFixed(2),
      avgWorkMs: +(work.reduce((a, b) => a + b, 0) / work.length).toFixed(3),
      p95WorkMs: +ws[Math.floor(ws.length * 0.95)].toFixed(3),
    };
    log(`${name.padEnd(34)} ${JSON.stringify(st)}`);
    return st;
  }

  window.runBench = async () => {
    const res: Record<string, unknown> = { userAgent: navigator.userAgent, screen: `${innerWidth}x${innerHeight}@${devicePixelRatio}`, visibility: document.visibilityState };
    log(`page ${res.screen}, visibility ${res.visibility}`);
    // 0. idle refresh rate
    res.idle = await measure("idle (display refresh)", 1500, () => {});
    // 1. pan with 5,000 markers, overlay hidden
    showOverlay = false; map.setView(toLL(size / 2, size / 2), 2, { animate: false }); draw();
    res.pan5000 = await measure("pan, 5,000 markers (zoom 2)", 3000, (e) => map.panBy([Math.sin(e / 300) * 25, Math.cos(e / 300) * 25], { animate: false }));
    map.setView(toLL(size / 2, size / 2), 4, { animate: false });
    res.pan5000z4 = await measure("pan, 5,000 markers (zoom 4)", 3000, (e) => map.panBy([Math.sin(e / 300) * 25, Math.cos(e / 300) * 25], { animate: false }));
    // 2. continuous zoom in/out
    res.zoom = await measure("fractional zoom in/out", 3000, (e) => map.setZoom(2.5 + 2 * Math.sin(e / 500), { animate: false }));
    // 3. battle playback with markers + overlay
    showOverlay = true; map.setView(toLL(size / 2, size / 2), 2, { animate: false });
    const span = scenario.s.end - scenario.s.start;
    res.playback = await measure("playback, 300 units + 100 areas", 4000, (e) => { t = scenario.s.start + ((e / 4000) * span); draw(); });
    // 4. scrubbing backwards and jumping
    res.scrub = await measure("scrub backwards + random jumps", 3000, (e) => { t = (Math.floor(e / 16) % 10 === 0) ? scenario.s.start + Math.random() * span : t - 2; draw(); });
    // 5. playback while panning (worst case)
    res.playbackPan = await measure("playback + pan together", 3000, (e) => { t = scenario.s.start + ((e / 3000) * span); map.panBy([Math.sin(e / 300) * 25, 0], { animate: false }); });
    window.benchResults = res;
    log("DONE");
    return res;
  };
  document.getElementById("run")!.onclick = () => window.runBench();
  draw();
  log(`ready: ${size}x${size} map, max zoom ${maxZ}, 5,000 markers, ${scenario.s.units.length} units, ${scenario.s.areas.length} areas`);
}

main().catch((e) => log("ERROR " + (e?.stack ?? e)));
