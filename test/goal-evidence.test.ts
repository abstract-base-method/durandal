import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import {
  type AssistantMessage,
  fauxAssistantMessage,
  type Message,
  type TranscriptContext,
} from "@earendil-works/pi-ai";
import {
  AssistantEntry,
  CompactionEntry,
  type EntryRecord,
  MemoryStorage,
} from "@earendil-works/pi-durable";
import { reviewGoal } from "../src/chat/goal.ts";
import { GoalSteering, goalInput, goalReviewLimits } from "../src/chat/goal-steering.ts";
import { createRuntime } from "../src/chat/harness.ts";
import { goalReviewContent } from "../src/chat/synthetic-input.ts";
import { fauxModels } from "./faux-models.ts";

test("goal review retains the genuine goal and steering after compaction removes them", async (t: TestContext): Promise<void> => {
  const { models, faux } = fauxModels();
  const runtime = await createRuntime(
    models,
    { permissions: { mode: "allow-all" } },
    process.cwd(),
  );
  const { harness, root } = await runtime.open(new MemoryStorage());
  t.after((): Promise<void> => harness.close(ctx));
  await root.configure({ model: { provider: faux.provider.id, modelId: faux.getModel().id } }, ctx);
  const goal = "Preserve the original requirement alpha";
  const steer = "Also satisfy requirement beta";
  faux.setResponses([fauxAssistantMessage("first work"), fauxAssistantMessage("later work")]);
  for (const draft of [goalInput(goal, "start"), goalInput(steer, "steer")]) {
    const submission = await root.submit(draft, ctx);
    assert.equal((await submission.wait(ctx)).status, "done");
    await root.waitForIdle(ctx);
  }
  const entries = await root.entries({ order: "ascending" }, 128, undefined, ctx);
  const kept = entries.items.findLast((entry: EntryRecord): boolean => AssistantEntry.is(entry));
  assert.ok(kept);
  const compaction = await root.submit(
    {
      type: "write",
      entry: {
        kind: CompactionEntry.kind,
        head: kept.id,
        data: { reason: "manual" },
        model: [
          {
            role: "user",
            content: "The previous work was summarized without criteria.",
            timestamp: Date.now(),
          },
        ],
      },
    },
    ctx,
  );
  assert.equal((await compaction.wait(ctx)).status, "done");
  const active = JSON.stringify((await root.context(ctx)).messages);
  assert.ok(!active.includes(goal) && !active.includes(steer));

  faux.setResponses([
    ({ messages }: TranscriptContext): AssistantMessage => {
      const evidence = messages.find(
        (message: Message): boolean =>
          message.role === "user" &&
          JSON.stringify(message).includes(goal) &&
          JSON.stringify(message).includes(steer),
      );
      assert.ok(evidence?.role === "user", "reviewer did not receive genuine user criteria");
      const summary = messages.find((message: Message): boolean =>
        JSON.stringify(message).includes("summarized without criteria"),
      );
      assert.equal(summary?.role, "assistant");
      return fauxAssistantMessage('{"status":"complete"}');
    },
  ]);
  const result = await reviewGoal(
    harness,
    root,
    { goal, steering: [steer] },
    new AbortController().signal,
  );
  assert.equal(result.review.status, "complete");
});

test("goal steering snapshots are detached and fail closed when criteria exceed the bound", (): void => {
  const reconcile = { admitted(): void {}, failedAdmission(): void {} };
  const steering = new GoalSteering("original", reconcile);
  steering.push("first refinement");
  assert.throws(
    (): ReturnType<GoalSteering["reviewEvidence"]> => steering.reviewEvidence(),
    /pending/,
  );
  assert.ok(steering.take());
  const first = steering.reviewEvidence();
  steering.push("second refinement");
  assert.ok(steering.take());
  assert.deepEqual(first, { goal: "original", steering: ["first refinement"] });
  assert.deepEqual(steering.reviewEvidence(), {
    goal: "original",
    steering: ["first refinement", "second refinement"],
  });
  steering.push("x".repeat(goalReviewLimits.characters));
  assert.ok(steering.take());
  assert.throws(
    (): ReturnType<GoalSteering["reviewEvidence"]> => steering.reviewEvidence(),
    /too long/,
  );
});

test("stored review evidence must match the bounded goal and steering format", (): void => {
  for (const steering of [
    [123],
    Array<string>(goalReviewLimits.requests).fill(""),
    ["x".repeat(goalReviewLimits.characters)],
  ]) {
    assert.throws(
      (): string => goalReviewContent({ goal: "task", steering }),
      /goal review evidence/i,
    );
  }
});
