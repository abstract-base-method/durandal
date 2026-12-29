import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import { MemoryStorage } from "@earendil-works/pi-durable";
import { goalReviewLimit, TurnBudgetExceeded } from "../src/chat/turn-budget.ts";
import { openChat } from "../src/chat.ts";
import { fauxModels } from "./faux-models.ts";

test("the goal review limit defaults to eight and rejects invalid overrides", (): void => {
  assert.equal(goalReviewLimit(), 8);
  for (const goalReviews of [0, -1, 1.5, 2_147_483_648]) {
    assert.throws((): number => goalReviewLimit({ goalReviews }), /turnBudget.goalReviews/);
  }
});

test("goal reviews stop at the configured limit and reset for the next goal", async (t: TestContext): Promise<void> => {
  const { models, faux } = fauxModels();
  const chat = await openChat(new MemoryStorage(), models, { turnBudget: { goalReviews: 1 } });
  t.after((): Promise<void> => chat.close());
  faux.setResponses([
    fauxAssistantMessage("First draft"),
    fauxAssistantMessage('{"status":"continue","delta":"Revise the draft."}'),
    fauxAssistantMessage("Revised draft"),
    fauxAssistantMessage("Final draft"),
    fauxAssistantMessage('{"status":"complete"}'),
  ]);
  await assert.rejects(chat.goal("Write a draft"), TurnBudgetExceeded);
  assert.equal(faux.state.callCount, 3);
  await chat.goal("Finish the draft");
  assert.equal(faux.state.callCount, 5);
});
