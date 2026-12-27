// SPDX-License-Identifier: Apache-2.0
import { useEffect, useState } from "react";
import { bridgeManager } from "../lib/bridge";
import { filesLocation, useFilesRequest, visibleFilesVaults } from "../lib/filesVaults";
import * as ipc from "../lib/ipc";
import { folderName } from "../lib/vault/missingFolder";
import { useStore } from "../store";
import "./FilesVaults.css";

function finish(path: string | null = null) {
  const { request } = useFilesRequest.getState();
  useFilesRequest.setState({ request: null });
  if (request?.kind === "locate") request.resolve(path);
}

function changed() {
  useStore.setState((s) => ({ recentsVersion: s.recentsVersion + 1 }));
}

// iOS may suspend both the watcher and the webview while Files is in front.
// Resolve the saved directory identity before refreshing the current tree.
export function FilesVaults() {
  const request = useFilesRequest((s) => s.request);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    void ipc.getVaultsRoot().catch(() => {}); // Make the folder available even before the first vault.
    const refresh = async () => {
      if (document.hidden) return;
      setRevision((r) => r + 1);
      changed();
      const { vault, switchingVault, syncEnabled } = useStore.getState();
      if (!vault || switchingVault) return;
      const last = await ipc.getLastVault();
      const state = useStore.getState();
      if (state.vault?.epoch !== vault.epoch || state.switchingVault || !last) return;
      if (last.path === vault.path) await state.refreshTree();
      else if (!syncEnabled && state.openFolderIsSynced === false) {
        const folders = await ipc.listFilesVaults();
        const moved = folders.find((f) => f.path === last.path && f.organizationId === null);
        if (moved && useStore.getState().vault?.epoch === vault.epoch) {
          await state.openLocalVault(moved.path, moved.id);
        }
      } else if (syncEnabled) {
        await state.autoRecoverMissingRoot();
      }
    };
    const resume = () => void refresh().catch((e) => console.warn("[Files] refresh", e));
    document.addEventListener("visibilitychange", resume);
    return () => document.removeEventListener("visibilitychange", resume);
  }, []);
  return request && <FilesDialog request={request} revision={revision} />;
}

type Selection = { folder: ipc.FilesVault; action: "rename" | "delete" };

function FilesDialog({ request, revision }: {
  request: NonNullable<ReturnType<typeof useFilesRequest.getState>["request"]>;
  revision: number;
}) {
  const organizations = useStore((s) => s.organizations);
  const signedIn = useStore((s) => s.authStatus === "signed-in");
  const [folders, setFolders] = useState<ipc.FilesVault[] | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    void ipc.getVaultsRoot().then(() => ipc.listFilesVaults()).then((rows) => {
      if (active) setFolders(rows);
    }).catch((e) => { if (active) setError(String(e)); });
    return () => { active = false; };
  }, [revision, reload]);

  const visible = visibleFilesVaults(folders ?? [], request, signedIn ? organizations.map((o) => o.id) : []);
  const run = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const open = (folder: ipc.FilesVault) => run(async () => {
    if (request.kind === "locate") return finish(folder.path);
    const state = useStore.getState();
    if (folder.organizationId) await state.setActiveOrganization(folder.organizationId);
    else {
      await bridgeManager.currentBridge()?.flushEgest();
      await state.openLocalVault(folder.path, folder.id);
    }
    finish();
  });

  const apply = ({ folder, action }: Selection) => run(async () => {
    const state = useStore.getState();
    const active = state.vault?.path === folder.path;
    if (active) await bridgeManager.currentBridge()?.flushEgest();
    if (action === "delete") {
      await state.deleteLocalVault(folder.path, folder.id);
    } else {
      // Rust follows last_vault by folder identity across the move, even if the app quits.
      if (active) state.closeLocalVault({ keepLastVault: true });
      let path: string;
      try {
        path = await ipc.renameFilesVault(folder, name.trim());
      } catch (e) {
        if (active) await state.openLocalVault(folder.path, folder.id).catch(() => {});
        throw e;
      }
      if (active) await state.openLocalVault(path, folder.id);
      changed();
    }
    setSelection(null);
    setReload((r) => r + 1);
  });

  return (
    <div className="modal-backdrop files-vaults">
      <section className="modal" role="dialog" aria-modal="true" aria-label="Vaults in Files">
        <header className="modal-header">
          Vaults in Files
          <button className="link-btn" disabled={busy} onClick={() => finish()}>Done</button>
        </header>
        <p>{filesLocation}</p>
        {!selection && (
          <button className="secondary" disabled={busy} onClick={() => void run(ipc.revealFilesVaults)}>
            Show in Files
          </button>
        )}
        {selection ? (
          <form onSubmit={(e) => { e.preventDefault(); void apply(selection); }}>
            {selection.action === "rename" ? (
              <label>Rename vault
                <input autoFocus value={name} disabled={busy} onChange={(e) => setName(e.target.value)} />
              </label>
            ) : (
              <p>Move “{folderName(selection.folder.path)}” and all its notes to Deleted Vaults?
                You can move the folder back in Files.</p>
            )}
            <div className="files-vault-actions">
              <button type="button" className="secondary" disabled={busy}
                onClick={() => { setSelection(null); setError(""); }}>Cancel</button>
              <button className={selection.action === "delete" ? "danger" : "primary"}
                disabled={busy || (selection.action === "rename" && !name.trim())}>
                {selection.action === "rename" ? "Save name" : "Move to Deleted Vaults"}
              </button>
            </div>
          </form>
        ) : (
          <>
            <p>{request.kind === "locate" ? "Choose the original folder for this vault." :
              "Open a folder here, or add a folder of Markdown files in Files."}</p>
            {folders && !visible.length && <p>No matching folders yet.</p>}
            {visible.map((folder) => {
              const label = folderName(folder.path);
              return (
                <div className="files-vault-row" key={folder.id}>
                  <button className="files-vault-open" disabled={busy} onClick={() => void open(folder)}>
                    {label}{folder.organizationId && <small>Synced</small>}
                  </button>
                  {request.kind === "manage" && !folder.organizationId && (
                    <>
                      <button className="link-btn" aria-label={"Rename " + label} disabled={busy}
                        onClick={() => { setName(label); setSelection({ folder, action: "rename" }); }}>Rename</button>
                      <button className="link-btn danger" aria-label={"Delete " + label} disabled={busy}
                        onClick={() => setSelection({ folder, action: "delete" })}>Delete</button>
                    </>
                  )}
                </div>
              );
            })}
          </>
        )}
        {error && <p className="error" role="alert">{error}</p>}
      </section>
    </div>
  );
}
