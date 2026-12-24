/**
 * Open notes in the Text view (TEXT-EDITOR.md §8.9): a tab strip whose active tab follows the
 * selected note. Opening a note replaces the active tab unless it's pinned; Ctrl+click on a link
 * opens a pinned tab. Each tab has its own back and forward history. Tabs are saved per vault.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { Vault } from "@worldbuilder/core";

const store = {
  get<T>(k: string, d: T): T { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k: string, v: unknown) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* full or disabled */ } },
};

export interface Tab { path: string; pinned: boolean; back: string[]; fwd: string[] }
interface TabsState { tabs: Tab[]; active: number }

const HISTORY = 50;

export function useTabs(vault: Vault, root: string, selected: string | null, select: (path: string | null) => void, on: boolean) {
  const key = `wb.tabs:${root}`;
  const [st, setSt] = useState<TabsState>(() => {
    const saved = store.get<{ tabs: { path: string; pinned: boolean }[]; active: number }>(key, { tabs: [], active: 0 });
    const tabs = saved.tabs.filter((t) => vault.get(t.path)).map((t) => ({ ...t, back: [], fwd: [] }));
    return { tabs, active: Math.max(0, Math.min(saved.active, tabs.length - 1)) };
  });
  const ref = useRef(st);
  ref.current = st;
  const save = (s: TabsState) => { ref.current = s; setSt(s); store.set(key, { tabs: s.tabs.map(({ path, pinned }) => ({ path, pinned })), active: s.active }); };

  // the selected note moves into the tabs: the active tab, unless it's pinned
  useEffect(() => {
    if (!on || !selected || !vault.get(selected)) return;
    const s = ref.current;
    if (s.tabs[s.active]?.path === selected) return;
    const i = s.tabs.findIndex((t) => t.path === selected);
    if (i >= 0) { save({ ...s, active: i }); return; }
    const cur = s.tabs[s.active];
    if (!cur || cur.pinned) {
      const at = cur ? s.active + 1 : s.tabs.length;
      const tabs = [...s.tabs.slice(0, at), { path: selected, pinned: false, back: [], fwd: [] }, ...s.tabs.slice(at)];
      save({ tabs, active: at });
      return;
    }
    const tabs = s.tabs.map((t, j) => (j === s.active ? { ...t, path: selected, back: [...t.back, t.path].slice(-HISTORY), fwd: [] } : t));
    save({ ...s, tabs });
  }, [selected, on]);   // eslint-disable-line react-hooks/exhaustive-deps

  // notes that went away (deleted, renamed) drop out
  useEffect(() => {
    const s = ref.current;
    const keep = s.tabs.filter((t) => vault.get(t.path));
    if (keep.length === s.tabs.length) return;
    const activePath = s.tabs[s.active]?.path;
    const ai = keep.findIndex((t) => t.path === activePath);
    save({ tabs: keep.map((t) => ({ ...t, back: t.back.filter((b) => vault.get(b)), fwd: t.fwd.filter((b) => vault.get(b)) })), active: ai >= 0 ? ai : Math.max(0, Math.min(s.active, keep.length - 1)) });
  });

  const activate = useCallback((i: number) => {
    const s = ref.current;
    const t = s.tabs[i];
    if (!t) return;
    save({ ...s, active: i });
    select(t.path);
  }, [select]);   // eslint-disable-line react-hooks/exhaustive-deps

  const openTab = useCallback((path: string) => {
    const s = ref.current;
    const i = s.tabs.findIndex((t) => t.path === path);
    if (i >= 0) { activate(i); return; }
    const at = s.tabs.length ? s.active + 1 : 0;
    save({ tabs: [...s.tabs.slice(0, at), { path, pinned: true, back: [], fwd: [] }, ...s.tabs.slice(at)], active: at });
    select(path);
  }, [activate, select]);   // eslint-disable-line react-hooks/exhaustive-deps

  const close = useCallback((i: number) => {
    const s = ref.current;
    const tabs = s.tabs.filter((_, j) => j !== i);
    const active = i < s.active ? s.active - 1 : i === s.active ? Math.min(i, tabs.length - 1) : s.active;
    save({ tabs, active: Math.max(0, active) });
    if (i === s.active) select(tabs[Math.max(0, active)]?.path ?? null);
  }, [select]);   // eslint-disable-line react-hooks/exhaustive-deps

  const pin = useCallback((i: number) => {
    const s = ref.current;
    save({ ...s, tabs: s.tabs.map((t, j) => (j === i ? { ...t, pinned: !t.pinned } : t)) });
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps

  const go = useCallback((dir: -1 | 1) => {
    const s = ref.current;
    const t = s.tabs[s.active];
    if (!t) return;
    const from = dir < 0 ? t.back : t.fwd;
    const path = from.at(-1);
    if (!path) return;
    const moved: Tab = dir < 0
      ? { ...t, path, back: t.back.slice(0, -1), fwd: [...t.fwd, t.path] }
      : { ...t, path, fwd: t.fwd.slice(0, -1), back: [...t.back, t.path] };
    save({ ...s, tabs: s.tabs.map((x, j) => (j === s.active ? moved : x)) });
    select(path);
  }, [select]);   // eslint-disable-line react-hooks/exhaustive-deps

  const cycle = useCallback((dir: -1 | 1) => {
    const s = ref.current;
    if (s.tabs.length > 1) activate((s.active + dir + s.tabs.length) % s.tabs.length);
  }, [activate]);

  /** A note was renamed or moved: its tabs and history follow. */
  const moved = useCallback((from: string, to: string) => {
    const s = ref.current, f = (x: string) => (x === from ? to : x);
    save({ ...s, tabs: s.tabs.map((t) => ({ ...t, path: f(t.path), back: t.back.map(f), fwd: t.fwd.map(f) })) });
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps

  return { tabs: st.tabs, active: st.active, activate, openTab, close, pin, go, cycle, moved };
}

export function TabStrip({ vault, tabs, active, onPick, onClose, onPin, onBack, onForward }: {
  vault: Vault; tabs: Tab[]; active: number;
  onPick: (i: number) => void; onClose: (i: number) => void; onPin: (i: number) => void; onBack: () => void; onForward: () => void;
}) {
  const t = tabs[active];
  return (
    <nav className="tv-tabs" data-testid="tv-tabs" aria-label="Open notes">
      <button className="icon" onClick={onBack} disabled={!t?.back.length} title={t?.back.length ? `Back to ${vault.get(t.back.at(-1)!)?.title ?? ""} (Alt+←)` : "Back (Alt+←)"} data-testid="tv-back">‹</button>
      <button className="icon" onClick={onForward} disabled={!t?.fwd.length} title={t?.fwd.length ? `Forward to ${vault.get(t.fwd.at(-1)!)?.title ?? ""} (Alt+→)` : "Forward (Alt+→)"} data-testid="tv-forward">›</button>
      <div className="tv-tab-list" role="tablist">
        {tabs.map((x, i) => (
          <div key={x.path} role="tab" aria-selected={i === active} className={"tv-tab" + (i === active ? " on" : "") + (x.pinned ? " pinned" : "")}
            onClick={() => onPick(i)} onDoubleClick={() => onPin(i)} onAuxClick={(e) => { if (e.button === 1) onClose(i); }}
            title={`${x.path}\n${x.pinned ? "Kept open (double-click to let the next note replace it)" : "The next note you open replaces this one: double-click to keep it"}`} data-testid="tv-tab">
            <span className="tv-tab-title">{vault.get(x.path)?.title ?? x.path}</span>
            <button className="tv-tab-x" onClick={(e) => { e.stopPropagation(); onClose(i); }} title="Close (Ctrl+W)" aria-label="Close tab">×</button>
          </div>
        ))}
      </div>
    </nav>
  );
}
