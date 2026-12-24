/**
 * The GM's side of the player view: "preview as player" in this window, the player window's
 * files and view, and the Players menu that controls both.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Popover } from "../FilterBar.tsx";
import { CONFIG_PATH, lensInfo, parseConfig, playerFiles, playerVault, type Lens, type Vault } from "@worldbuilder/core";
import { gmChannel, openPlayerWindow, type Channel, type GmMessage, type PlayerViewState } from "./channel.ts";

export function lensLabel(vault: Vault, lens: Lens): string {
  const li = lensInfo(vault, lens);
  const s = li.index >= 0 ? li.sessions[li.index] : undefined;
  const who = s ? `as of ${s.title}` : "before any session";
  return lens.session || li.sessions.length ? `${who}${lens.hideFuture ? ", nothing later" : ""}` : `every reveal${lens.hideFuture ? ", nothing later" : ""}`;
}

/** The vault players see through `lens`, rebuilt (debounced) as the GM's vault changes. */
export function usePreviewVault(gm: Vault, version: number, lens: Lens | null): Vault | null {
  const [pv, setPv] = useState<Vault | null>(null);
  const key = lens ? JSON.stringify(lens) : null;
  const lastKey = useRef<string | null>(null);
  useEffect(() => {
    if (!lens) { setPv(null); lastKey.current = null; return; }
    let dead = false;
    // a new lens rebuilds at once; edits wait a little, so typing doesn't rebuild on every key
    const delay = lastKey.current === key ? 250 : 0;
    lastKey.current = key;
    const t = setTimeout(() => { void playerVault(gm, lens).then((v) => { if (!dead) setPv(v); }); }, delay);
    return () => { dead = true; clearTimeout(t); };
  }, [gm, version, key]);   // eslint-disable-line react-hooks/exhaustive-deps
  return lens ? pv : null;
}

/** Keeps a player window (if one is open) supplied with redacted files and the view to show. */
/**
 * The view, with nothing in it players don't have: a map, battle, board or space they don't know about
 * would leak its name, so it falls back to the world map.
 */
export function safeView(gm: Vault, v: PlayerViewState, files: Map<string, string>): PlayerViewState {
  const cfg = parseConfig(files.get(CONFIG_PATH) ?? null);
  const spaces = new Set([cfg.defaultSpace, ...Object.keys(cfg.spaces)]);
  const out: PlayerViewState = { ...v };
  const known = (space: string) => gm.maps(space).some((m) => files.has(m.path));
  // a map kept from them, and no other of that place: an empty space would show, so the world instead
  if (out.mapPath && !files.has(out.mapPath)) { delete out.mapPath; if (!known(out.space)) { out.space = cfg.defaultSpace; delete out.center; delete out.zoom; } }
  if (out.battle && !files.has(out.battle.path)) { delete out.battle; if (out.mode === "battle") out.mode = "map"; }
  if (out.board && !files.has(out.board)) { delete out.board; if (out.mode === "board") out.mode = "map"; }
  if (!spaces.has(out.space)) { out.space = cfg.defaultSpace; delete out.mapPath; delete out.center; delete out.zoom; }
  return out;
}

/** What the player window shows, by name, and whether something of the GM's own was kept from it. */
export function shownTo(gm: Vault, wanted: PlayerViewState, sent: PlayerViewState, files: Map<string, string>): { text: string; withheld: boolean } {
  const map = gm.maps(sent.space).find((m) => files.has(m.path))?.title ?? "an empty map";
  const text = sent.mode === "battle" && sent.battle ? gm.get(sent.battle.path)?.title ?? "a battle"
    : sent.mode === "board" && sent.board ? gm.get(sent.board)?.title ?? "a board"
    : sent.mode === "timeline" ? "the timeline"
    : (sent.mapPath ? gm.get(sent.mapPath)?.title : undefined) ?? map;
  return { text, withheld: wanted.mode !== sent.mode || wanted.space !== sent.space || (sent.mode === "map" && wanted.mapPath !== sent.mapPath) };
}

