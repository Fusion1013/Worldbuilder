/**
 * Phase 0 spike: scenario playback as a pure function of time.
 * stateAt(scenario, t) gives the same frame whether you play forwards, scrub backwards or jump.
 */

export interface Keyframe { t: number; x: number; y: number; facing?: number; strength?: number; status?: number }
export interface Unit { id: number; side: number; track: Keyframe[] }
export interface AreaKey { t: number; points: number[] }          // flat [x0,y0,x1,y1,...]; same vertex count per area
export interface Area { id: number; side: number; keys: AreaKey[] }
export interface Scenario { start: number; end: number; units: Unit[]; areas: Area[] }

/** Preprocessed scenario: keyframe times in typed arrays for fast binary search. */
export interface Compiled {
  s: Scenario;
  times: Float64Array[];
}

export function compile(s: Scenario): Compiled {
  for (const u of s.units) u.track.sort((a, b) => a.t - b.t);
  for (const a of s.areas) a.keys.sort((x, y) => x.t - y.t);
  return { s, times: s.units.map((u) => Float64Array.from(u.track, (k) => k.t)) };
}

export interface Frame {
  x: Float32Array; y: Float32Array; facing: Float32Array; strength: Float32Array; status: Uint8Array;
  areas: Float32Array[]; areaAlpha: Float32Array;
}

export function newFrame(c: Compiled): Frame {
  const n = c.s.units.length;
  return {
    x: new Float32Array(n), y: new Float32Array(n), facing: new Float32Array(n), strength: new Float32Array(n), status: new Uint8Array(n),
    areas: c.s.areas.map((a) => new Float32Array(a.keys[0].points.length)), areaAlpha: new Float32Array(c.s.areas.length),
  };
}

function lastAtOrBefore(arr: Float64Array, t: number): number {
  let lo = 0, hi = arr.length - 1, r = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (arr[m] <= t) { r = m; lo = m + 1; } else hi = m - 1; }
  return r;
}

const ease = (f: number) => f * f * (3 - 2 * f);

/** Fill `out` with the state at time t. Allocation-free so it can run every frame. */
export function stateAt(c: Compiled, t: number, out: Frame): Frame {
  const units = c.s.units;
  for (let i = 0; i < units.length; i++) {
    const tr = units[i].track;
    const k = lastAtOrBefore(c.times[i], t);
    if (k < 0) { const f = tr[0]; out.x[i] = f.x; out.y[i] = f.y; out.facing[i] = f.facing ?? 0; out.strength[i] = f.strength ?? 0; out.status[i] = f.status ?? 0; continue; }
    const a = tr[k], b = tr[k + 1];
    if (!b) { out.x[i] = a.x; out.y[i] = a.y; out.facing[i] = a.facing ?? 0; out.strength[i] = a.strength ?? 0; out.status[i] = a.status ?? 0; continue; }
    const f = ease((t - a.t) / (b.t - a.t));
    out.x[i] = a.x + (b.x - a.x) * f;
    out.y[i] = a.y + (b.y - a.y) * f;
    let df = (b.facing ?? 0) - (a.facing ?? 0);              // shortest turn
    if (df > 180) df -= 360; else if (df < -180) df += 360;
    out.facing[i] = (a.facing ?? 0) + df * f;
    out.strength[i] = (a.strength ?? 0) + ((b.strength ?? 0) - (a.strength ?? 0)) * ((t - a.t) / (b.t - a.t));
    out.status[i] = a.status ?? 0;                            // status changes at the keyframe
  }
  const areas = c.s.areas;
  for (let j = 0; j < areas.length; j++) {
    const keys = areas[j].keys;
    let k = -1;
    for (let q = 0; q < keys.length; q++) if (keys[q].t <= t) k = q;
    const a = keys[Math.max(k, 0)], b = keys[k + 1];
    const f = b && k >= 0 ? (t - a.t) / (b.t - a.t) : 0;
    const dst = out.areas[j];
    for (let v = 0; v < dst.length; v++) dst[v] = b && k >= 0 ? a.points[v] + (b.points[v] - a.points[v]) * f : a.points[v];
    out.areaAlpha[j] = k < 0 ? 0 : 1;
  }
  return out;
}

/** Deterministic synthetic battle for benchmarking. */
export function synthetic(nUnits: number, nAreas: number, keysPerUnit: number, size: number, seed = 7): Scenario {
  let s = seed;
  const rnd = () => ((s = (s * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  const start = 330, end = 840; // 05:30 to 14:00, in minutes
  const units: Unit[] = [];
  for (let i = 0; i < nUnits; i++) {
    const side = i % 2;
    let x = size * (0.3 + 0.4 * rnd()), y = size * (side ? 0.3 : 0.7) + size * 0.05 * (rnd() - 0.5);
    const track: Keyframe[] = [];
    for (let k = 0; k < keysPerUnit; k++) {
      const t = start + ((end - start) * k) / (keysPerUnit - 1);
      x += size * 0.01 * (rnd() - 0.5); y += size * 0.006 * (side ? 1 : -1) * rnd();
      track.push({ t, x, y, facing: side ? 180 : 0, strength: 1000 * (1 - k / keysPerUnit / 2), status: k > keysPerUnit * 0.8 && rnd() < 0.3 ? 2 : 1 });
    }
    units.push({ id: i, side, track });
  }
  const areas: Area[] = [];
  for (let j = 0; j < nAreas; j++) {
    const cx = size * rnd(), cy = size * rnd(), r = size * 0.02;
    const keys: AreaKey[] = [0, 1, 2].map((q) => {
      const pts: number[] = [];
      for (let v = 0; v < 12; v++) { const ang = (v / 12) * Math.PI * 2; const rr = r * (1 + q * 0.5) * (0.8 + 0.4 * rnd()); pts.push(cx + Math.cos(ang) * rr + q * r, cy + Math.sin(ang) * rr); }
      return { t: start + q * 120, points: pts };
    });
    areas.push({ id: j, side: j % 3, keys });
  }
  return { start, end, units, areas };
}
