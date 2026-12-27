// SPDX-License-Identifier: Apache-2.0
// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FilesVaults } from "../components/FilesVaults";
import { locateInFiles, showFilesVaults, useFilesRequest, visibleFilesVaults } from "../lib/filesVaults";
import * as ipc from "../lib/ipc";
import { useStore } from "../store";

vi.mock("../lib/platformCapabilities", () => ({ supportsDesktop: false }));
vi.mock("../lib/bridge", () => ({ bridgeManager: { currentBridge: () => null } }));
vi.mock("../lib/auth/authManager", () => ({ authManager: { getServerUrl: () => "http://localhost:3010", api: {} }, api: {} }));
vi.mock("../lib/sync/docSession", () => ({ syncManager: { registry: {}, disable: vi.fn(), setViewing: vi.fn() } }));

const folder = { id: "identity", path: "/Baalda Vaults/Local", organizationId: null };
const team = { id: "team", path: "/Baalda Vaults/Shared", organizationId: "member" };
const other = { id: "other", path: "/Baalda Vaults/Other", organizationId: "foreign" };
const rows = [folder, team, other];
const open = vi.fn(async () => {});
const remove = vi.fn(async () => {});
let host: HTMLDivElement, root: Root;

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(ipc, "getVaultsRoot").mockResolvedValue("/Baalda Vaults");
  vi.spyOn(ipc, "listFilesVaults").mockResolvedValue(rows);
  useStore.setState({ ...useStore.getInitialState(), openLocalVault: open, deleteLocalVault: remove });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(createElement(FilesVaults)));
});

afterEach(() => {
  act(() => root.unmount());
  useFilesRequest.setState({ request: null });
  host.remove();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

async function click(label: string) {
  const button = Array.from(host.querySelectorAll("button"))
    .find((el) => (el.getAttribute("aria-label") ?? el.textContent) === label);
  expect(button).toBeDefined();
  await act(async () => button!.click());
}

it("lists Files-created local folders and opens in place with no starter seed", async () => {
  await act(async () => showFilesVaults());
  expect(host.textContent).not.toMatch(/Shared|Other/);
  await click("Local");
  expect(open).toHaveBeenCalledWith(folder.path, folder.id);
});

it("keeps the local list available when the system Files shortcut fails", async () => {
  vi.spyOn(ipc, "revealFilesVaults").mockRejectedValue(new Error("Browse to Baalda Vaults"));
  await act(async () => showFilesVaults());
  await click("Show in Files");
  expect(host.textContent).toContain("Browse to Baalda Vaults");
  await click("Local");
  expect(open).toHaveBeenCalledWith(folder.path, folder.id);
});

it("only offers a member's matching stamped folder when locating a team vault", async () => {
  expect(visibleFilesVaults(rows, { kind: "manage" }, ["member"])).toEqual([folder, team]);
  let selection!: Promise<string | null>;
  await act(async () => { selection = locateInFiles("member"); });
  expect(host.textContent).not.toMatch(/Local|Other|Rename|Delete/);
  await click("SharedSynced");
  expect(await selection).toBe(team.path);
  expect(open).not.toHaveBeenCalled();
});

it("requires confirmation before moving the exact local folder to Deleted Vaults", async () => {
  await act(async () => showFilesVaults());
  await click("Delete Local");
  expect(remove).not.toHaveBeenCalled();
  await click("Cancel");
  expect(remove).not.toHaveBeenCalled();
  await click("Delete Local");
  await click("Move to Deleted Vaults");
  expect(remove).toHaveBeenCalledWith(folder.path, folder.id);
});

it("renames the active folder without racing its saved path and reopens the same identity", async () => {
  useStore.setState({ vault: { path: folder.path, name: "Local", epoch: 1 } });
  const clear = vi.spyOn(ipc, "clearLastVault").mockResolvedValue();
  const renamed = { ...folder, path: "/Baalda Vaults/Renamed" };
  const rename = vi.spyOn(ipc, "renameFilesVault").mockResolvedValue(renamed.path);
  await act(async () => showFilesVaults());
  await click("Rename Local");
  const input = host.querySelector("input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Renamed");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  vi.mocked(ipc.listFilesVaults).mockResolvedValue([renamed]);
  await click("Save name");
  expect(clear).not.toHaveBeenCalled();
  expect(rename).toHaveBeenCalledWith(folder, "Renamed");
  expect(open).toHaveBeenCalledWith(renamed.path, folder.id);
  expect(host.textContent).toContain("Renamed");
});

it("lets the Files move remove the active folder from recents without a separate settings write", async () => {
  useStore.setState({
    vault: { path: folder.path, name: "Local", epoch: 1 },
    deleteLocalVault: useStore.getInitialState().deleteLocalVault,
  });
  const clear = vi.spyOn(ipc, "clearLastVault").mockResolvedValue();
  const move = vi.spyOn(ipc, "deleteVault").mockResolvedValue();
  await act(async () => showFilesVaults());
  await click("Delete Local");
  await click("Move to Deleted Vaults");
  expect(useStore.getState().vault).toBeNull();
  expect(clear).not.toHaveBeenCalled();
  expect(move).toHaveBeenCalledWith(folder.path, folder.id);
});

it("still clears the launch target when the user closes the vault", () => {
  useStore.setState({ vault: { path: folder.path, name: "Local", epoch: 1 } });
  const clear = vi.spyOn(ipc, "clearLastVault").mockResolvedValue();
  useStore.getState().closeLocalVault();
  expect(useStore.getState().vault).toBeNull();
  expect(clear).toHaveBeenCalledOnce();
});

it("reopens the original vault after a rejected rename", async () => {
  const closeLocalVault = vi.fn();
  useStore.setState({ vault: { path: folder.path, name: "Local", epoch: 1 }, closeLocalVault });
  vi.spyOn(ipc, "renameFilesVault").mockRejectedValue(new Error("Name taken"));
  await act(async () => showFilesVaults());
  await click("Rename Local");
  await click("Save name");
  expect(closeLocalVault).toHaveBeenCalled();
  expect(open).toHaveBeenCalledWith(folder.path, folder.id);
  expect(host.textContent).toContain("Name taken");
});

it("follows the renamed active directory on returning from Files", async () => {
  const renamed = { ...folder, path: "/Baalda Vaults/Renamed" };
  useStore.setState({ vault: { path: folder.path, name: "Local", epoch: 1 }, openFolderIsSynced: false });
  vi.spyOn(ipc, "getLastVault").mockResolvedValue({ path: renamed.path, name: "Renamed", epoch: 1 });
  vi.mocked(ipc.listFilesVaults).mockResolvedValue([renamed]);
  await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
  expect(open).toHaveBeenCalledWith(renamed.path, folder.id);
});