export function usePlayerLink(gm: Vault, version: number, lens: Lens, view: PlayerViewState | null) {
  const [connected, setConnected] = useState(false);
  const chan = useRef<Channel<GmMessage> | null>(null);
  const sent = useRef<Map<string, string> | null>(null);
  const sentAssets = useRef<Set<string>>(new Set());
  const lensRef = useRef(lens); lensRef.current = lens;
  const viewRef = useRef(view); viewRef.current = view;

  const [showing, setShowing] = useState<{ text: string; withheld: boolean } | null>(null);
  const sendView = () => {
    if (!viewRef.current || !sent.current) return;
    const safe = safeView(gm, viewRef.current, sent.current), now = shownTo(gm, viewRef.current, safe, sent.current);
    chan.current?.send({ type: "view", view: safe });
    setShowing((was) => (was && was.text === now.text && was.withheld === now.withheld ? was : now));
  };

  const sync = (full: boolean) => {
    const c = chan.current;
    if (!c) return;
    const { files, assets } = playerFiles(gm, lensRef.current);
    const prev = full ? null : sent.current;
    const set: [string, string][] = [], remove: string[] = [];
    for (const [p, t] of files) if (prev?.get(p) !== t) set.push([p, t]);
    if (prev) for (const p of prev.keys()) if (!files.has(p)) remove.push(p);
    const newAssets = [...assets].filter((a) => full || !sentAssets.current.has(a));
    if (full || set.length || remove.length || newAssets.length) {
      c.send({ type: "files", full, set, remove, assets: newAssets.map((a) => [a, gm.assetUrl(a)]) });
    }
    sent.current = files;
    sentAssets.current = full ? new Set(assets) : new Set([...sentAssets.current, ...assets]);
  };

  useEffect(() => {
    const c = gmChannel((m) => {
      if (m.type === "hello") {
        setConnected(true);
        sync(true);
        sendView();
      } else if (m.type === "bye") setConnected(false);
    });
    chan.current = c;
    // a player window that was already open (this window reloaded) says hello again
    c.send({ type: "ready" });
    return () => { c.close(); chan.current = null; };
  }, [gm]);   // eslint-disable-line react-hooks/exhaustive-deps

  // files: on every change, and in full when the lens changes
  const lensKey = JSON.stringify(lens);
  const lastLens = useRef(lensKey);
  useEffect(() => {
    if (!connected) return;
    const full = lastLens.current !== lensKey;
    lastLens.current = lensKey;
    const t = setTimeout(() => {
      sync(full);
      if (full) sendView();
    }, full ? 0 : 300);
    return () => clearTimeout(t);
  }, [connected, version, lensKey]);   // eslint-disable-line react-hooks/exhaustive-deps

  // the view: throttled, so a playing battle or a panning map doesn't flood the channel
  const viewKey = view ? JSON.stringify(view) : "";
  const lastSentAt = useRef(0);
  useEffect(() => {
    if (!connected || !view) return;
    const wait = Math.max(0, 80 - (performance.now() - lastSentAt.current));
    const t = setTimeout(() => {
      lastSentAt.current = performance.now();
      sendView();
    }, wait);
    return () => clearTimeout(t);
  }, [connected, viewKey]);   // eslint-disable-line react-hooks/exhaustive-deps

  return { connected, showing, close: () => { chan.current?.send({ type: "close" }); setConnected(false); } };
}

export interface PlayersState {
  /** Preview as player in this window. */
  preview: boolean;
  lens: Lens;
  /** What the player window shows follows this window: map, zoom, time, battle, board. */
  follow: boolean;
  /** Players may pan, zoom and open notes in their window. */
  controls: boolean;
}

