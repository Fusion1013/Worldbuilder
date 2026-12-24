import { askConfirm } from "./workspace/ask.tsx";
import { useMemo, useRef, useState } from "react";
import type { Vault } from "@worldbuilder/core";
import { useEscape } from "./util.ts";
import { BUILTIN_ICONS, builtinIconUrl, ICON_FOLDER } from "./icons.ts";
import { iconEntries, type IconEntry } from "./mapstyle.ts";

interface Props { vault: Vault; version: number; onClose: () => void; onStatus: (text: string, kind: "info" | "error") => void }

const OK_TYPES = /\.(svg|png|webp|jpe?g)$/i;

/**
 * Marker icons for this world: built-ins, replaced ones and added ones. Replacing writes a file to
 * `_worldbuilder/assets/icons/<name>.<ext>`; Reset moves that file to the vault's .trash.
 */
export function AssetManager({ vault, version, onClose, onStatus }: Props) {
  useEscape(onClose);
  const entries = useMemo(() => iconEntries(vault), [vault, version]);
  const usedBy = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const t of vault.schemas.types()) { const i = vault.schemas.resolve(t)?.icon; if (i) m.set(i, [...(m.get(i) ?? []), t]); }
    return m;
  }, [vault, version]);
  const [q, setQ] = useState("");
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const pending = useRef<string | null>(null);

  const write = async (name: string, file: File) => {
    if (!OK_TYPES.test(file.name)) { onStatus("Icons must be SVG, PNG, WebP or JPEG files.", "error"); return; }
    if (file.size > 2_000_000) { onStatus("That file is over 2 MB; icons should be small.", "error"); return; }
    setBusy(true);
    try {
      const ext = file.name.split(".").pop()!.toLowerCase();
      // only one file per icon name: drop an older override with another extension
      const old = entries.find((e) => e.name === name)?.override;
      const err = await vault.writeAsset(`${ICON_FOLDER}/${name}.${ext}`, new Uint8Array(await file.arrayBuffer()));
      if (err) { onStatus("Couldn't save the icon: " + err, "error"); return; }
      if (old && old !== `${ICON_FOLDER}/${name}.${ext}`) await vault.removeAsset(old);
      onStatus(`Icon "${name}" ${BUILTIN_ICONS[name] ? "replaced" : "added"} for this world`, "info");
    } finally { setBusy(false); }
  };

  const pick = (name: string) => { pending.current = name; fileRef.current!.value = ""; fileRef.current!.click(); };
  const reset = async (e: IconEntry) => {
    if (!e.override) return;
    if (!(await askConfirm({ title: e.builtin ? `Go back to the built-in "${e.name}" icon?` : `Remove the "${e.name}" icon from this world?`, text: "Its file moves to the vault's .trash folder.", ok: e.builtin ? "Go back" : "Remove", danger: true }))) return;
    const err = await vault.removeAsset(e.override);
    onStatus(err ? "Couldn't reset: " + err : `Icon "${e.name}" reset`, err ? "error" : "info");
  };
  const shown = entries.filter((e) => e.name.includes(q.toLowerCase()));
  const cleanNew = newName.trim().toLowerCase().replace(/\s+/g, "-");

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal assets" role="dialog" aria-label="Assets">
        <div className="modal-head">
          <h3>Marker icons</h3>
          <input type="search" placeholder="Find" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find an icon" />
          <div className="spacer" />
          <button onClick={onClose}>Close</button>
        </div>
        <p className="muted small">Replace a built-in icon for this world only, or add your own. Files go to <code>{ICON_FOLDER}/</code>, which syncs with the vault. Drop a file on an icon to replace it.</p>
        <div className="icon-grid">
          {shown.map((e) => (
            <div key={e.name} className={"icon-tile" + (e.override ? " overridden" : "")}
              onDragOver={(ev) => { ev.preventDefault(); ev.currentTarget.classList.add("drop"); }}
              onDragLeave={(ev) => ev.currentTarget.classList.remove("drop")}
              onDrop={(ev) => { ev.preventDefault(); ev.currentTarget.classList.remove("drop"); const f = ev.dataTransfer.files[0]; if (f) void write(e.name, f); }}>
              <div className="previews">
                <span className="type-icon big" title="As a marker"><img src={e.url} alt="" /></span>
                {e.override && e.builtin && <span className="type-icon big was" title="Built-in"><img src={builtinIconUrl(e.name)} alt="" /></span>}
              </div>
              <div className="icon-name">{e.name}</div>
              <div className="muted small">{e.override ? (e.builtin ? "replaced" : "added") : "built-in"}{usedBy.get(e.name) ? ` · ${usedBy.get(e.name)!.join(", ")}` : ""}</div>
              <div className="row">
                <button disabled={busy} onClick={() => pick(e.name)}>{e.override ? "Change" : "Replace"}</button>
                {e.override && <button disabled={busy} onClick={() => reset(e)}>{e.builtin ? "Reset" : "Remove"}</button>}
              </div>
            </div>
          ))}
        </div>
        <div className="row add-icon">
          <input placeholder="new icon name" value={newName} onChange={(e) => setNewName(e.target.value)} aria-label="New icon name" />
          <button disabled={!cleanNew || busy || /[\\/:*?"<>|.]/.test(cleanNew)} onClick={() => { pick(cleanNew); setNewName(""); }}>Add icon…</button>
          <span className="muted small">Icon packs (import/export) come later.</span>
        </div>
        <input ref={fileRef} type="file" accept=".svg,.png,.webp,.jpg,.jpeg" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f && pending.current) void write(pending.current, f); }} />
      </div>
    </div>
  );
}
