/**
 * The sample world's colour-coded political map (a stand-in for an old scanned map), for tracing
 * with the magic wand (MAP-EDITOR.md §8.5): one flat colour per region, borders in ink, land and sea.
 *   node scripts/make-political-map.ts [examples/Erathis] [width]
 * Writes Assets/erathis-political.png in the vault. It covers the world map, [[0, 0], [4000, 3000]].
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { Vault } from "../packages/core/src/vault.ts";
import { NodeFileService } from "../packages/core/src/node-file-service.ts";
import type { MultiPoly, Pt } from "../packages/core/src/geometry.ts";
import { blank, fill, stroke, toPx, type RGB } from "../packages/core/test/raster.ts";

const root = process.argv[2] ?? "examples/Erathis";
const W = Number(process.argv[3] ?? 2000), H = Math.round((W * 3) / 4);
const v = new Vault(new NodeFileService(root));
await v.load();
const t = v.present();
const box: [Pt, Pt] = [[0, 0], [4000, 3000]];
const px = toPx(box, W, H);
const img = blank(W, H, [170, 205, 230]);
const shapes = v.shapesIn("world", t);
const palette: RGB[] = [[235, 150, 170], [140, 170, 230], [170, 210, 140], [230, 200, 120], [190, 150, 220], [150, 210, 210]];
for (const { n, s } of shapes) if ((v.schemas.isA(n.type, "landmass") || v.schemas.isA(n.type, "island")) && s.shape.kind === "area") fill(img, s.shape.polys, px, [225, 215, 190]);
const regions = shapes.filter(({ n, s }) => v.schemas.isA(n.type, "region") && s.shape.kind === "area").sort((a, b) => a.n.title.localeCompare(b.n.title));
regions.forEach(({ n, s }, k) => { fill(img, (s.shape as { polys: MultiPoly }).polys, px, palette[k % palette.length]); console.log(n.title, palette[k % palette.length]); });
regions.forEach(({ s }) => stroke(img, (s.shape as { polys: MultiPoly }).polys, px, [40, 40, 40]));

// PNG: 8-bit RGB, filter 0 on every row
const raw = Buffer.alloc((W * 3 + 1) * H);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const i = (y * W + x) * 4, o = y * (W * 3 + 1) + 1 + x * 3;
  raw[o] = img.data[i]; raw[o + 1] = img.data[i + 1]; raw[o + 2] = img.data[i + 2];
}
const chunk = (type: string, data: Buffer) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td) >>> 0);
  return Buffer.concat([len, td, crc]);
};
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
const out = join(root, "Assets", "erathis-political.png");
writeFileSync(out, png);
console.log(`${out}: ${W} × ${H}, ${Math.round(png.length / 1024)} KB`);
