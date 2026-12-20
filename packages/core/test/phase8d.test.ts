import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { Vault } from "../src/vault.ts";
import { MemoryFileService } from "../src/memory-file-service.ts";
import { NodeFileService } from "../src/node-file-service.ts";
import { parseConfig } from "../src/world.ts";
import { STARTER_SCHEMAS } from "../src/schema.ts";
import { multiArea } from "../src/edit/paint.ts";
import {
  affineScale, applyAffine, changedHands, composeAffine, extentOf, fitTwoPoints, hatch, invertAffine, mismatches, spaceRelation, spaceTransform,
  writeSpaceExtent, type Affine,
} from "../src/edit/spacelink.ts";
import type { Pt } from "../src/geometry.ts";

const near = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) <= eps * Math.max(1, Math.abs(a), Math.abs(b));
const nearPt = (a: Pt, b: Pt, eps = 1e-6) => near(a[0], b[0], eps) && near(a[1], b[1], eps);

const SAMPLE = fileURLToPath(new URL("../../../examples/Erathis", import.meta.url));
let sample: Vault | null = null;
async function erathis() { if (!sample) { sample = new Vault(new NodeFileService(SAMPLE)); await sample.load(); } return sample; }

test("spaceTransform on the sample world: round trips, chains, relations", async () => {
  const v = await erathis();
  const w2v = spaceTransform(v, "world", "varn")!, v2w = spaceTransform(v, "varn", "world")!;
  assert.ok(w2v && v2w);
  // Varn City is 1 km × 1 km at (1179.5, 1419.5) on the world map, 1000 m across
  assert.ok(nearPt(applyAffine(v2w, [0, 0]), [1179.5, 1419.5]));
  assert.ok(nearPt(applyAffine(v2w, [1000, 1000]), [1180.5, 1420.5]));
  assert.ok(near(affineScale(v2w), 1 / 1000));
  for (const p of [[1180, 1420], [0, 0], [3999, 12.5]] as Pt[]) assert.ok(nearPt(applyAffine(v2w, applyAffine(w2v, p)), p, 1e-9));
  // chained: the mill (ft) → the battlefield (m) → the world (km)
  const m2w = spaceTransform(v, "mill-map", "world")!;
  const m2g = spaceTransform(v, "mill-map", "greyford-field")!, g2w = spaceTransform(v, "greyford-field", "world")!;
  assert.ok(nearPt(applyAffine(m2w, [60, 40]), applyAffine(g2w, applyAffine(m2g, [60, 40]))));
  // siblings through their common parent: varn → greyford-field
  const v2g = spaceTransform(v, "varn", "greyford-field")!;
  assert.ok(nearPt(applyAffine(v2g, [500, 500]), applyAffine(invertAffine(g2w), applyAffine(v2w, [500, 500]))));
  // the Drowned Lantern has only an anchor: no transform, an anchor relation
  assert.equal(spaceTransform(v, "drowned-lantern", "varn"), null);
  assert.equal(spaceRelation(v, "drowned-lantern", "varn"), "anchor");
  assert.equal(spaceRelation(v, "varn", "world"), "transform");
  assert.equal(spaceRelation(v, "world", "world"), "same");
});

test("Set extent by two points: scale and shift per axis, and flat pairs", () => {
  const truth: Affine = { sx: 0.002, sy: 0.003, tx: 100, ty: 50 };
  const c: [Pt, Pt] = [[10, 20], [400, 900]];
  const fit = fitTwoPoints(c, [applyAffine(truth, c[0]), applyAffine(truth, c[1])]) as Affine;
  assert.ok(near(fit.sx, truth.sx) && near(fit.sy, truth.sy) && near(fit.tx, truth.tx) && near(fit.ty, truth.ty));
  // two points on a horizontal line: y takes x's scale
  const flat = fitTwoPoints([[0, 0], [100, 0]], [[5, 5], [6, 5]]) as Affine;
  assert.ok(near(flat.sx, 0.01) && near(flat.sy, 0.01));
  assert.ok("error" in (fitTwoPoints([[0, 0], [0, 0]], [[1, 1], [2, 2]]) as object));
  assert.deepEqual(extentOf(fit, [[0, 0], [1000, 1000]]), [[100, 50], [102, 53]]);
  // composing and inverting
  const back = composeAffine(fit, invertAffine(fit));
  assert.ok(near(back.sx, 1) && near(back.tx, 0, 1e-9));
});

