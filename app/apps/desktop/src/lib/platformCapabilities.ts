// SPDX-License-Identifier: Apache-2.0

// iPadOS can report desktop Safari. Also cover development builds where
// the frontend was started independently of the Tauri CLI.
export function isAppleMobile(device?: Pick<Navigator, "userAgent" | "platform" | "maxTouchPoints">) {
  return !!device && (/iPhone|iPad|iPod/.test(device.userAgent)
    || (device.platform === "MacIntel" && device.maxTouchPoints > 1));
}

export const supportsDesktop = !import.meta.env.VITE_APPLE_MOBILE &&
  !isAppleMobile(typeof navigator === "undefined" ? undefined : navigator);
