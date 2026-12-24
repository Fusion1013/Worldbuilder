import { memo, useCallback, useEffect, useLayoutEffect, useState } from "react";
import { Vault } from "@worldbuilder/core";
import { forgetRecent, isTauri, openVault, recentVaults, sampleWorld, type VaultInfo } from "./platform.ts";
import { useVaultVersion } from "./util.ts";
import { useWorkspaceModel, type WorkspaceProps } from "./workspace/model.ts";
import { createWorkspaceStore, useWs, WorkspaceContext } from "./workspace/store.ts";
import { DockLayout } from "./workspace/DockLayout.tsx";
import { TimeBar } from "./TimeBar.tsx";
import { TopBar } from "./workspace/panels/TopBar.tsx";
import { StatusBar } from "./workspace/panels/StatusBar.tsx";
import { Dialogs } from "./workspace/panels/Dialogs.tsx";
import { Toasts } from "./workspace/Toasts.tsx";
import { pushToast } from "./workspace/toasts.ts";
import { AskHost } from "./workspace/ask.tsx";

export function App() {
  const [vault, setVault] = useState<Vault | null>(null);
  const [info, setInfo] = useState<VaultInfo | null>(null);
  const [phase, setPhase] = useState<"starting" | "welcome" | "loading" | "ready">("starting");
  const [loadInfo, setLoadInfo] = useState("");
  /** Why the last try to open a vault failed. */
  const [problem, setProblem] = useState("");
  const version = useVaultVersion(vault);

  const open = useCallback(async (pick: boolean, path?: string | (() => Promise<string>)) => {
    setProblem("");
    try {
      const o = await openVault({ pick, path: typeof path === "function" ? await path() : path });
      if (!o) { setPhase((p) => (p === "starting" ? "welcome" : p)); return; }
      setPhase("loading");
      const v = new Vault(o.fs);
      const r = await v.load();
      v.watch();
      setVault((old) => { old?.close(); return v; });
      setInfo(o.info);
      setLoadInfo(`${r.notes} notes indexed in ${Math.round(r.ms)} ms`);
      setPhase("ready");
      if (import.meta.env.DEV) (window as any).__wb = { vault: v };
    } catch (e) {
      setProblem("Couldn't open the vault: " + (e instanceof Error ? e.message : String(e)));
      setPhase("welcome");
    }
  }, []);

  useEffect(() => { void open(false); }, [open]);

  if (phase === "starting" || phase === "loading") return <div className="center muted">{phase === "loading" ? "Indexing vault…" : ""}</div>;
  if (phase === "welcome" || !vault || !info) {
    return (
      <div className="center welcome">
        <h1>Worldbuilder</h1>
        <p>Open an Obsidian vault, or any folder of Markdown notes. Notes stay as plain files: you can keep editing them in Obsidian.</p>
        <button className="primary" onClick={() => open(true)}>Open vault folder…</button>
        {isTauri() && <button onClick={() => open(false, sampleWorld)} title="Erathis, a finished world to look around in. It is copied to Worldbuilder in your Documents, so you can change anything." data-testid="open-sample">Open the sample world</button>}
        {problem && <div className="banner error">{problem}</div>}
        <RecentVaults onOpen={(root) => void open(false, root)} />
      </div>
    );
  }
  return <Workspace key={info.root} vault={vault} info={info} version={version} loadInfo={loadInfo} setStatus={pushToast} onOpenVault={() => open(true)} />;
}

/** The vaults opened before, on the welcome screen. */
function RecentVaults({ onOpen }: { onOpen: (root: string) => void }) {
  const [list, setList] = useState(recentVaults);
  if (!list.length) return null;
  return (
    <div className="recent-vaults" data-testid="recent-vaults">
      <h3>Recent vaults</h3>
      {list.map((v) => (
        <div key={v.root}>
          <button onClick={() => onOpen(v.root)}><b>{v.name}</b> <span className="muted small">{v.root}</span></button>
          <button className="icon" onClick={() => { forgetRecent(v.root); setList(recentVaults()); }} title="Take it off this list; the folder stays" aria-label={`Take ${v.name} off this list`}>×</button>
        </div>
      ))}
    </div>
  );
}

/**
 * The workspace: owns the state (useWorkspaceModel) and publishes each render to the workspace store,
 * where the top bar, the panels and the dialogs read it (DOCKING.md §5.1).
 */
function Workspace(props: WorkspaceProps) {
  const ws = useWorkspaceModel(props);
  const [store] = useState(() => createWorkspaceStore(ws));
  useLayoutEffect(() => store.publish(ws));
  return <WorkspaceContext.Provider value={store}><Shell /></WorkspaceContext.Provider>;
}

/** The one time bar, under the panels; hidden, the status bar's date brings it back. */
const WindowTime = memo(function WindowTime() {
  return useWs((w) => w.timeBar) ? <TimeBar /> : null;
});

const Shell = memo(function Shell() {
  const focusMode = useWs((w) => w.focusMode && w.textShown);
  return (
    <div className={"app" + (focusMode ? " focus-mode" : "")}>
      <TopBar />
      <DockLayout />
      <WindowTime />
      <StatusBar />
      <Dialogs />
      <Toasts />
      <AskHost />
    </div>
  );
});
