// SPDX-License-Identifier: Apache-2.0
import { expect, it } from "vitest";
import { isAppleMobile } from "../platformCapabilities";

it.each([
  ["iPhone", "iPhone", 5, true],
  ["iPad", "iPad", 5, true],
  ["Macintosh", "MacIntel", 5, true],
  ["Macintosh", "MacIntel", 0, false],
  ["Windows NT", "Win32", 10, false],
  ["Linux", "Linux x86_64", 5, false],
] as const)("identifies %s on %s with %i touch points", (userAgent, platform, maxTouchPoints, mobile) => {
  expect(isAppleMobile({ userAgent, platform, maxTouchPoints })).toBe(mobile);
});
