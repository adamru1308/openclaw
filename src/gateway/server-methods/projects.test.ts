import { describe, expect, it, vi } from "vitest";
import type { OpenClawConfig } from "../../config/types.openclaw.js";
import { createProjectsHandlers } from "./projects.js";
import type { GatewayRequestContext, RespondFn } from "./types.js";

const seededSessions = vi.hoisted(() => ({
  store: {} as Record<
    string,
    { sessionId: string; updatedAt: number; execCwd?: string; execNode?: string }
  >,
}));

vi.mock("../session-utils.js", () => ({
  loadCombinedSessionStoreForGateway: () => ({ store: seededSessions.store }),
}));

describe("projects.list", () => {
  it("groups gateway session checkouts by repository fingerprint", async () => {
    seededSessions.store = {
      "agent:main:alpha-old": {
        sessionId: "alpha-old",
        updatedAt: 100,
        execCwd: "/repos/alpha-main",
      },
      "agent:main:alpha-new": {
        sessionId: "alpha-new",
        updatedAt: 300,
        execCwd: "/repos/alpha-worktree",
      },
      "agent:main:device": {
        sessionId: "device",
        updatedAt: 400,
        execCwd: "/device/alpha",
        execNode: "paired-mac",
      },
    };
    const config: OpenClawConfig = {
      agents: { list: [{ id: "main", default: true }] },
    };
    const resolveRepositoryIdentity = vi.fn(async (checkoutPath: string) => ({
      checkoutRoot: checkoutPath,
      repoRoot: checkoutPath,
      originUrl: "https://github.com/openclaw/alpha.git",
      fingerprint: "alpha-fingerprint",
    }));
    const handlers = createProjectsHandlers({
      list: vi.fn(async () => []),
      resolveRepositoryIdentity,
    } as never);
    const responses: Parameters<RespondFn>[] = [];
    await handlers["projects.list"]?.({
      params: {},
      respond: (...response: Parameters<RespondFn>) => responses.push(response),
      context: { getRuntimeConfig: () => config } as GatewayRequestContext,
    } as never);

    expect(responses).toEqual([
      [
        true,
        {
          projects: [
            {
              name: "alpha-worktree",
              originUrl: "https://github.com/openclaw/alpha.git",
              checkouts: [
                { runnerId: "gateway", path: "/repos/alpha-worktree" },
                { runnerId: "gateway", path: "/repos/alpha-main" },
              ],
              lastUsedAt: 300,
            },
          ],
        },
        undefined,
      ],
    ]);
    expect(resolveRepositoryIdentity).toHaveBeenCalledTimes(2);
    expect(resolveRepositoryIdentity).not.toHaveBeenCalledWith("/device/alpha");
  });

  it("rejects an out-of-range limit", async () => {
    const handlers = createProjectsHandlers({
      list: vi.fn(async () => []),
      resolveRepositoryIdentity: vi.fn(),
    } as never);
    const respond = vi.fn();

    await handlers["projects.list"]?.({ params: { limit: 201 }, respond } as never);

    expect(respond).toHaveBeenCalledWith(
      false,
      undefined,
      expect.objectContaining({ message: expect.stringContaining("invalid projects.list params") }),
    );
  });
});
