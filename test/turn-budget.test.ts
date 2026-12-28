import assert from "node:assert/strict";
import { test } from "node:test";
import { TurnBudget, TurnBudgetExceeded } from "../src/chat/turn-budget.ts";

test("turn budget rejects attempts over the configured limit and recovers when the turn ends", (): void => {
  const budget = new TurnBudget({ modelAttempts: 1 });
  const errors: TurnBudgetExceeded[] = [];
  budget.begin((error: TurnBudgetExceeded): void => {
    errors.push(error);
  });
  budget.admit("modelAttempts");
  assert.throws((): void => budget.admit("modelAttempts"), TurnBudgetExceeded);
  assert.equal(errors.length, 1);
  assert.throws((): void => budget.admit("toolAttempts"), TurnBudgetExceeded);
  budget.end();
  assert.doesNotThrow((): void => budget.admit("modelAttempts"));
});

test("turn budget aborts its signal when its duration expires", async (): Promise<void> => {
  const budget = new TurnBudget({ durationMs: 5 });
  let expired: TurnBudgetExceeded | undefined;
  budget.begin((error: TurnBudgetExceeded): void => {
    expired = error;
  });
  const signal = budget.signal;
  await new Promise<void>((resolve: () => void): void => {
    setTimeout(resolve, 15);
  });
  assert.equal(expired?.kind, "durationMs");
  assert.equal(signal?.aborted, true);
  budget.end();
});
