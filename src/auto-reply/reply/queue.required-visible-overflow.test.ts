import { afterEach, describe, expect, it } from "vitest";
import type { QueueSettings } from "./queue.js";
import { clearFollowupQueue, enqueueFollowupRun } from "./queue.js";
import { createQueueTestRun as createRun } from "./queue.test-helpers.js";
import { resolveFollowupDeliveryContextKey } from "./queue/drain.js";
import { getExistingFollowupQueue } from "./queue/state.js";

const keys: string[] = [];
type EnqueueOutcome =
  | { status: "enqueued" }
  | { status: "rejected"; reason: "aborted" | "duplicate" | "overflow" };

function createKey(label: string): string {
  const key = `required-visible-overflow-${label}-${Date.now()}-${keys.length}`;
  keys.push(key);
  return key;
}

function requiredRun(prompt: string, fallbackText = "You mentioned me - what do you need?") {
  const run = createRun({
    prompt,
    messageId: `${prompt}-id`,
    originatingChannel: "whatsapp",
    originatingTo: "123@g.us",
    originatingChatType: "group",
  });
  run.run.sourceReplyDeliveryMode = "message_tool_only";
  run.run.requiredVisibleReply = {
    policy: {
      retryInstruction:
        "You were directly mentioned. Silence is not permitted. Answer or ask one clarifying question.",
      fallbackText,
      maxRetries: 1,
    },
    retriesAttempted: 0,
    silenceObserved: false,
  };
  return run;
}

function overflowSettings(dropPolicy: QueueSettings["dropPolicy"]): QueueSettings {
  return { mode: "followup", debounceMs: 0, cap: 1, dropPolicy };
}

function enqueueWithOutcome(
  key: string,
  run: ReturnType<typeof createRun>,
  settings: QueueSettings,
): { enqueued: boolean; outcome: EnqueueOutcome | undefined } {
  let outcome: EnqueueOutcome | undefined;
  const enqueued = enqueueFollowupRun(
    key,
    run,
    settings,
    "message-id",
    undefined,
    true,
    (next: EnqueueOutcome) => {
      outcome = next;
    },
  );
  return { enqueued, outcome };
}

afterEach(() => {
  for (const key of keys.splice(0)) {
    clearFollowupQueue(key);
  }
});

