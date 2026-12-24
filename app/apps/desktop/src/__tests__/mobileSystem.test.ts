// SPDX-License-Identifier: Apache-2.0
// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as tauriWindow from "@tauri-apps/api/window";
import { AccountSettings } from "../components/AccountSettings";
import { LocalVaultPage } from "../components/AccountVaultPage";
import { AppearanceRows } from "../components/AppearanceRows";
import { FilePreview } from "../components/FilePreview";
import { APPEARANCE_DEFAULTS } from "../lib/appearanceSettings";
import { initAppZoom } from "../lib/appZoom";
import { copySensitiveText, SENSITIVE_COPIED_MESSAGE } from "../lib/clipboard";
import * as ipc from "../lib/ipc";
import { initPageFocus } from "../lib/pageFocus";
import { initPlatform } from "../lib/platform";
import { revealWindowOnce } from "../lib/windowReveal";
import { useStore } from "../store";

vi.mock("../lib/platformCapabilities", () => ({ supportsDesktop: false }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: vi.fn() }));
vi.mock("../components/ContentWidthPreview", () => ({ ContentWidthPreview: () => null }));
vi.mock("../lib/updater", () => ({ currentVersion: async () => "1.2.3" }));
vi.mock("../lib/auth/authManager", () => ({ authManager: { getServerUrl: () => "https://example.com", api: {} } }));
vi.mock("../lib/sync/docSession", () => ({ syncManager: {} }));
vi.mock("../lib/bridge", () => ({ bridgeManager: {} }));

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  useStore.setState({
    ...useStore.getInitialState(),
    vault: { path: "/fixture", name: "Fixture", epoch: 1 },
    session: { user: { id: "me", email: "me@example.com" } } as never,
    serverUrl: "https://example.com",
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("starts without macOS window operations or desktop zoom shortcuts even with a saved level", () => {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Macintosh");
  vi.useFakeTimers();
  const zoom = vi.spyOn(ipc, "setWebviewZoom").mockResolvedValue();
  const focus = vi.spyOn(ipc, "onWindowFocusChanged").mockResolvedValue(() => {});
  localStorage.setItem("context.appZoom", "1.4");
  initPlatform();
  const stopZoom = initAppZoom(true);
  const stopFocus = initPageFocus();
  revealWindowOnce();
  vi.runOnlyPendingTimers();
  const key = new KeyboardEvent("keydown", { key: "=", metaKey: true, cancelable: true });
  window.dispatchEvent(key);
  stopZoom();
  stopFocus();
  localStorage.removeItem("context.appZoom");
  expect(document.documentElement.dataset.platform).toBe("mobile");
  expect(key.defaultPrevented).toBe(false);
  expect(zoom).not.toHaveBeenCalled();
  expect(focus).not.toHaveBeenCalled();
  expect(tauriWindow.getCurrentWindow).not.toHaveBeenCalled();
});

it("shows the installed version and account without the desktop updater or local agents", async () => {
  await act(async () => root.render(createElement(AccountSettings, { initialTab: "about", onClose: vi.fn() })));
  const dialog = document.body.textContent;
  expect(dialog).toContain("v1.2.3");
  expect(dialog).toContain("me@example.com");
  expect(dialog).not.toMatch(/Check for updates|Restart now|Installed agents|AI tools/);
});

it("keeps personal appearance settings without whole-app zoom", async () => {
  await act(async () => root.render(createElement(AppearanceRows, {
    mode: "personal", values: APPEARANCE_DEFAULTS, onChange: vi.fn(),
  })));
  expect(host.textContent).toContain("Text size");
  expect(host.textContent).not.toContain("Zoom");
});

it("keeps Turn on sync on the local vault page without a Finder action", async () => {
  await act(async () => root.render(createElement(LocalVaultPage, {
    name: "Fixture", letter: "F", path: "/fixture", shortPath: "Fixture", isCurrent: true,
    busy: false, signedIn: true, turningOnSync: false, details: [], actions: [], folderMissing: null,
    openFolderLabel: "Open vault in Finder", onSwitch: vi.fn(), onTurnOnSync: vi.fn(),
    onOpenFolder: vi.fn(), onBack: vi.fn(),
  })));
  expect(host.textContent).toContain("Turn on sync");
  expect(host.textContent).not.toContain("Finder");
});

it.each(["photo.png", "archive.zip"])("previews %s without file-manager commands", async (path) => {
  vi.stubGlobal("__TAURI_INTERNALS__", { convertFileSrc: () => "asset://localhost/fixture" });
  vi.spyOn(ipc, "fileStat").mockResolvedValue({ size: 15, modified: 0 });
  await act(async () => root.render(createElement(FilePreview, { path })));
  expect(host.querySelector(".file-preview")).not.toBeNull();
  expect(host.textContent).not.toMatch(/Open externally|Finder|file manager/);
});

it("copies through WebKit without calling desktop-only commands or promising automatic clearing", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  const native = vi.spyOn(ipc, "clipboardWrite").mockResolvedValue();
  expect(await copySensitiveText("example")).toBe(true);
  expect(writeText).toHaveBeenCalledWith("example");
  expect(native).not.toHaveBeenCalled();
  expect(SENSITIVE_COPIED_MESSAGE).not.toContain("60 seconds");
});
