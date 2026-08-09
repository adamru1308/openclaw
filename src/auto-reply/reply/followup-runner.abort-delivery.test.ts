// Tests cancellation that lands after queued payload resolution but before delivery.
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  routeReply: vi.fn(),
  runEmbeddedAgent: vi.fn(),
}));

vi.mock("../../agents/model-fallback.js", () => ({
  runWithModelFallback: async (params: {
    provider: string;
    model: string;
    run: (provider: string, model: string) => Promise<unknown>;
  }) => ({
    result: await params.run(params.provider, params.model),
    provider: params.provider,
    model: params.model,
  }),
}));

vi.mock("../../agents/session-write-lock.js", () => ({
  acquireSessionWriteLock: vi.fn(async () => ({ release: async () => {} })),
  resolveSessionLockMaxHoldFromTimeout: vi.fn(() => 1),
}));

vi.mock("../../agents/embedded-agent.js", () => ({
  abortEmbeddedAgentRun: vi.fn(async () => false),
  compactEmbeddedAgentSession: vi.fn(),
  isEmbeddedAgentRunActive: vi.fn(() => false),
  isEmbeddedAgentRunStreaming: vi.fn(() => false),
  queueEmbeddedAgentMessage: vi.fn(async () => undefined),
  resolveEmbeddedSessionLane: (key: string) => `session:${key.trim() || "main"}`,
  runEmbeddedAgent: (params: unknown) => mocks.runEmbeddedAgent(params),
  waitForEmbeddedAgentRunEnd: vi.fn(async () => undefined),
}));

vi.mock("./agent-runner-memory.js", () => ({
  runMemoryFlushIfNeeded: async (params: { sessionEntry?: unknown }) => params.sessionEntry,
  runPreflightCompactionIfNeeded: async (params: { sessionEntry?: unknown }) => params.sessionEntry,
}));

vi.mock("./session-run-accounting.js", () => ({
  incrementRunCompactionCount: vi.fn(async () => undefined),
  persistRunSessionUsage: vi.fn(async () => undefined),
}));

vi.mock("./route-reply.js", () => ({
  isRoutableChannel: () => true,
  routeReply: (params: unknown) => mocks.routeReply(params),
}));

let createFollowupRunner: typeof import("./followup-runner.js").createFollowupRunner;
let createMockFollowupRun: typeof import("./test-helpers.js").createMockFollowupRun;
let createMockTypingController: typeof import("./test-helpers.js").createMockTypingController;
let replyRunRegistry: typeof import("./reply-run-registry.js").replyRunRegistry;
let resetReplyRunRegistry: typeof import("./reply-run-registry.js").testing.resetReplyRunRegistry;

beforeAll(async () => {
  ({ createFollowupRunner } = await import("./followup-runner.js"));
  ({ createMockFollowupRun, createMockTypingController } = await import("./test-helpers.js"));
  const registryModule = await import("./reply-run-registry.js");
  replyRunRegistry = registryModule.replyRunRegistry;
  resetReplyRunRegistry = () => registryModule.testing.resetReplyRunRegistry();
});

beforeEach(() => {
  resetReplyRunRegistry();
  mocks.routeReply.mockReset();
  mocks.routeReply.mockResolvedValue({ ok: true });
  mocks.runEmbeddedAgent.mockReset();
});

describe("queued followup delivery cancellation", () => {
  it("passes the live reply-operation abort signal into provider routing", async () => {
    mocks.runEmbeddedAgent.mockResolvedValue({
      payloads: [{ text: "Queued answer" }],
      meta: {},
    });
    const runner = createFollowupRunner({
      typing: createMockTypingController(),
      typingMode: "instant",
      sessionKey: "main",
      defaultModel: "anthropic/claude-opus-4-6",
    });

    await runner(
      createMockFollowupRun({
        originatingChannel: "discord",
        originatingTo: "channel:C1",
        run: { messageProvider: "discord" },
      }),
    );

    const embeddedCall = mocks.runEmbeddedAgent.mock.calls[0]?.[0] as
      | { abortSignal?: AbortSignal }
      | undefined;
    const routeCall = mocks.routeReply.mock.calls[0]?.[0] as
      | { abortSignal?: AbortSignal }
      | undefined;
    expect(embeddedCall?.abortSignal).toBeInstanceOf(AbortSignal);
    expect(routeCall?.abortSignal).toBe(embeddedCall?.abortSignal);
  });

  it("does not deliver a required-visible fallback when restart aborts after resolution", async () => {
    mocks.runEmbeddedAgent.mockResolvedValue({
      payloads: [{ text: "NO_REPLY" }],
      meta: {
        replayInvalid: true,
        requiredVisibleReplyFallbackSafe: true,
      },
    });
    const typing = createMockTypingController({
      startTypingOnText: vi.fn(async () => {
        replyRunRegistry.get("main")?.abortForRestart();
      }),
    });
    const runner = createFollowupRunner({
      typing,
      typingMode: "instant",
      sessionKey: "main",
      defaultModel: "anthropic/claude-opus-4-6",
    });
    const queued = createMockFollowupRun({
      originatingChannel: "discord",
      originatingTo: "channel:C1",
      run: {
        messageProvider: "discord",
        sourceReplyDeliveryMode: "message_tool_only",
        requiredVisibleReply: {
          policy: {
            retryInstruction:
              "You were directly mentioned. Silence is not permitted. Answer or ask one clarifying question.",
            fallbackText: "You mentioned me — what do you need?",
            maxRetries: 1,
          },
          retriesAttempted: 1,
          silenceObserved: true,
        },
      },
    });

    await runner(queued);

    expect(typing.startTypingOnText).toHaveBeenCalledWith("You mentioned me — what do you need?");
    expect(mocks.routeReply).not.toHaveBeenCalled();
  });
});
