import { describe, expect, it } from "vitest";
import { getReplyPayloadMetadata } from "../reply-payload.js";
import {
  hasRequiredVisibleReplySideEffectEvidence,
  resolveRequiredVisibleReplyPayloads,
} from "./required-visible-reply.js";

const policy = {
  retryInstruction:
    "You were directly mentioned. Silence is not permitted. Answer or ask one clarifying question.",
  fallbackText: "You mentioned me — what do you need?",
  maxRetries: 1 as const,
};

describe("required visible reply terminal resolution", () => {
  it("replaces exhausted exact silence with one marked clarification", () => {
    const result = resolveRequiredVisibleReplyPayloads({
      runtime: { policy, retriesAttempted: 1, silenceObserved: true },
      payloads: [{ text: "NO_REPLY" }],
      sourceReplyDeliveryMode: "message_tool_only",
      sideEffectEvidence: false,
    });

    expect(result).toMatchObject({
      fallbackApplied: true,
      payloads: [{ text: "You mentioned me — what do you need?" }],
    });
    expect(getReplyPayloadMetadata(result.payloads[0])?.deliverDespiteSourceReplySuppression).toBe(
      true,
    );
  });

  it("marks a clean model answer instead of adding a clarification", () => {
    const result = resolveRequiredVisibleReplyPayloads({
      runtime: { policy, retriesAttempted: 1, silenceObserved: true },
      payloads: [{ text: "I can help with that estimate." }],
      sourceReplyDeliveryMode: "message_tool_only",
      sideEffectEvidence: false,
    });

    expect(result.fallbackApplied).toBe(false);
    expect(result.payloads).toEqual([{ text: "I can help with that estimate." }]);
    expect(getReplyPayloadMetadata(result.payloads[0])?.deliverDespiteSourceReplySuppression).toBe(
      true,
    );
  });

  it("marks a retry answer despite unrelated side-effect evidence", () => {
    const result = resolveRequiredVisibleReplyPayloads({
      runtime: { policy, retriesAttempted: 1, silenceObserved: true },
      payloads: [{ text: "The scheduled work is complete, and here is your answer." }],
      sourceReplyDeliveryMode: "message_tool_only",
      sideEffectEvidence: true,
    });

    expect(result).toMatchObject({
      fallbackApplied: false,
      sourceDeliveryApplied: true,
      payloads: [{ text: "The scheduled work is complete, and here is your answer." }],
    });
    expect(getReplyPayloadMetadata(result.payloads[0])?.deliverDespiteSourceReplySuppression).toBe(
      true,
    );
  });

  it("marks a retry answer despite unsafe replay evidence", () => {
    const result = resolveRequiredVisibleReplyPayloads({
      runtime: {
        policy,
        retriesAttempted: 1,
        silenceObserved: true,
        unsafeObserved: true,
      },
      payloads: [{ text: "I completed the action and can answer now." }],
      sourceReplyDeliveryMode: "message_tool_only",
      sideEffectEvidence: false,
    });

    expect(result).toMatchObject({
      fallbackApplied: false,
      sourceDeliveryApplied: true,
      payloads: [{ text: "I completed the action and can answer now." }],
    });
    expect(getReplyPayloadMetadata(result.payloads[0])?.deliverDespiteSourceReplySuppression).toBe(
      true,
    );
  });

  it("does not duplicate a source reply that was already delivered", () => {
    const result = resolveRequiredVisibleReplyPayloads({
      runtime: { policy, retriesAttempted: 1, silenceObserved: true },
      payloads: [{ text: "This answer was already delivered through the source." }],
      sourceReplyDeliveryMode: "message_tool_only",
      sideEffectEvidence: false,
      sourceReplyAlreadyDelivered: true,
    });

    expect(result).toMatchObject({
      fallbackApplied: false,
      sourceDeliveryApplied: false,
      payloads: [{ text: "This answer was already delivered through the source." }],
    });
    expect(getReplyPayloadMetadata(result.payloads[0])).toBeUndefined();
  });

  it("does not add a clarification after a source reply was already delivered", () => {
    const result = resolveRequiredVisibleReplyPayloads({
      runtime: { policy, retriesAttempted: 1, silenceObserved: true },
      payloads: [{ text: "NO_REPLY" }],
      sourceReplyDeliveryMode: "message_tool_only",
      sideEffectEvidence: false,
      sourceReplyAlreadyDelivered: true,
    });

    expect(result).toMatchObject({
      fallbackApplied: false,
      sourceDeliveryApplied: false,
      payloads: [{ text: "NO_REPLY" }],
    });
  });

  it("keeps an uncommitted first-pass final private under message-tool-only delivery", () => {
    const result = resolveRequiredVisibleReplyPayloads({
      runtime: { policy, retriesAttempted: 0, silenceObserved: false },
      payloads: [{ text: "Internal final that did not use the message tool." }],
      sourceReplyDeliveryMode: "message_tool_only",
      sideEffectEvidence: false,
    });

    expect(result).toMatchObject({
      fallbackApplied: false,
      sourceDeliveryApplied: false,
      payloads: [{ text: "Internal final that did not use the message tool." }],
    });
    expect(getReplyPayloadMetadata(result.payloads[0])).toBeUndefined();
  });

  it("degrades clean CLI silence to static without replaying the CLI", () => {
    const result = resolveRequiredVisibleReplyPayloads({
      runtime: { policy, retriesAttempted: 0, silenceObserved: false },
      payloads: [],
      sourceReplyDeliveryMode: "message_tool_only",
      sideEffectEvidence: false,
      allowStaticSilenceInference: true,
    });

    expect(result.fallbackApplied).toBe(true);
    expect(result.payloads).toEqual([{ text: "You mentioned me — what do you need?" }]);
  });

  it("leaves terminal output untouched when committed or deferred work is present", () => {
    const result = resolveRequiredVisibleReplyPayloads({
      runtime: { policy, retriesAttempted: 1, silenceObserved: true },
      payloads: [{ text: "NO_REPLY" }],
      sourceReplyDeliveryMode: "message_tool_only",
      sideEffectEvidence: true,
    });

    expect(result.fallbackApplied).toBe(false);
    expect(result.payloads).toEqual([{ text: "NO_REPLY" }]);
  });

  it("recognizes accepted sessions and pending tool work as side-effect evidence", () => {
    expect(
      hasRequiredVisibleReplySideEffectEvidence({
        acceptedSessionSpawns: [{ childSessionKey: "agent:child:one" }],
      }),
    ).toBe(true);
    expect(
      hasRequiredVisibleReplySideEffectEvidence({
        meta: { pendingToolCalls: [{ id: "pending" }] },
      }),
    ).toBe(true);
  });

  it("does not treat replay-safe tool calls as committed side effects", () => {
    expect(
      hasRequiredVisibleReplySideEffectEvidence({
        meta: { toolSummary: { calls: 1 } },
      }),
    ).toBe(false);
    expect(
      hasRequiredVisibleReplySideEffectEvidence({
        meta: { toolSummary: { calls: [{ name: "lookup" }] } },
      }),
    ).toBe(false);
    expect(
      hasRequiredVisibleReplySideEffectEvidence({
        meta: { replayInvalid: true, toolSummary: { calls: 1 } },
      }),
    ).toBe(true);
  });

  it("uses static after a safe retry failure but stays silent for an operation abort", () => {
    const retryFailure = resolveRequiredVisibleReplyPayloads({
      runtime: { policy, retriesAttempted: 1, silenceObserved: true },
      payloads: [{ text: "Provider timed out", isError: true }],
      sourceReplyDeliveryMode: "message_tool_only",
      sideEffectEvidence: false,
    });
    expect(retryFailure).toMatchObject({
      fallbackApplied: true,
      payloads: [{ text: "You mentioned me — what do you need?" }],
    });

    const aborted = resolveRequiredVisibleReplyPayloads({
      runtime: { policy, retriesAttempted: 1, silenceObserved: true },
      payloads: [{ text: "NO_REPLY" }],
      sourceReplyDeliveryMode: "message_tool_only",
      sideEffectEvidence: false,
      operationAborted: true,
    });
    expect(aborted).toMatchObject({
      fallbackApplied: false,
      sourceDeliveryApplied: false,
      payloads: [{ text: "NO_REPLY" }],
    });
  });

  it("honors the bounded-retry safety marker without ignoring concrete side effects", () => {
    const safeRetryFailure = {
      meta: {
        replayInvalid: true,
        requiredVisibleReplyFallbackSafe: true,
      },
    };
    expect(hasRequiredVisibleReplySideEffectEvidence(safeRetryFailure)).toBe(false);

    const resolution = resolveRequiredVisibleReplyPayloads({
      runtime: { policy, retriesAttempted: 1, silenceObserved: true },
      payloads: [{ text: "NO_REPLY" }],
      sourceReplyDeliveryMode: "message_tool_only",
      sideEffectEvidence: hasRequiredVisibleReplySideEffectEvidence(safeRetryFailure),
    });
    expect(resolution).toMatchObject({
      fallbackApplied: true,
      payloads: [{ text: "You mentioned me — what do you need?" }],
    });

    expect(
      hasRequiredVisibleReplySideEffectEvidence({
        ...safeRetryFailure,
        didSendViaMessagingTool: true,
      }),
    ).toBe(true);
  });

  it("honors replay-safe incomplete turns without ignoring concrete side effects", () => {
    const safeIncompleteTurn = {
      meta: {
        replayInvalid: true,
        error: { fallbackSafe: true },
      },
    };
    expect(hasRequiredVisibleReplySideEffectEvidence(safeIncompleteTurn)).toBe(false);

    const resolution = resolveRequiredVisibleReplyPayloads({
      runtime: { policy, retriesAttempted: 1, silenceObserved: true },
      payloads: [{ text: "Agent couldn't generate a response.", isError: true }],
      sourceReplyDeliveryMode: "message_tool_only",
      sideEffectEvidence: hasRequiredVisibleReplySideEffectEvidence(safeIncompleteTurn),
    });
    expect(resolution).toMatchObject({
      fallbackApplied: true,
      payloads: [{ text: "You mentioned me — what do you need?" }],
    });

    expect(
      hasRequiredVisibleReplySideEffectEvidence({
        meta: { replayInvalid: true, error: { fallbackSafe: false } },
      }),
    ).toBe(true);
    expect(
      hasRequiredVisibleReplySideEffectEvidence({
        ...safeIncompleteTurn,
        didSendViaMessagingTool: true,
      }),
    ).toBe(true);
    expect(
      hasRequiredVisibleReplySideEffectEvidence({
        meta: {
          ...safeIncompleteTurn.meta,
          pendingToolCalls: [{ id: "pending" }],
        },
      }),
    ).toBe(true);
  });
});
