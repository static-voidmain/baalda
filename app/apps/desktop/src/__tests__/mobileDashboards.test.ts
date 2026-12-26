// SPDX-License-Identifier: Apache-2.0
// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FilePreview } from "../components/FilePreview";
import { FileTree } from "../components/FileTree";
import { HomeDashboardDialog } from "../components/HomeDashboardDialog";
import * as agent from "../lib/dashboard/agent";
import { requestNewDashboard } from "../lib/homeEvents";
import * as ipc from "../lib/ipc";
import { useStore } from "../store";

vi.mock("../lib/platformCapabilities", () => ({ supportsDesktop: false }));
vi.mock("../lib/auth/authManager", () => ({ authManager: { getServerUrl: () => "http://localhost:3010", api: {} }, api: {} }));
vi.mock("../lib/sync/docSession", () => ({
  syncManager: {
    isSyncable: () => false,
    registry: { getMappingCi: () => null, isAuthoredByMe: (path: string) => path === html.path },
  },
}));
vi.mock("../lib/bridge", () => ({ bridgeManager: {} }));

const initial = useStore.getInitialState();
const link = { id: "link", path: "Team.URL", title: "Team" };
const html = { id: "local", path: "Start.html", title: "Start" };
let host: HTMLDivElement, root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(ipc, "onFileChanged").mockResolvedValue(() => {});
  useStore.setState({
    ...initial, vault: { path: "/fixture", name: "Fixture", epoch: 1 }, titles: [link, html],
    syncEnabled: true, session: { user: { id: "me", email: "me@example.com", name: "Me" }, activeOrganizationId: "org" },
    vaultAppearance: { org: { homeDocId: link.id } }, homeSectionHidden: false, homeLandingPending: true,
    loadVaultAppearance: vi.fn(async () => {}), openNoteByPath: vi.fn(async () => {}),
  });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("ignores a linked Home at startup without erasing its shared ID or assigning new shortcut Homes", async () => {
  const state = useStore.getState();
  await state.openWelcomeIfPresent();
  expect(state.openNoteByPath).not.toHaveBeenCalled();
  expect(useStore.getState().vaultAppearance.org.homeDocId).toBe(link.id);
  await state.setHome(link.path);
  await state.setHome(link.path, "vault");
  expect(useStore.getState().personalHomeDocId).toBeNull();
  useStore.setState({ personalHomeDocId: link.id });
  expect(await state.openHome(false)).toBe(false);
  expect(useStore.getState().personalHomeDocId).toBe(link.id);
  expect(state.openNoteByPath).not.toHaveBeenCalled();
});

it.each([true, false])("opens local HTML Home from startup (shared: %s)", async (shared) => {
  useStore.setState({
    personalHomeDocId: shared ? null : html.id,
    vaultAppearance: { org: { homeDocId: shared ? html.id : link.id } },
  });
  await useStore.getState().openWelcomeIfPresent();
  expect(useStore.getState().openNoteByPath).toHaveBeenCalledWith(html.path, "home");
});

it("keeps the Home gallery available and ignores link creation events", async () => {
  const detect = vi.spyOn(agent, "detectInstalledAgents").mockResolvedValue([]);
  vi.spyOn(ipc, "readNote").mockResolvedValue("<html></html>");
  await act(async () => root.render(createElement(HomeDashboardDialog)));
  await act(async () => requestNewDashboard("link"));
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  await act(async () => requestNewDashboard(undefined, { manage: true }));
  expect(document.querySelector(".vault-dashboards .dashboard-gallery")).not.toBeNull();
  expect(ipc.readNote).toHaveBeenCalledWith(html.path, 1);
  expect(document.querySelector(".vault-dashboards-link")).toBeNull();
  expect(document.querySelector(".vault-dashboards")?.textContent).not.toMatch(/Claude|Codex/);
  await act(async () => requestNewDashboard());
  expect(document.querySelector(".dashboard-dialog-description")?.textContent).not.toMatch(/Claude|Codex/);
  expect(detect).not.toHaveBeenCalled();
});

it("offers local dashboards in the keyboard-accessible tree menu and only allows Home for supported files", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  const children = [link, html].map((note) => ({ ...note, name: note.path, isDir: false }));
  useStore.setState({ syncEnabled: false, tree: { id: "root", path: "", name: "Fixture", isDir: true, children } });
  await act(async () => root.render(createElement(FileTree)));
  const menu = (path: string) => act(async () => {
    host.querySelector(`[data-tree-path="${path}"]`)!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
  });
  const entry = (label: string) => [...host.querySelectorAll(".menu-sub-label")].find((el) => el.textContent === label);
  await menu(link.path);
  expect(entry("Pin")).toBeDefined();
  expect(entry("Home")).toBeUndefined();
  await act(async () => {
    entry("Dashboard")!.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "ArrowRight" }));
  });
  expect(host.textContent).toContain("New dashboard…");
  expect(host.textContent).not.toContain("Add dashboard link");
  await menu(html.path);
  expect(entry("Home")).toBeDefined();
});

it.each([
  [link.path, "https://claude.ai/artifact/test", "[InternetShortcut]\nURL=https://claude.ai/artifact/test"],
  ["Site.webloc", "https://example.org/app", "<key>URL</key><string>https://example.org/app</string>"],
])("only opens a restored %s externally on explicit tap", async (path, url, content) => {
  vi.spyOn(ipc, "readNote").mockResolvedValue(content);
  const open = vi.spyOn(ipc, "openExternal").mockResolvedValue();
  const mount = vi.spyOn(ipc, "mountDashboardLink").mockResolvedValue("viewer");
  await act(async () => root.render(createElement(FilePreview, { path })));
  expect(host.querySelector("iframe, .dashboard-native-link")).toBeNull();
  expect(mount).not.toHaveBeenCalled();
  expect(open).not.toHaveBeenCalled();
  expect(host.querySelectorAll("button")).toHaveLength(1);
  const button = host.querySelector("button")!;
  expect(button.textContent).toBe("Open in browser");
  await act(async () => button.click());
  expect(open).toHaveBeenCalledWith(url);
});
