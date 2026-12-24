// Moving through time: one clock for the window, and one each for the map and the Timeline when they
// keep their own date. The time bar, the panels' small date controls, the keys and the command palette
// all go through here.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { seasonStart, type Cursor, type Vault } from "@worldbuilder/core";
import { PLAY_RATES, setFastPlay, worldRange, type StepUnit } from "../timeui.ts";

export type Clock = "main" | "map" | "timeline";
export type SyncGroup = "main" | "none";
export type Cursors = Record<Clock, Cursor>;
/** Which panels follow the window's date: at most one of the two keeps its own. */
export type OwnDate = "none" | "map" | "timeline";

export function useTime(vault: Vault, version: number, cursors: Cursors, setCursors: (f: (c: Cursors) => Cursors) => void) {
  const cals = vault.calendars, year = cals.default.meanYear;
  const range = useMemo(() => worldRange(vault), [vault, version]);   // eslint-disable-line react-hooks/exhaustive-deps
  const moments = useMemo(() => vault.time.moments(vault.notes.values()), [vault, version]);   // eslint-disable-line react-hooks/exhaustive-deps
  const [unit, setUnit] = useState<StepUnit>("year");
  const [rate, setRate] = useState(3);
  const [playing, setPlaying] = useState<Clock | null>(null);
  const at = useRef(cursors);
  at.current = cursors;
  const put = useCallback((clock: Clock, t: Cursor) => { at.current = { ...at.current, [clock]: t }; setCursors((c) => ({ ...c, [clock]: t })); }, [setCursors]);

  // playback: advance by `rate` per second, stop at the end of the range
  useEffect(() => {
    if (!playing) return;
    let last = performance.now(), raf = 0;
    const perSec = PLAY_RATES[rate].days(year);
    const frame = (now: number) => {
      const dt = Math.min(1, (now - last) / 1000);   // slow or throttled frames keep the real speed; a long pause (hidden tab) doesn't jump ahead
      last = now;
      const t = (at.current[playing] ?? range[0]) + perSec * dt;
      if (t >= range[1]) { put(playing, range[1]); setPlaying(null); return; }
      put(playing, t);
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [playing, rate, range, year, put]);
  useEffect(() => {
    if (!playing || PLAY_RATES[rate].days(year) < year) return;
    setFastPlay(true);
    return () => setFastPlay(false);
  }, [playing, rate, year]);

  const present = vault.present();
  /** Go to a date (null: timeless), which stops playback. */
  const go = (clock: Clock, t: Cursor) => { setPlaying(null); put(clock, t); };
  const step = (clock: Clock, dir: 1 | -1) => {
    const t = at.current[clock] ?? present ?? range[0];
    if (unit === "event") {
      const next = dir > 0 ? moments.find((m) => m > t + 0.5) : [...moments].reverse().find((m) => m < t - 0.5);
      if (next !== undefined) put(clock, next);
      return;
    }
    if (unit === "season") {
      const next = seasonStart(cals.default, t, dir);
      if (next !== undefined) put(clock, next);
      return;
    }
    const [n, u] = unit === "decade" ? [10, "year"] as const : unit === "century" ? [100, "year"] as const : [1, unit];
    put(clock, cals.add(Math.floor(t), dir * n, u));
  };
  const toggle = (clock: Clock) => {
    if (playing === clock) { setPlaying(null); return; }
    const t = at.current[clock];
    if (t === null || t >= range[1] - 1) put(clock, range[0]);
    setPlaying(clock);
  };
  return { range, moments, unit, setUnit, rate, setRate, playing, present, go, step, toggle };
}
export type Time = ReturnType<typeof useTime>;

/**
 * The time keys: Space plays and pauses, `,` and `.` step, Home goes to the present. Space is also held
 * to pan the map, so it counts only when it's tapped: let go soon, with nothing pressed meanwhile.
 */
export function timeKeys(get: () => { on: boolean; clock: Clock; time: Time }) {
  let tapped = 0;
  const busy = (e: KeyboardEvent) => {
    const t = e.target as Element | null;
    return e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented && e.code !== "Space" || !!t?.closest?.(".cm-editor, input, textarea, select, [contenteditable=true], .modal, .wb-menu, .popover");
  };
  const down = (e: KeyboardEvent) => {
    if (e.code !== "Space") tapped = 0;
    if (busy(e) || !get().on) return;
    const { clock, time } = get();
    if (e.code === "Space" && !e.shiftKey) {
      if ((e.target as Element | null)?.closest?.("button, a, summary, [role=button]")) return;   // it presses what has the focus
      if (!e.repeat) tapped = performance.now();
      e.preventDefault();
    } else if (e.key === "," || e.key === ".") { e.preventDefault(); time.step(clock, e.key === "." ? 1 : -1); }
    else if (e.key === "Home" && !e.shiftKey && time.present !== null) { e.preventDefault(); time.go(clock, time.present); }
  };
  const up = (e: KeyboardEvent) => {
    if (e.code !== "Space" || !tapped) return;
    const quick = performance.now() - tapped < 350;
    tapped = 0;
    if (quick && get().on) get().time.toggle(get().clock);
  };
  const press = () => { tapped = 0; };
  return { down, up, press };
}
