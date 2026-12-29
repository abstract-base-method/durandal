import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { parsePolicy } from "../src/cli/parse-policy.ts";
import { toolFixture } from "./tool-fixture.ts";

const permissions = parsePolicy("allow-all");

test("get_time reports one instant in UTC and local time", async (t: TestContext): Promise<void> => {
  const { invoke } = await toolFixture(t, { permissions });
  const now = new Date("2026-01-01T00:00:01.234Z");
  t.mock.timers.enable({ apis: ["Date"], now });
  assert.deepEqual(JSON.parse(await invoke("get_time", {})), {
    utc: now.toISOString(),
    local: now.toString(),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  });
});

test("timers measure elapsed time across turns and release stopped names", async (t: TestContext): Promise<void> => {
  const { invoke } = await toolFixture(t, { permissions });
  let tick = 100;
  t.mock.method(performance, "now", (): number => tick);
  const name = "build";
  const first: unknown = JSON.parse(await invoke("start_timer", { name: " build " }));
  assert.partialDeepStrictEqual(first, { name, elapsedMs: 0 });
  tick += 250;
  assert.match(await invoke("start_timer", { name }), /already running/);
  await invoke("start_timer", { name: "test" });
  tick += 50;
  assert.partialDeepStrictEqual(JSON.parse(await invoke("list_timers", {})), [
    { name, elapsedMs: 300 },
    { name: "test", elapsedMs: 50 },
  ]);
  tick += 10;
  assert.partialDeepStrictEqual(JSON.parse(await invoke("stop_timer", { name })), {
    name,
    elapsedMs: 310,
  });
  assert.doesNotMatch(await invoke("list_timers", {}), /build/);
  assert.match(await invoke("stop_timer", { name }), /No running timer/);
  assert.match(await invoke("start_timer", { name }), /"elapsedMs":0/);
});

test("timers are private to each session, including after /new", async (t: TestContext): Promise<void> => {
  const first = await toolFixture(t, { permissions });
  const second = await toolFixture(t, { permissions });
  const timer = { name: "build" };
  await first.invoke("start_timer", timer);
  assert.equal(await second.invoke("list_timers", {}), "[]");
  assert.match(await second.invoke("stop_timer", timer), /No running timer/);
  assert.match(await second.invoke("start_timer", timer), /"startedAt"/);
  await first.chat.newSession();
  assert.equal(await first.invoke("list_timers", {}), "[]");
  assert.match(await second.invoke("stop_timer", timer), /"elapsedMs"/);
});

test("invalid timer names do not create timers", async (t: TestContext): Promise<void> => {
  const { invoke } = await toolFixture(t, { permissions });
  await invoke("start_timer", { name: "   " });
  await invoke("start_timer", {});
  assert.equal(await invoke("list_timers", {}), "[]");
});
