import { memo, useCallback, useEffect, useLayoutEffect, useState } from "react";
import { Vault } from "@worldbuilder/core";
import { openVault, type VaultInfo } from "./platform.ts";
import { useVaultVersion } from "./util.ts";
import { useWorkspaceModel, type Status, type WorkspaceProps } from "./workspace/model.ts";
import { createWorkspaceStore, useWs, WorkspaceContext } from "./workspace/store.ts";
import { DockLayout } from "./workspace/DockLayout.tsx";
import { TimeBar } from "./TimeBar.tsx";
import { TopBar } from "./workspace/panels/TopBar.tsx";
import { StatusBar } from "./workspace/panels/StatusBar.tsx";
import { Dialogs } from "./workspace/panels/Dialogs.tsx";

export function App() {
  const [vault, setVault] = useState<Vault | null>(null);
  const [info, setInfo] = useState<VaultInfo | null>(null);
  const [phase, setPhase] = useState<"starting" | "welcome" | "loading" | "ready">("starting");
  const [loadInfo, setLoadInfo] = useState("");
  const [status, setStatus] = useState<Status>(null);
  const version = useVaultVersion(vault);

  const open = useCallback(async (pick: boolean) => {
    try {
      const o = await openVault({ pick });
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
      setStatus({ text: "Couldn't open the vault: " + (e instanceof Error ? e.message : String(e)), kind: "error" });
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
        {status && <div className={"banner " + status.kind}>{status.text}</div>}
      </div>
    );
  }
  return <Workspace key={info.root} vault={vault} info={info} version={version} loadInfo={loadInfo} status={status} setStatus={setStatus} onOpenVault={() => open(true)} />;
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
    </div>
  );
});
