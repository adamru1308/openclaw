import { describe, expect, it } from "vitest";
import { resolveWhatsAppDirectMentionFallbackMode } from "./direct-mention-fallback.js";

describe("resolveWhatsAppDirectMentionFallbackMode", () => {
  it("defaults to off when no canary map is configured", () => {
    expect(
      resolveWhatsAppDirectMentionFallbackMode({
        groupId: "123@g.us",
      }),
    ).toBe("off");
  });

  it("uses an exact group mode before the wildcard", () => {
    expect(
      resolveWhatsAppDirectMentionFallbackMode({
        groupId: "123@g.us",
        modesByGroup: {
          "*": "static",
          "123@g.us": "retry",
        },
      }),
    ).toBe("retry");
  });

  it("uses the wildcard for an unmatched group", () => {
    expect(
      resolveWhatsAppDirectMentionFallbackMode({
        groupId: "456@g.us",
        modesByGroup: {
          "*": "static",
        },
      }),
    ).toBe("static");
  });

  it("allows exact off to disable a wildcard retry", () => {
    expect(
      resolveWhatsAppDirectMentionFallbackMode({
        groupId: "123@g.us",
        modesByGroup: {
          "*": "retry",
          "123@g.us": "off",
        },
      }),
    ).toBe("off");
  });
});
