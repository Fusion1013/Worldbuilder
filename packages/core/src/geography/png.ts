/**
 * Reading a height map (GEOGRAPHY.md §3.3): a PNG of 1 to 16 bits a sample as brightness from 0 to 1.
 * A browser's own decoder keeps 8 bits, which turns a smooth slope into steps, so this one is ours.
 */
export interface GrayImage { width: number; height: number; /** Brightness 0–65534; 65535 where the picture is transparent. */ data: Uint16Array; bits: number }

/** "Nothing here" in a field's cells. */
export const NODATA = 65535;
const MAX_PIXELS = 40_000_000;

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Decode a PNG to brightness. Throws an Error that says what is wrong with it. */
export async function decodePng(bytes: Uint8Array): Promise<GrayImage> {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  if (bytes.length < 33 || sig.some((b, i) => bytes[i] !== b)) throw new Error("isn't a PNG");
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let width = 0, height = 0, bits = 0, color = 0, interlace = 0, plte: Uint8Array | null = null, trns: Uint8Array | null = null;
  const idat: Uint8Array[] = [];
  for (let at = 8; at + 12 <= bytes.length;) {
    const len = dv.getUint32(at), type = String.fromCharCode(...bytes.subarray(at + 4, at + 8)), body = bytes.subarray(at + 8, at + 8 + len);
    if (body.length < len) throw new Error("is cut off");
    if (type === "IHDR") { width = dv.getUint32(at + 8); height = dv.getUint32(at + 12); bits = body[8]; color = body[9]; interlace = body[12]; }
    else if (type === "PLTE") plte = body;
    else if (type === "tRNS") trns = body;
    else if (type === "IDAT") idat.push(body);
    else if (type === "IEND") break;
    at += 12 + len;
  }
  if (!width || !height || !idat.length) throw new Error("has no picture in it");
  if (width * height > MAX_PIXELS) throw new Error(`is too large (${width} × ${height}); 40 million pixels is the most`);
  if (interlace) throw new Error("is interlaced; save it without interlacing");
  const channels = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as Record<number, number>)[color];
  if (!channels) throw new Error("has a colour type that isn't known");
  const packed = new Uint8Array(idat.reduce((n, d) => n + d.length, 0));
  let k = 0;
  for (const d of idat) { packed.set(d, k); k += d.length; }
  let raw: Uint8Array;
  try { raw = await inflate(packed); } catch { throw new Error("is damaged"); }
  const bpp = Math.max(1, (bits * channels) >> 3), stride = Math.ceil((width * channels * bits) / 8);
  if (raw.length < (stride + 1) * height) throw new Error("is cut off");
  // undo the row filters in place
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)], row = y * (stride + 1) + 1, up = row - stride - 1;
    if (!f) continue;
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? raw[row + i - bpp] : 0, b = y ? raw[up + i] : 0, c = i >= bpp && y ? raw[up + i - bpp] : 0;
      let p = 0;
      if (f === 1) p = a;
      else if (f === 2) p = b;
      else if (f === 3) p = (a + b) >> 1;
      else if (f === 4) { const e = a + b - c, pa = Math.abs(e - a), pb = Math.abs(e - b), pc = Math.abs(e - c); p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      raw[row + i] = (raw[row + i] + p) & 255;
    }
  }
  const out = new Uint16Array(width * height), max = 2 ** bits - 1;
  const clear = trns && color === 0 ? (trns[0] << 8) | trns[1] : -1;
  for (let y = 0; y < height; y++) {
    const row = y * (stride + 1) + 1;
    const at = (i: number) => {   // sample i of the row
      if (bits === 16) return (raw[row + i * 2] << 8) | raw[row + i * 2 + 1];
      if (bits === 8) return raw[row + i];
      const b = i * bits;
      return (raw[row + (b >> 3)] >> (8 - bits - (b & 7))) & max;
    };
    for (let x = 0; x < width; x++) {
      let v: number, alpha = 1;
      if (color === 0) { const s = at(x); v = s / max; if (s === clear) alpha = 0; }
      else if (color === 4) { v = at(x * 2) / max; alpha = at(x * 2 + 1); }
      else if (color === 3) { const s = at(x); v = plte ? (0.2126 * plte[s * 3] + 0.7152 * plte[s * 3 + 1] + 0.0722 * plte[s * 3 + 2]) / 255 : 0; if (trns && s < trns.length) alpha = trns[s]; }
      else { const i = x * channels; v = (0.2126 * at(i) + 0.7152 * at(i + 1) + 0.0722 * at(i + 2)) / max; if (channels === 4) alpha = at(i + 3); }
      out[y * width + x] = alpha ? Math.round(Math.min(1, v) * (NODATA - 1)) : NODATA;
    }
  }
  return { width, height, data: out, bits: color === 3 ? 8 : bits };
}
