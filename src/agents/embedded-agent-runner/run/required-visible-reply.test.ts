import { describe, expect, it } from "vitest";
import { hasAssistantVisibleReply } from "../../embedded-agent-subscribe.handlers.messages.js";
import type { AgentMessage } from "../../runtime/index.js";
import { isReplaySafeRequiredVisibleReplyTerminalSilence } from "./required-visible-reply.js";

function terminalEvent(
  text: string,
  options: {
    content?: unknown;
    stopReason?: string;
    aborted?: boolean;
    timedOut?: boolean;
    promptError?: unknown;
  } = {},
) {
  const assistantTexts = [text];
  return {
    willRetry: false,
    lastAssistant: {
      role: "assistant",
      stopReason: options.stopReason ?? "stop",
      content: options.content ?? [{ type: "text", text }],
    } as unknown as AgentMessage,
    assistantTexts,
    hasAssistantVisibleText: assistantTexts.some((assistantText) =>
      hasAssistantVisibleReply({ text: assistantText }),
    ),
    isError: false,
    incompleteTerminalAssistant: false,
    hadDeterministicSideEffect: false,
    aborted: options.aborted ?? false,
    timedOut: options.timedOut ?? false,
    promptError: options.promptError,
  };
}

describe("required visible reply pre-finalize silence", () => {
  it("accepts exact NO_REPLY using production visibility classification", () => {
    const event = terminalEvent("NO_REPLY");

    expect(event.hasAssistantVisibleText).toBe(true);
    expect(isReplaySafeRequiredVisibleReplyTerminalSilence(event)).toBe(true);
  });

  it("accepts thinking followed by exact NO_REPLY", () => {
    const event = terminalEvent("NO_REPLY", {
      content: [
        { type: "thinking", thinking: "internal reasoning", thinkingSignature: "signature" },
        { type: "text", text: "NO_REPLY" },
      ],
    });

    expect(event.hasAssistantVisibleText).toBe(true);
    expect(isReplaySafeRequiredVisibleReplyTerminalSilence(event)).toBe(true);
  });

  it("accepts known non-visible reasoning block variants followed by exact NO_REPLY", () => {
    const event = terminalEvent("NO_REPLY", {
      content: [
        { type: "redacted_thinking", data: "redacted" },
        { type: "reasoning", reasoning: "internal reasoning" },
        { type: "text", text: "NO_REPLY" },
      ],
    });

    expect(isReplaySafeRequiredVisibleReplyTerminalSilence(event)).toBe(true);
  });

  it("accepts a clean blank assistant turn", () => {
    expect(isReplaySafeRequiredVisibleReplyTerminalSilence(terminalEvent(""))).toBe(true);
  });

  it("rejects visible assistant text", () => {
    expect(isReplaySafeRequiredVisibleReplyTerminalSilence(terminalEvent("I can help."))).toBe(
      false,
    );
  });

  it("rejects side effects and incomplete terminal turns", () => {
    expect(
      isReplaySafeRequiredVisibleReplyTerminalSilence({
        ...terminalEvent("NO_REPLY"),
        hadDeterministicSideEffect: true,
      }),
    ).toBe(false);
    expect(
      isReplaySafeRequiredVisibleReplyTerminalSilence({
        ...terminalEvent("NO_REPLY"),
        incompleteTerminalAssistant: true,
      }),
    ).toBe(false);
  });

  it("rejects aborted, timed-out, and prompt-error terminal turns", () => {
    expect(
      isReplaySafeRequiredVisibleReplyTerminalSilence(terminalEvent("", { aborted: true })),
    ).toBe(false);
    expect(
      isReplaySafeRequiredVisibleReplyTerminalSilence(terminalEvent("", { timedOut: true })),
    ).toBe(false);
    expect(
      isReplaySafeRequiredVisibleReplyTerminalSilence(
        terminalEvent("", { promptError: new Error("prompt failed") }),
      ),
    ).toBe(false);
  });
});