test("writeSpaceExtent keeps comments and order", () => {
  const text = `# settings\ndefault-space: world\nsecret-folders: [GM]\nspaces:\n  world:\n    units: km\n  varn:\n    units: m # metres\n    parent: world\n    # Varn City covers 1 km\n    extent: [[1179.5, 1419.5], [1180.5, 1420.5]]\n    bounds: [[0, 0], [1000, 1000]]\nbookmarks:\n  A: "0562"\n`;
  const out = writeSpaceExtent(text, "varn", [[1170, 1410], [1171, 1411]]);
  assert.match(out, /^# settings/);
  assert.match(out, /units: m # metres/);
  assert.match(out, /# Varn City covers 1 km/);
  assert.match(out, /extent: \[\[1170, 1410\], \[1171, 1411\]\]/);
  // nothing else changes
  assert.equal(out.replace(/extent: .*$/m, ""), text.replace(/extent: .*$/m, ""));
  assert.deepEqual(parseConfig(out).spaces.varn.extent, [[1170, 1410], [1171, 1411]]);
  assert.ok(out.indexOf("bookmarks") > out.indexOf("varn"));
  // a space with no extent yet gets one, and bounds when given
  const out2 = writeSpaceExtent(text, "lantern", [[1, 2], [3, 4]], [[0, 0], [10, 10]]);
  assert.deepEqual(parseConfig(out2).spaces.lantern.extent, [[1, 2], [3, 4]]);
  assert.deepEqual(parseConfig(out2).spaces.lantern.bounds, [[0, 0], [10, 10]]);
});

function linked(extra: Record<string, string> = {}) {
  return new MemoryFileService({
    "_worldbuilder/config.yaml": "spaces:\n  world: { units: km }\n  town:\n    units: m\n    parent: world\n    anchor: \"[[Town]]\"\n    extent: [[100, 100], [110, 110]]\n    bounds: [[0, 0], [1000, 1000]]\n",
    "_worldbuilder/types/place.yaml": STARTER_SCHEMAS.place,
    "_worldbuilder/types/river.yaml": "name: River\n",
    "Places/Town.md": "---\ntype: place\ncoords: [130, 105]\n---\n",
    "Places/Big River.md": "---\ntype: river\nshape: \"[[big.geojson]]\"\n---\n",
    "Places/big.geojson": JSON.stringify({ type: "Feature", properties: { space: "world" }, geometry: { type: "LineString", coordinates: [[105, 90], [105, 120]] } }),
    "Places/Town Brook.md": "---\ntype: river\nspace: town\nshape: \"[[brook.geojson]]\"\n---\n",
    "Places/brook.geojson": JSON.stringify({ type: "Feature", properties: { space: "town" }, geometry: { type: "LineString", coordinates: [[200, 500], [200, 0]] } }),
    ...extra,
  });
}

test("mismatch report: an anchor outside the extent, a line leaving where no parent line crosses", async () => {
  const v = new Vault(linked());
  await v.load();
  const ms = mismatches(v, "world", "town", null, 0.5);
  const anchor = ms.find((m) => m.kind === "anchor-outside")!;
  assert.ok(anchor, JSON.stringify(ms));
  assert.ok(near(anchor.distance, 20));
  assert.deepEqual(anchor.fix!.coords, [105, 105]);
  // the brook leaves the town map at x = 200 m (world 102), 3 km from where the Big River crosses (105)
  const line = ms.find((m) => m.kind === "line-edge")!;
  assert.ok(line && near(line.distance, 3), JSON.stringify(line));
  assert.equal(line.fix!.end!.which, "end");
  assert.ok(nearPt(line.fix!.end!.to, [500, 0]));
  // moved onto the river, nothing is reported
  const v2 = new Vault(linked({
    "Places/Town.md": "---\ntype: place\ncoords: [105, 105]\n---\n",
    "Places/brook.geojson": JSON.stringify({ type: "Feature", properties: { space: "town" }, geometry: { type: "LineString", coordinates: [[500, 500], [500, 0]] } }),
  }));
  await v2.load();
  assert.deepEqual(mismatches(v2, "world", "town", null, 0.5), []);
});

test("Compare dates: the 1039 cession changed hands on the sample world", async () => {
  const v = await erathis();
  const r = (s: string) => v.calendars.parse(s);
  const before = r("1030"), after = r("1040");
  assert.ok(!("error" in before) && !("error" in after));
  const ch = changedHands(v, "world", (before as any).from, (after as any).from, 1);
  const cession = ch.find((c) => c.fromTitle === "Aldor" && c.toTitle === "The Marches");
  assert.ok(cession, JSON.stringify(ch.map((c) => `${c.fromTitle}→${c.toTitle} ${c.area}`)));
  // the Port Salen enclave: an octagon of about 89,600 km²
  assert.ok(Math.abs(cession!.area - 89600) < 1000, String(cession!.area));
  // only the cession: overlaps that were there at both dates are not changes
  assert.deepEqual(ch.map((c) => `${c.fromTitle}→${c.toTitle}`), ["Aldor→The Marches"]);
  // nothing changes between two days in the same version
  assert.deepEqual(changedHands(v, "world", (after as any).from, (after as any).from + 1, 1), []);
  // hatching stays inside and covers a fair share of the area
  const h = hatch(cession!.polys, 20);
  assert.ok(multiArea(h) > 0 && multiArea(h) < cession!.area);
});