describe("required-visible followup overflow", () => {
  it("reports an aborted run separately from duplicate and overflow rejection", () => {
    const key = createKey("aborted-outcome");
    const controller = new AbortController();
    controller.abort();
    const aborted = { ...requiredRun("aborted"), abortSignal: controller.signal };

    expect(enqueueWithOutcome(key, aborted, overflowSettings("new"))).toEqual({
      enqueued: false,
      outcome: { status: "rejected", reason: "aborted" },
    });
    expect(getExistingFollowupQueue(key)).toBeUndefined();
  });

  it("reports a duplicate required run without treating it as overflow", () => {
    const key = createKey("duplicate-outcome");
    const first = requiredRun("duplicate");
    const duplicate = requiredRun("duplicate");

    expect(enqueueWithOutcome(key, first, overflowSettings("old"))).toMatchObject({
      enqueued: true,
      outcome: { status: "enqueued" },
    });
    expect(enqueueWithOutcome(key, duplicate, overflowSettings("old"))).toEqual({
      enqueued: false,
      outcome: { status: "rejected", reason: "duplicate" },
    });
    expect(getExistingFollowupQueue(key)?.items).toEqual([first]);
  });

  it("reports drop-new rejection as overflow for an incoming required turn", () => {
    const key = createKey("new-reject");
    const ordinary = createRun({ prompt: "ordinary first" });

    expect(enqueueFollowupRun(key, ordinary, overflowSettings("new"))).toBe(true);
    expect(
      enqueueWithOutcome(key, requiredRun("required second"), overflowSettings("new")),
    ).toEqual({
      enqueued: false,
      outcome: { status: "rejected", reason: "overflow" },
    });
    expect(getExistingFollowupQueue(key)?.items).toEqual([ordinary]);
  });

  it("old policy rejects ordinary work instead of evicting an existing required turn", () => {
    const key = createKey("old-protect");
    const required = requiredRun("required first");

    expect(enqueueFollowupRun(key, required, overflowSettings("old"))).toBe(true);
    expect(
      enqueueFollowupRun(key, createRun({ prompt: "ordinary second" }), overflowSettings("old")),
    ).toBe(false);
    expect(getExistingFollowupQueue(key)?.items).toEqual([required]);
  });

  it("summarize policy rejects ordinary work instead of summarizing an existing required turn", () => {
    const key = createKey("summarize-protect");
    const required = requiredRun("required first");

    expect(enqueueFollowupRun(key, required, overflowSettings("summarize"))).toBe(true);
    expect(
      enqueueFollowupRun(
        key,
        createRun({ prompt: "ordinary second" }),
        overflowSettings("summarize"),
      ),
    ).toBe(false);
    expect(getExistingFollowupQueue(key)).toMatchObject({
      items: [required],
      droppedCount: 0,
      summaryLines: [],
      summarySources: [],
    });
  });

  it("old policy evicts ordinary work to admit an incoming required turn", () => {
    const key = createKey("old-admit-required");
    const required = requiredRun("required second");

    expect(
      enqueueFollowupRun(key, createRun({ prompt: "ordinary first" }), overflowSettings("old")),
    ).toBe(true);
    expect(enqueueWithOutcome(key, required, overflowSettings("old"))).toEqual({
      enqueued: true,
      outcome: { status: "enqueued" },
    });
    expect(getExistingFollowupQueue(key)?.items).toEqual([required]);
  });

  it("summarize policy summarizes ordinary work to admit an incoming required turn", () => {
    const key = createKey("summarize-admit-required");
    const ordinary = createRun({ prompt: "ordinary first" });
    const required = requiredRun("required second");

    expect(enqueueFollowupRun(key, ordinary, overflowSettings("summarize"))).toBe(true);
    expect(enqueueWithOutcome(key, required, overflowSettings("summarize"))).toEqual({
      enqueued: true,
      outcome: { status: "enqueued" },
    });
    expect(getExistingFollowupQueue(key)).toMatchObject({
      items: [required],
      droppedCount: 1,
      summarySources: [ordinary],
    });
  });

  it.each(["old", "summarize"] as const)(
    "%s policy rejects a required turn when every queued item is protected",
    (dropPolicy) => {
      const key = createKey(`${dropPolicy}-all-protected`);
      const first = requiredRun("required first");

      expect(enqueueFollowupRun(key, first, overflowSettings(dropPolicy))).toBe(true);
      const before = getExistingFollowupQueue(key);
      const lastEnqueuedAt = before?.lastEnqueuedAt;
      expect(
        enqueueWithOutcome(key, requiredRun("required second"), overflowSettings(dropPolicy)),
      ).toEqual({
        enqueued: false,
        outcome: { status: "rejected", reason: "overflow" },
      });
      expect(getExistingFollowupQueue(key)).toMatchObject({
        items: [first],
        droppedCount: 0,
        summaryLines: [],
        summarySources: [],
        lastRun: first.run,
        lastEnqueuedAt,
      });
    },
  );

  it("keeps distinct required-visible policies in separate overflow delivery groups", () => {
    const first = requiredRun("first", "First fallback");
    const second = requiredRun("second", "Second fallback");

    expect(resolveFollowupDeliveryContextKey(first)).not.toBe(
      resolveFollowupDeliveryContextKey(second),
    );
    expect(resolveFollowupDeliveryContextKey(first)).not.toBe(
      resolveFollowupDeliveryContextKey(
        createRun({
          prompt: "ambient",
          originatingChannel: "whatsapp",
          originatingTo: "123@g.us",
          originatingChatType: "group",
        }),
      ),
    );
  });
});
