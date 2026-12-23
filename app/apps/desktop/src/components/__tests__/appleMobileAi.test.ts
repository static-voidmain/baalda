// SPDX-License-Identifier: Apache-2.0
// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { authManager } from "../../lib/auth/authManager";
import * as ipc from "../../lib/ipc";
import { startAgentInfoWatch } from "../../lib/agentInfo";
import { notifySkillsChanged, SKILLS_VIEW_DEBOUNCE_MS, startSkillsSync } from "../../lib/skills/syncHost";
import { useStore } from "../../store";
import { AccountSettings } from "../AccountSettings";
import { NewMcpTokenDialog } from "../McpTab";
import { EmptyVaultStart } from "../onboarding/EmptyVaultStart";
import { openStart, StartScreen } from "../onboarding/StartScreen";
import { SkillsTab } from "../skills/SkillsTab";

vi.mock("../../lib/platformCapabilities", () => ({ supportsDesktop: false }));
vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: vi.fn(async () => "file:///tmp/Team%20Notes.zip"),
}));
vi.mock("../../lib/ipc", async (original) => ({
  ...await original<typeof import("../../lib/ipc")>(),
  writeNoteIfMissing: vi.fn(async () => true),
  skillsTargets: vi.fn(),
  skillsScanDevice: vi.fn(),
  skillsReadZip: vi.fn(async () => ({ suggestedName: "notes", files: [], skipped: [] })),
  setAgentInfo: vi.fn(),
  clearAgentInfoEverywhere: vi.fn(async () => 0),
}));

const api = authManager.api;
const initial = useStore.getState();
let root: Root;
let host: HTMLElement;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  useStore.setState({
    ...initial,
    serverUrl: "https://mobile.test",
    authStatus: "signed-in",
    session: { activeOrganizationId: "org", user: { id: "u", name: "Ada", email: "ada@example.com" } },
    vault: { path: "/test", name: "Test", epoch: 1 },
    tree: { name: "", path: "", kind: "folder", children: [] },
    openNoteByPath: vi.fn(),
    refreshTree: vi.fn(),
    refreshTitles: vi.fn(),
  } as never);
  vi.spyOn(api, "getHealth").mockResolvedValue({ ok: true, features: ["skills", "cli-sign-in"] });
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

const click = (selector: string) => act(async () => document.querySelector<HTMLElement>(selector)!.click());

it("offers templates and starter notes, opening a chosen template without a local AI prompt", async () => {
  await act(async () => root.render(createElement(EmptyVaultStart)));
  expect(host.querySelectorAll(".ob-empty-card")).toHaveLength(2);
  expect(host.textContent).not.toContain("With your AI");
  await act(async () => openStart("ai"));
  expect(useStore.getState().startChoice).toBe(false);

  useStore.getState().setStartChoice(true);
  await act(async () => root.render(createElement(StartScreen)));
  expect(document.querySelectorAll(".st-way")).toHaveLength(2);
  expect(document.body.textContent).not.toMatch(/Set up with AI|Watch video/);
  expect(api.getHealth).not.toHaveBeenCalled();
  await click(".st-way");
  expect(document.querySelector(".st-count")?.textContent).toBe("Step 2 of 2");
  await click(".st-tpl");
  await click(".st-next");
  expect(ipc.writeNoteIfMissing).toHaveBeenCalled();
  expect(useStore.getState().openNoteByPath).toHaveBeenCalledWith("Welcome.md");
  expect(useStore.getState().startChoice).toBe(false);
  expect(document.body.textContent).not.toContain("Copy the prompt");
});

it("falls back to Profile for a stale AI tools link and skips CLI sign-in", async () => {
  vi.spyOn(api, "listComputers").mockResolvedValue([]);
  vi.spyOn(api, "signInMethods").mockResolvedValue(["google"]);
  await act(async () => root.render(createElement(AccountSettings, { initialTab: "ai-tools", onClose: vi.fn() })));
  expect(document.querySelector(".settings-content")?.getAttribute("aria-label")).toBe("Profile");
  expect(document.body.textContent).not.toMatch(/AI tools|Sign in a command line/);
  expect(api.listComputers).toHaveBeenCalled();
});

it("keeps the MCP token and endpoint for an agent without local terminal commands", async () => {
  await act(async () => root.render(createElement(NewMcpTokenDialog, {
    mcpUrl: "https://mobile.test/api/mcp",
    preMinted: { name: "Agent", token: "sample" },
    onCreated: vi.fn(),
    onClose: vi.fn(),
  })));
  expect(document.body.textContent).toContain("https://mobile.test/api/mcp");
  expect(document.body.textContent).toContain("Authorization: Bearer sample");
  expect(document.body.textContent).not.toMatch(/Claude Code|Codex|terminal/);
});

it("keeps live team Skills management without scanning or installing on the device", async () => {
  localStorage.setItem("context.skills.scope", "device");
  const list = vi.spyOn(api, "listSkills").mockResolvedValue({
    role: "owner",
    skills: [{
      id: "s", orgId: "org", name: "notes", description: "Team notes", delivery: "optional",
      draftRevision: 1, draftDiffers: false, effectiveVersion: 1, latestVersion: 1, pinnedVersion: null,
      createdAt: "", updatedAt: "", latestPublishedBy: null, latestPublishedAt: null, source: null,
    }],
  });
  const manifest = vi.spyOn(api, "getSkillsManifest");
  const stop = startSkillsSync({ api, getServerUrl: () => useStore.getState().serverUrl, userId: "u" });
  await act(async () => root.render(createElement(SkillsTab, { canManage: true, resetToken: 0 })));
  expect(host.textContent).toContain("Team notes");
  expect(host.textContent).toContain("New skill");
  expect(host.textContent).not.toContain("On this device");
  expect(host.querySelector(".skills-install, .skills-refresh-btn, .skills-drop-strip")).toBeNull();
  expect(localStorage.getItem("context.skills.scope")).toBe("device");
  vi.useFakeTimers();
  notifySkillsChanged("org");
  await act(async () => { await vi.advanceTimersByTimeAsync(SKILLS_VIEW_DEBOUNCE_MS); });
  expect(list).toHaveBeenCalledTimes(2);
  expect(manifest).not.toHaveBeenCalled();
  expect(ipc.skillsTargets).not.toHaveBeenCalled();
  expect(ipc.skillsScanDevice).not.toHaveBeenCalled();
  stop();

  // Picker imports still go to the team. A name collision must ask first.
  vi.useRealTimers();
  const draft = vi.spyOn(api, "putSkillDraft");
  await click(".skills-menu-trigger");
  const upload = [...document.querySelectorAll<HTMLElement>(".skills-menu [role=menuitem]")]
    .find((item) => item.textContent?.includes("Upload .zip"));
  await act(async () => upload!.click());
  expect(ipc.skillsReadZip).toHaveBeenCalledWith("/tmp/Team Notes.zip");
  expect(document.body.textContent).toContain("Replace the draft of notes?");
  expect(draft).not.toHaveBeenCalled();
});

it("never writes a local agent profile and still clears old ones on sign-out", async () => {
  vi.useFakeTimers();
  const stop = startAgentInfoWatch();
  await vi.advanceTimersByTimeAsync(32_000);
  expect(ipc.setAgentInfo).not.toHaveBeenCalled();
  useStore.setState({ session: null, authStatus: "signed-out", authOffline: false });
  expect(ipc.clearAgentInfoEverywhere).toHaveBeenCalledOnce();
  stop();
});
