import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import {
  type AssistantMessage,
  type FauxResponseFactory,
  fauxAssistantMessage,
} from "@earendil-works/pi-ai";
import { MemoryStorage } from "@earendil-works/pi-durable";
import type { Line } from "../src/chat/line.ts";
import { openChat } from "../src/chat.ts";
import { fauxModels } from "./faux-models.ts";

test("goal reviews inherit effort, evidence and instructions, and only gaps continue the chat", {
  timeout: 5000,
}, async (t: TestContext): Promise<void> => {
  const { models, faux } = fauxModels({
    models: [
      { id: "initial", reasoning: true },
      { id: "next", reasoning: true },
    ],
  });
  const chat = await openChat(new MemoryStorage(), models, { maxConcurrentCompletions: 1 });
  t.after((): Promise<void> => chat.close());
  await chat.setEffort("high");
  const calls: string[] = [];
  const prompts: string[] = [];
  function respond(text: string): FauxResponseFactory {
    const reply: FauxResponseFactory = async (context, options, _state, model) => {
      calls.push(`${model.id} ${options?.reasoning} ${chat.reviewing}`);
      prompts.push(JSON.stringify(context.messages));
      if (calls.length === 1) {
        await chat.selectModel(`${faux.provider.id}/next`);
        await chat.setEffort("low");
      }
      return fauxAssistantMessage(text);
    };
    return reply;
  }
  faux.setResponses([
    respond("Changed the file."),
    respond('{"status":"continue","delta":"The change is ready. Run checks."}'),
    respond("Checks passed."),
    respond('{"status":"complete"}'),
    respond("Normal reply"),
  ]);
  await chat.goal("Make a change and check it");
  assert.deepEqual(calls, [
    "initial high false",
    "initial high true",
    "next low false",
    "next low true",
  ]);
  assert.match(prompts[1] ?? "", /AGENTS.md/);
  assert.match(prompts[1] ?? "", /Changed the file/);
  assert.match(prompts[1] ?? "", /Make a change and check it/);
  assert.match(prompts[2] ?? "", /Run checks/);
  assert.doesNotMatch(prompts[2] ?? "", /You are the goal reviewer/);
  assert.equal((await chat.agents("root")).nodes.length, 3);
  const lines = await chat.history();
  assert.equal(lines.at(-1)?.text, "Checks passed.");
  assert.equal(lines.at(-2)?.role, "agent");
  assert.equal(lines.at(-2)?.text, "The change is ready. Run checks.");
  await chat.send("ordinary turn");
  assert.equal(faux.state.callCount, 5);
});

test("failed, blocked and malformed reviews stop without forwarding the response", async (t: TestContext): Promise<void> => {
  const { models, faux } = fauxModels();
  const chat = await openChat(new MemoryStorage(), models);
  t.after((): Promise<void> => chat.close());
  faux.setResponses([
    fauxAssistantMessage("first"),
    fauxAssistantMessage("bad review"),
    fauxAssistantMessage("second"),
    fauxAssistantMessage('{"status":"blocked","reason":"Need input"}'),
    fauxAssistantMessage("third"),
    fauxAssistantMessage("", { stopReason: "error", errorMessage: "review error" }),
    fauxAssistantMessage("recovered"),
  ]);
  await assert.rejects(chat.goal("  "), /followed by/);
  await assert.rejects(chat.goal("a"), /Invalid goal review/);
  await assert.rejects(chat.goal("b"), /Need input/);
  await assert.rejects(chat.goal("c"), /review error/);
  await chat.send("next");
  assert.equal((await chat.history()).at(-1)?.text, "recovered");
  assert.equal(faux.state.callCount, 7);
});

test("interrupting a reviewer stops the goal and applies the queued model", {
  timeout: 5000,
}, async (t: TestContext): Promise<void> => {
  const { models, faux } = fauxModels({
    models: [{ id: "one" }, { id: "two" }],
    tokensPerSecond: 50,
    tokenSize: { min: 1, max: 1 },
  });
  const chat = await openChat(new MemoryStorage(), models);
  t.after((): Promise<void> => chat.close());
  const reviewing = Promise.withResolvers<void>();
  faux.setResponses([
    fauxAssistantMessage("ok"),
    (): AssistantMessage => {
      reviewing.resolve();
      return fauxAssistantMessage("Long review ".repeat(100));
    },
    fauxAssistantMessage("next"),
  ]);
  const stopped = assert.rejects(chat.goal("go"), /interrupted/);
  await reviewing.promise;
  const next = `${faux.provider.id}/two`;
  await chat.selectModel(next);
  assert.equal(chat.model, `${faux.provider.id}/one`);
  assert.deepEqual(chat.queued, { name: next, effort: "off" });
  await chat.abort();
  await stopped;
  assert.equal(chat.model, next);
  assert.equal(chat.queued, undefined);
  assert.equal(chat.reviewing, false);
  await chat.send("resume");
  assert.equal((await chat.history()).at(-1)?.text, "next");
});

test("steering joins the live worker and supersedes a stale blocked review", {
  timeout: 5000,
}, async (t: TestContext): Promise<void> => {
  const { models, faux } = fauxModels();
  const chat = await openChat(new MemoryStorage(), models);
  t.after((): Promise<void> => chat.close());
  const calls: string[] = [];
  const respond = (text: string): FauxResponseFactory => {
    const reply: FauxResponseFactory = (context) => {
      calls.push(`${chat.reviewing} ${JSON.stringify(context.messages)}`);
      if (calls.length === 3) assert.ok(chat.steer("Use the sample data"));
      return fauxAssistantMessage(text);
    };
    return reply;
  };
  faux.setResponses([
    respond("First pass"),
    respond("Which data?"),
    respond('{"status":"blocked","reason":"Missing data"}'),
    respond("Updated"),
    respond('{"status":"complete"}'),
  ]);
  assert.equal(chat.steer("not active"), false);
  const goal = chat.goal("Build a report");
  assert.ok(chat.steer("Include totals"));
  await goal;
  assert.equal(chat.steer("already done"), false);
  assert.equal(calls.length, 5);
  assert.match(calls[1] ?? "", /^false .*Include totals/);
  assert.match(calls[2] ?? "", /^true .*Include totals/);
  assert.match(calls[3] ?? "", /^false .*Use the sample data/);
  assert.match(calls[4] ?? "", /^true .*Include totals.*Use the sample data.*Updated/);
  const history = await chat.history();
  assert.deepEqual(
    history.filter((line: Line): boolean => line.role === "user"),
    [
      { role: "user", text: "Build a report", goal: "start" },
      { role: "user", text: "Include totals", goal: "steer" },
      { role: "user", text: "Use the sample data", goal: "steer" },
    ],
  );
});

test("a failed goal doesn't deliver queued steering on the next ordinary turn", async (t: TestContext): Promise<void> => {
  const { models, faux } = fauxModels();
  const chat = await openChat(new MemoryStorage(), models);
  t.after((): Promise<void> => chat.close());
  faux.setResponses([
    fauxAssistantMessage("", { stopReason: "error", errorMessage: "worker failed" }),
    fauxAssistantMessage("ordinary reply"),
  ]);
  const goal = chat.goal("Try this");
  assert.ok(chat.steer("held"));
  await assert.rejects(goal, /worker failed/);
  await chat.send("another task");
  assert.doesNotMatch(JSON.stringify(await chat.history()), /held/);
  assert.equal(faux.state.callCount, 2);
});
