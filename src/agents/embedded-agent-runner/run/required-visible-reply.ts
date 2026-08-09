import { isSilentReplyText, SILENT_REPLY_TOKEN } from "../../../auto-reply/tokens.js";
import type { AgentMessage } from "../../runtime/index.js";

export const REQUIRED_VISIBLE_REPLY_REVISION_REASON = "required-visible-reply";

function isBlankOrSilentText(value: unknown): boolean {
  return (
    typeof value !== "string" ||
    value.trim().length === 0 ||
    isSilentReplyText(value, SILENT_REPLY_TOKEN)
  );
}

function hasOnlyBlankOrSilentAssistantContent(message: AgentMessage | undefined): boolean {
  if (!message || message.role !== "assistant") {
    return false;
  }
  const content = message.content;
  if (content == null) {
    return true;
  }
  if (typeof content === "string") {
    return isBlankOrSilentText(content);
  }
  if (!Array.isArray(content)) {
    return false;
  }
  return content.every((block) => {
    if (!block || typeof block !== "object" || Array.isArray(block)) {
      return false;
    }
    const typedBlock = block as { type?: unknown; text?: unknown };
    if (
      typedBlock.type === "thinking" ||
      typedBlock.type === "redacted_thinking" ||
      typedBlock.type === "reasoning"
    ) {
      return true;
    }
    if (typedBlock.type !== "text" && typedBlock.type !== "output_text") {
      return false;
    }
    return isBlankOrSilentText(typedBlock.text);
  });
}

/** Classifies only a fully terminal, replay-safe blank or exact NO_REPLY assistant turn. */
export function isReplaySafeRequiredVisibleReplyTerminalSilence(event: {
  willRetry: boolean;
  lastAssistant?: AgentMessage;
  assistantTexts: readonly string[];
  hasAssistantVisibleText: boolean;
  isError: boolean;
  incompleteTerminalAssistant: boolean;
  hadDeterministicSideEffect: boolean;
  aborted?: boolean;
  timedOut?: boolean;
  promptError?: unknown;
}): boolean {
  const hasSubstantiveAssistantText =
    event.hasAssistantVisibleText && !event.assistantTexts.every(isBlankOrSilentText);
  if (
    event.willRetry ||
    hasSubstantiveAssistantText ||
    event.isError ||
    event.aborted ||
    event.timedOut ||
    Boolean(event.promptError) ||
    event.incompleteTerminalAssistant ||
    event.hadDeterministicSideEffect ||
    !hasOnlyBlankOrSilentAssistantContent(event.lastAssistant)
  ) {
    return false;
  }
  const stopReason = (event.lastAssistant as { stopReason?: unknown } | undefined)?.stopReason;
  if (
    stopReason === "error" ||
    stopReason === "toolUse" ||
    stopReason === "length" ||
    stopReason === "aborted"
  ) {
    return false;
  }
  return event.assistantTexts.every(isBlankOrSilentText);
}
