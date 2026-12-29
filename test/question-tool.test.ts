import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { Approval } from "@durandal/hooks/decision";
import type { Answer } from "@durandal/tools/answer";
import type { Question } from "@durandal/tools/question";
import { mockPromptTime, toolFixture } from "./tool-fixture.ts";

test("script questions wait indefinitely for answers or cancellation", {
  timeout: 5000,
}, async (t: TestContext): Promise<void> => {
  const { chat, request } = await toolFixture(t);
  mockPromptTime(t);
  let prompts = 0;
  chat.questions.prompt = async (): Promise<Answer[] | undefined> => {
    t.mock.timers.tick(600_000);
    return ++prompts === 1 ? [{ answer: true }] : undefined;
  };
  const result = await request("use", {
    code: `
      const args = { questions: [{ type: "boolean", question: "Ready?" }] };
      const first = await tools.question(args);
      const second = await tools.question(args);
      return [JSON.parse(first).answers[0].answer, JSON.parse(second).cancelled];`,
  });
  assert.equal(result, "[true,true]");
  assert.equal(prompts, 2);
});

test("aborting a script still interrupts an unanswered question", {
  timeout: 5000,
}, async (t: TestContext): Promise<void> => {
  const { chat, request } = await toolFixture(t);
  const waiting = Promise.withResolvers<void>();
  let aborted = false;
  chat.questions.prompt = async (
    _questions: readonly Question[],
    signal: AbortSignal | undefined,
  ): Promise<undefined> => {
    assert.ok(signal);
    waiting.resolve();
    await new Promise<void>((resolve: () => void): void => {
      signal.addEventListener("abort", resolve, { once: true });
    });
    aborted = true;
    return undefined;
  };
  const pending = request("use", {
    code: 'return await tools.question({questions:[{type:"text",question:"Name?"}]})',
  });
  await waiting.promise;
  const interrupted = assert.rejects(pending, /Response interrupted/);
  await chat.abort();
  await interrupted;
  assert.equal(aborted, true);
});

test("incomplete or mismatched responses never reach the model as answers", async (t: TestContext): Promise<void> => {
  const { chat, invoke } = await toolFixture(t, { permissions: { mode: "allow-all" } });
  const args = {
    questions: [
      { question: "Proceed?", type: "boolean" },
      { question: "Targets?", type: "multi-select", options: ["A", "B"] },
    ],
  };
  const sparse = new Array<Answer>(2);
  sparse[1] = { answer: ["A"] };
  for (const answers of [
    sparse,
    [{ answer: "true" }, { answer: ["B"] }],
    [{ answer: false }, { answer: ["C"] }],
    [{ answer: true }, { answer: ["A", "A"] }],
    [{ answer: true }, { answer: [] }],
  ]) {
    chat.questions.prompt = async (): Promise<Answer[]> => answers;
    assert.match(await invoke("question", args), /Invalid answer for question/);
  }
  chat.questions.prompt = async (): Promise<Answer[]> => [{ answer: false }];
  assert.match(await invoke("question", args), /one answer per question/);
  chat.questions.prompt = async (): Promise<Answer[]> => [
    { answer: false },
    { answer: [], other: "D" },
  ];
  assert.match(await invoke("question", args), /"other":"D"/);
});

test("a single choice must be a listed label or an explicit Other answer", async (t: TestContext): Promise<void> => {
  const { chat, invoke } = await toolFixture(t, { permissions: { mode: "allow-all" } });
  const question = { type: "multi-choice", question: "Format?", options: ["JSON", "CSV"] };
  const args = { questions: [question] };
  chat.questions.prompt = async (): Promise<Answer[]> => [{ answer: "plain" }];
  assert.match(await invoke("question", args), /Invalid answer/);
  chat.questions.prompt = async (): Promise<Answer[]> => [{ answer: "CSV" }];
  assert.deepEqual(JSON.parse(await invoke("question", args)), {
    answers: [{ type: question.type, question: question.question, answer: "CSV" }],
  });
  chat.questions.prompt = async (): Promise<Answer[]> => [{ other: "plain" }];
  assert.deepEqual(JSON.parse(await invoke("question", args)), {
    answers: [{ type: question.type, question: question.question, other: "plain" }],
  });
});

test("question accepts large batches without separate approval by default", async (t: TestContext): Promise<void> => {
  const { chat, invoke } = await toolFixture(t);
  const questions = Array.from(
    { length: 125 },
    (_: unknown, i: number): Question => ({
      type: "number",
      question: `Number ${i}?`,
    }),
  );
  questions.push({ type: "boolean", question: "Continue?" });
  chat.questions.prompt = async (items: readonly Question[]): Promise<Answer[]> => {
    assert.deepEqual(items, questions);
    return items.map(
      (item: Question, index: number): Answer => ({
        answer: item.type === "boolean" ? false : index,
      }),
    );
  };
  const result = await invoke("question", { questions });
  assert.deepEqual(JSON.parse(result), {
    answers: questions.map((q: Question, i: number): Question & Answer => ({
      ...q,
      answer: q.type === "boolean" ? false : i,
    })),
  });
  chat.questions.prompt = async (): Promise<undefined> => undefined;
  assert.equal(
    await invoke("question", {
      questions: [{ question: "Pick", type: "multi-choice", options: ["A", "B"] }],
    }),
    '{"cancelled":true}',
  );
});

test("question permissions gate the entire batch and malformed choices never reach the user", async (t: TestContext): Promise<void> => {
  const { chat, invoke } = await toolFixture(t, { permissions: { mode: "ask" } });
  const questions = [
    { question: "Pick", type: "multi-select", options: ["A", "B"] },
    { question: "Explain", type: "text" },
  ];
  let calls = 0;
  chat.questions.prompt = async (): Promise<Answer[]> => {
    calls++;
    return [{ answer: ["A"], other: "C" }, { other: "Later" }];
  };
  assert.match(await invoke("question", { questions }), /denied/);
  let approvals = 0;
  chat.permissions.prompt = async (): Promise<Approval> => {
    approvals++;
    return "session-tool";
  };
  const result = await invoke("question", { questions });
  assert.deepEqual(JSON.parse(result), {
    answers: [
      { question: "Pick", type: "multi-select", answer: ["A"], other: "C" },
      { ...questions[1], other: "Later" },
    ],
  });
  assert.equal(calls, 1);
  assert.equal(approvals, 1);
  await invoke("question", { questions: [] });
  await invoke("question", { questions: [{ type: "multi-choice", question: "Pick" }] });
  await invoke("question", {
    questions: [{ type: "multi-select", question: "Pick", options: ["Red", " red "] }],
  });
  assert.equal(calls, 1);
});
