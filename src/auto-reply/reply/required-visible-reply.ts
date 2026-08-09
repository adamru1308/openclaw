import { hasOutboundReplyContent } from "openclaw/plugin-sdk/reply-payload";
import type {
  RequiredVisibleReplyRuntime,
  SourceReplyDeliveryMode,
} from "../get-reply-options.types.js";
import type { ReplyPayload } from "../reply-payload.js";
import {
  markReplyPayloadForSourceSuppressionDelivery,
  isReplyPayloadStatusNotice,
} from "../reply-payload.js";
import { isSilentReplyText, SILENT_REPLY_TOKEN } from "../tokens.js";

type RequiredVisibleReplyRunEvidence = {
  didSendViaMessagingTool?: boolean;
  didDeliverSourceReplyViaMessageTool?: boolean;
  didSendDeterministicApprovalPrompt?: boolean;
  messagingToolSentTexts?: unknown[];
  messagingToolSentMediaUrls?: unknown[];
  messagingToolSentTargets?: unknown[];
  messagingToolSourceReplyPayloads?: unknown[];
  acceptedSessionSpawns?: unknown[];
  successfulCronAdds?: number;
  meta?: {
    yielded?: boolean;
    replayInvalid?: boolean;
    requiredVisibleReplyFallbackSafe?: boolean;
    error?: { fallbackSafe?: boolean };
    livenessState?: string;
    pendingToolCalls?: unknown[];
    /** Diagnostic only; replay safety is represented by replayInvalid/concrete evidence. */
    toolSummary?: { calls?: number | unknown[] };
  };
};

function hasNonEmptyArray(value: unknown): boolean {
  return Array.isArray(value) && value.length > 0;
}

function hasNonEmptyStringArray(value: unknown): boolean {
  return (
    Array.isArray(value) &&
    value.some((entry) => typeof entry === "string" && entry.trim().length > 0)
  );
}

/** Returns true when a run already committed work that makes a second visible reply unsafe. */
export function hasRequiredVisibleReplySideEffectEvidence(
  result: RequiredVisibleReplyRunEvidence,
): boolean {
  return (
    result.didSendViaMessagingTool === true ||
    result.didDeliverSourceReplyViaMessageTool === true ||
    result.didSendDeterministicApprovalPrompt === true ||
    hasNonEmptyStringArray(result.messagingToolSentTexts) ||
    hasNonEmptyStringArray(result.messagingToolSentMediaUrls) ||
    hasNonEmptyArray(result.messagingToolSentTargets) ||
    hasNonEmptyArray(result.messagingToolSourceReplyPayloads) ||
    hasNonEmptyArray(result.acceptedSessionSpawns) ||
    (result.successfulCronAdds ?? 0) > 0 ||
    result.meta?.yielded === true ||
    (result.meta?.replayInvalid === true &&
      result.meta?.requiredVisibleReplyFallbackSafe !== true &&
      result.meta?.error?.fallbackSafe !== true) ||
    result.meta?.livenessState === "paused" ||
    hasNonEmptyArray(result.meta?.pendingToolCalls)
  );
}

/** Keeps a consumed replay-safe terminal on the current candidate for deterministic resolution. */
export function shouldDeferRequiredVisibleReplyTerminalToResolver(params: {
  runtime?: RequiredVisibleReplyRuntime;
  result: RequiredVisibleReplyRunEvidence;
}): boolean {
  const runtime = params.runtime;
  return (
    runtime?.silenceObserved === true &&
    runtime.retriesAttempted >= runtime.policy.maxRetries &&
    (params.result.meta?.requiredVisibleReplyFallbackSafe === true ||
      params.result.meta?.error?.fallbackSafe === true) &&
    !hasRequiredVisibleReplySideEffectEvidence(params.result)
  );
}

function hasRequiredVisibleReplyContent(payload: ReplyPayload): boolean {
  if (payload.isError || payload.isReasoning || isReplyPayloadStatusNotice(payload)) {
    return false;
  }
  if (hasOutboundReplyContent({ ...payload, text: undefined }, { trimText: true })) {
    return true;
  }
  return (
    !isSilentReplyText(payload.text, SILENT_REPLY_TOKEN) &&
    hasOutboundReplyContent(payload, { trimText: true })
  );
}

function isCleanRequiredVisibleReplySilence(payloads: readonly ReplyPayload[]): boolean {
  if (payloads.length === 0) {
    return true;
  }
  return payloads.every(
    (payload) =>
      !hasOutboundReplyContent({ ...payload, text: undefined }, { trimText: true }) &&
      !payload.isError &&
      !payload.isReasoning &&
      !isReplyPayloadStatusNotice(payload) &&
      ((payload.text?.trim().length ?? 0) === 0 ||
        isSilentReplyText(payload.text, SILENT_REPLY_TOKEN)),
  );
}

export type RequiredVisibleReplyResolution = {
  payloads: ReplyPayload[];
  fallbackApplied: boolean;
  sourceDeliveryApplied: boolean;
};

/**
 * Resolves a strict direct-mention terminal into either the model answer, one
 * deterministic clarification, or the untouched unsafe result.
 */
export function resolveRequiredVisibleReplyPayloads(params: {
  runtime?: RequiredVisibleReplyRuntime;
  payloads: readonly ReplyPayload[];
  sourceReplyDeliveryMode?: SourceReplyDeliveryMode;
  sideEffectEvidence: boolean;
  /** A source-visible reply was already committed, so another source delivery would duplicate it. */
  sourceReplyAlreadyDelivered?: boolean;
  /** User/restart cancellation must remain silent even after an earlier clean silence. */
  operationAborted?: boolean;
  /** CLI runtimes cannot be replayed safely, so exact silence degrades to static. */
  allowStaticSilenceInference?: boolean;
}): RequiredVisibleReplyResolution {
  const payloads = [...params.payloads];
  const runtime = params.runtime;
  if (!runtime || params.sourceReplyAlreadyDelivered === true || params.operationAborted === true) {
    return { payloads, fallbackApplied: false, sourceDeliveryApplied: false };
  }

  const hasVisibleReply = payloads.some(hasRequiredVisibleReplyContent);
  if (hasVisibleReply) {
    if (params.sourceReplyDeliveryMode !== "message_tool_only" || !runtime.silenceObserved) {
      return { payloads, fallbackApplied: false, sourceDeliveryApplied: false };
    }
    return {
      payloads: payloads.map((payload) =>
        hasRequiredVisibleReplyContent(payload)
          ? markReplyPayloadForSourceSuppressionDelivery(payload)
          : payload,
      ),
      fallbackApplied: false,
      sourceDeliveryApplied: true,
    };
  }

  if (runtime.unsafeObserved === true || params.sideEffectEvidence) {
    return { payloads, fallbackApplied: false, sourceDeliveryApplied: false };
  }

  const fallbackEligible =
    runtime.silenceObserved ||
    (params.allowStaticSilenceInference === true && isCleanRequiredVisibleReplySilence(payloads));
  const fallbackText = runtime.policy.fallbackText.trim();
  if (!fallbackEligible || !fallbackText) {
    return { payloads, fallbackApplied: false, sourceDeliveryApplied: false };
  }

  return {
    payloads: [
      markReplyPayloadForSourceSuppressionDelivery({
        text: fallbackText,
      }),
    ],
    fallbackApplied: true,
    sourceDeliveryApplied: true,
  };
}