/** While a player window is open: says so, says what is on it, and holds the picture. */
export function LiveBadge({ showing, held, onHold }: { showing: { text: string; withheld: boolean } | null; held: boolean; onHold: () => void }) {
  return (
    <div className={"live-badge" + (held ? " held" : "") + (showing?.withheld ? " withheld" : "")} role="status" data-testid="live-badge"
      title={(held ? "The player window keeps the map, place and date it had. Edits to what players know still show there." : "The player window follows your map, zoom, date, battle and board.")
        + (showing?.withheld ? " What you are looking at isn't known to players, so they see something else." : "")}>
      <span><b>{held ? "Players on hold" : "● Live to players"}</b>{showing && (held || showing.withheld) ? ` · they see: ${showing.text}` : ""}</span>
      <button onClick={onHold} aria-pressed={held} title={(held ? "Follow my view again" : "Keep what players see now, while you look elsewhere") + " (Ctrl+Shift+H)"} data-testid="hold-players">{held ? "Go live" : "Hold"}</button>
    </div>
  );
}

export function PlayersMenu(p: {
  gm: Vault; version: number; state: PlayersState; onChange: (s: PlayersState) => void;
  connected: boolean; onSendView: () => void; onClosePlayer: () => void; onStatus: (text: string, kind?: "info" | "error") => void;
}) {
  const sessions = useMemo(() => p.gm.time.sessions(p.gm.notes.values()), [p.gm, p.version]);
  const st = p.state;
  const set = (x: Partial<PlayersState>) => p.onChange({ ...st, ...x });
  const label = lensLabel(p.gm, st.lens);
  return (
    <div className="players-menu" data-testid="players-button">
      <Popover label={<>Players{p.connected ? " ●" : ""}</>} active={st.preview || p.connected} wide title="Preview as player, and the player window for a second screen">
        <div className="players-pop" aria-label="Players">
          <label className="chk"><input type="checkbox" checked={st.preview} onChange={(e) => set({ preview: e.target.checked })} data-testid="preview-toggle" /> Preview as player in this window</label>
          <label>What players know
            <select value={st.lens.session ?? ""} onChange={(e) => set({ lens: { ...st.lens, session: e.target.value || undefined } })} data-testid="lens-session">
              <option value="">Everything revealed so far</option>
              {sessions.map((n) => <option key={n.path} value={n.path}>As of {n.title}</option>)}
            </select>
          </label>
          <label className="chk"><input type="checkbox" checked={!!st.lens.hideFuture} onChange={(e) => set({ lens: { ...st.lens, hideFuture: e.target.checked } })} /> Leave out what happens after that session</label>
          <div className="muted small">Secrets: notes with <code>secret: true</code> or in a secret folder, <code>&gt; [!secret]</code> callouts, <code>%% comments %%</code> and secret properties. <code>revealed-in: "[[Session 4]]"</code> shows a secret from that session on.</div>
          <hr />
          <div className="row">
            <button className="primary" onClick={() => { openPlayerWindow().catch((e) => p.onStatus(String(e instanceof Error ? e.message : e), "error")); }} data-testid="open-player-window">
              {p.connected ? "Bring player window forward" : "Open player window"}
            </button>
            {p.connected && <button onClick={p.onClosePlayer}>Close it</button>}
          </div>
          <label className="chk"><input type="checkbox" checked={st.follow} onChange={(e) => set({ follow: e.target.checked })} data-testid="follow-toggle" /> Player window follows my view (map, zoom, time, battle, board)</label>
          {!st.follow && <button onClick={p.onSendView} disabled={!p.connected}>Send this view</button>}
          <label className="chk"><input type="checkbox" checked={st.controls} onChange={(e) => set({ controls: e.target.checked })} /> Players can pan, zoom and open notes</label>
          <div className="muted small">{p.connected ? `Player window open: ${label}.` : "No player window open."} It gets a copy with the secrets removed, never this vault.</div>
        </div>
      </Popover>
    </div>
  );
}
