import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { ScriptDeadline } from "../src/tools/use/script-deadline.ts";

test("only idle time waiting for the next question reply is free", (t: TestContext): void => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let now = 0;
  t.mock.method(performance, "now", (): number => now);
  const controller = new AbortController();
  const deadline = new ScriptDeadline(controller);
  deadline.idle(0);
  deadline.startCall(2, "question");
  // An earlier tool and any code handling its reply still consume the budget.
  now += 20_000;
  t.mock.timers.tick(20_000);
  deadline.idle(1);
  now += 600_000;
  t.mock.timers.tick(600_000);
  assert.equal(controller.signal.aborted, false);
  deadline.finishCall(2);
  t.mock.timers.tick(39_999);
  assert.equal(controller.signal.aborted, false);
  t.mock.timers.tick(1);
  assert.throws((): void => controller.signal.throwIfAborted(), /timed out after 60000 ms/);
  deadline.close();
});

test("approval waits preserve the remaining budget for tool execution", (t: TestContext): void => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let now = 0;
  t.mock.method(performance, "now", (): number => now);
  const controller = new AbortController();
  const deadline = new ScriptDeadline(controller);
  deadline.idle(0);
  deadline.startCall(1, "write_file");
  now += 10_000;
  t.mock.timers.tick(10_000);
  deadline.approval(true);
  now += 600_000;
  t.mock.timers.tick(600_000);
  deadline.approval(false);
  t.mock.timers.tick(49_999);
  assert.equal(controller.signal.aborted, false);
  t.mock.timers.tick(1);
  assert.throws((): void => controller.signal.throwIfAborted(), /timed out after 60000 ms/);
  deadline.close();
});
