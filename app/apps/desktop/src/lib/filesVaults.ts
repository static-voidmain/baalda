// SPDX-License-Identifier: Apache-2.0
import { create } from "zustand";
import type { FilesVault } from "./ipc";

export const filesLocation = "Files → On My " +
  (typeof navigator !== "undefined" && /iPhone|iPod/.test(navigator.userAgent) ? "iPhone" : "iPad") +
  " → Baalda → Baalda Vaults";

type Request = { kind: "manage" } | {
  kind: "locate";
  organizationId: string | null;
  resolve: (path: string | null) => void;
};

export const useFilesRequest = create<{ request: Request | null }>(() => ({ request: null }));

export function showFilesVaults() {
  useFilesRequest.setState({ request: { kind: "manage" } });
}

export function locateInFiles(organizationId: string | null) {
  return new Promise<string | null>((resolve) => {
    useFilesRequest.setState({ request: { kind: "locate", organizationId, resolve } });
  });
}

export function visibleFilesVaults(folders: FilesVault[], request: Request, memberIds: string[]) {
  return folders.filter(({ organizationId }) =>
    request.kind === "locate"
      ? organizationId === request.organizationId
      : organizationId === null || memberIds.includes(organizationId),
  ).sort((a, b) => a.path.localeCompare(b.path));
}
