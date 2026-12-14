import { test } from "node:test";
import assert from "node:assert/strict";
import { compile, newFrame, stateAt, synthetic } from "./playback.ts";

test("keyframes are hit exactly, and scrubbing backwards gives the same frames as playing forwards", () => {
  const c = compile(synthetic(300, 50, 40, 16384));
  const f = newFrame(c);
  for (const u of c.s.units.slice(0, 20)) for (const k of u.track) {
    stateAt(c, k.t, f);
    assert.ok(Math.abs(f.x[u.id] - k.x) < 1e-2 && Math.abs(f.y[u.id] - k.y) < 1e-2);
  }
  const ts = Array.from({ length: 500 }, (_, i) => c.s.start + ((c.s.end - c.s.start) * i) / 499);
  const forward = ts.map((t) => Array.from(stateAt(c, t, f).x));
  const backward = [...ts].reverse().map((t) => Array.from(stateAt(c, t, f).x)).reverse();
  assert.deepEqual(forward, backward);
});

test("before the start / after the end the state holds", () => {
  const c = compile(synthetic(10, 2, 5, 1000));
  const f = newFrame(c);
  stateAt(c, -1e9, f); const a = Array.from(f.x);
  stateAt(c, c.s.start, f); assert.deepEqual(Array.from(f.x), a);
  stateAt(c, 1e9, f); const z = Array.from(f.x);
  stateAt(c, c.s.end, f); assert.deepEqual(Array.from(f.x), z);
});

test("performance: stateAt for 300 units + 100 areas", () => {
  const c = compile(synthetic(300, 100, 60, 16384));
  const f = newFrame(c);
  const N = 5000;
  const t0 = performance.now();
  for (let i = 0; i < N; i++) stateAt(c, c.s.start + ((i * 7919) % 510), f);   // random-ish jumps
  const ms = (performance.now() - t0) / N;
  console.log(`  stateAt: ${(ms * 1000).toFixed(1)} µs per frame (300 units, 100 areas)`);
  assert.ok(ms < 1, `${ms} ms`);
});
