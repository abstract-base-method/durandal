import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { Answer } from "@durandal/tools/answer";
import type { Question } from "@durandal/tools/question";
import {
  type AssistantMessage,
  contentText,
  fauxAssistantMessage,
  type TranscriptContext,
} from "@earendil-works/pi-ai";
import { MemoryStorage } from "@earendil-works/pi-durable";
import { stripTerminalSequences, TuiAltScreen } from "@earendil-works/pi-tui";
import { openChat } from "../src/chat.ts";
import { requestAnswers } from "../src/ui/questions/request-answers.ts";
import { fauxModels, fauxUse } from "./faux-models.ts";
import { VirtualTerminal } from "./virtual-terminal.ts";

const batch: Question[] = [
  { type: "text", question: "Project name?" },
  { type: "number", question: "Budget?" },
  { type: "boolean", question: "Create tests?" },
  { type: "multi-choice", question: "Which format?", options: ["JSON", "CSV"] },
  { type: "multi-select", question: "Which targets?", options: ["Linux", "macOS", "Windows"] },
];

test("multiple question calls in one turn reach the terminal sequentially", async (t: TestContext): Promise<void> => {
  const { tui, key, frame, type } = setup(t);
  const { models, faux } = fauxModels();
  const chat = await openChat(new MemoryStorage(), models, { permissions: { mode: "allow-all" } });
  t.after((): Promise<void> => chat.close());
  const results: string[] = [];
  faux.appendResponses([
    fauxAssistantMessage(
      [
        fauxUse("question", { questions: [{ type: "boolean", question: "Publish?" }] }),
        fauxUse("question", { questions: [{ type: "text", question: "Project name?" }] }),
      ],
      { stopReason: "toolUse" },
    ),
    ({ messages }: TranscriptContext): AssistantMessage => {
      for (const message of messages) {
        if (message.role === "toolResult") results.push(contentText(message.content));
      }
      return fauxAssistantMessage("done");
    },
  ]);
  const screens: string[] = [];
  chat.questions.prompt = (
    questions: readonly Question[],
    signal?: AbortSignal,
  ): Promise<Answer[] | undefined> => {
    const answers = requestAnswers(tui, questions, signal);
    screens.push(frame());
    if (screens.length === 1) key("\r");
    else type("Atlas\r");
    return answers;
  };
  await chat.send("Ask for details");
  assert.match(screens[0] ?? "", /Publish\?/);
  assert.match(screens[1] ?? "", /Project name\?/);
  assert.ok(!tui.hasOverlay());
  assert.deepEqual(
    results.map((text: string): unknown => JSON.parse(text)),
    [
      { answers: [{ question: "Publish?", type: "boolean", answer: true }] },
      { answers: [{ question: "Project name?", type: "text", answer: "Atlas" }] },
    ],
  );
});

function setup(t: TestContext): {
  tui: TuiAltScreen;
  frame: () => string;
  type: (value: string) => void;
  key: (data: string) => void;
} {
  const terminal = new VirtualTerminal();
  const tui = new TuiAltScreen(terminal);
  tui.start();
  t.after((): void => tui.stop({ preserveScreen: true }));
  function frame(): string {
    tui.renderNow();
    return tui.getScreenLines().map(stripTerminalSequences).join("\n");
  }
  function type(value: string): void {
    for (const char of value) terminal.input(char);
  }
  return { tui, frame, type, key: terminal.input };
}

test("the question dialog validates and returns all five answer types in order", async (t: TestContext): Promise<void> => {
  const { tui, frame, type, key } = setup(t);
  const result = requestAnswers(tui, batch);
  assert.match(frame(), /Question 1 of 5/);
  type("Atlas\r");
  assert.match(frame(), /Budget/);
  type("x\r");
  assert.match(frame(), /finite number/);
  key("\x7f");
  type("-4.25\r");
  assert.match(frame(), /Yes/);
  key("\x1b[B");
  key("\r");
  assert.match(frame(), /CSV/);
  key("\x1b[B");
  key("\r");
  key("\r");
  assert.match(frame(), /at least one/);
  key(" ");
  key("\x1b[B");
  key(" ");
  assert.match(frame(), /\[x\] macOS/);
  key("\r");
  assert.deepEqual(await result, [
    { answer: "Atlas" },
    { answer: -4.25 },
    { answer: false },
    { answer: "CSV" },
    { answer: ["Linux", "macOS"] },
  ]);
  assert.ok(!tui.hasOverlay());
});

test("Other accepts free text on every type and combines with selected options", async (t: TestContext): Promise<void> => {
  const { tui, frame, type, key } = setup(t);
  const result = requestAnswers(tui, batch);
  for (const item of batch) {
    assert.match(frame(), /Other/);
    if (item.type === "multi-select") key(" ");
    if (item.type === "boolean") {
      key("\x1b[A");
      key("\r");
    } else key("\t");
    key("\r");
    assert.match(frame(), /Enter an answer/);
    type("custom response\r");
  }
  assert.deepEqual(await result, [
    { other: "custom response" },
    { other: "custom response" },
    { other: "custom response" },
    { other: "custom response" },
    { answer: ["Linux"], other: "custom response" },
  ]);
});

test("cancelling or aborting a batch clears the overlay without sending partial answers", async (t: TestContext): Promise<void> => {
  const { tui, type, key } = setup(t);
  const result = requestAnswers(tui, batch);
  type("private draft\r");
  key("\x1b");
  assert.equal(await result, undefined);
  assert.ok(!tui.hasOverlay());
  const controller = new AbortController();
  const aborted = requestAnswers(tui, batch, controller.signal);
  controller.abort();
  assert.equal(await aborted, undefined);
  assert.ok(!tui.hasOverlay());
});

test("long option lists scroll to the focused choice", async (t: TestContext): Promise<void> => {
  const { tui, frame, key } = setup(t);
  const options = Array.from({ length: 80 }, (_: unknown, i: number): string => `Option ${i}`);
  const result = requestAnswers(tui, [{ type: "multi-choice", question: "Which?", options }]);
  assert.match(frame(), /Option 0/);
  key("\x1b[A");
  key("\x1b[A");
  assert.match(frame(), /Option 79/);
  key("\r");
  assert.deepEqual(await result, [{ answer: "Option 79" }]);
});

test("question text and selectable answers visibly escape misleading characters", async (t: TestContext): Promise<void> => {
  const { tui, frame, key } = setup(t);
  const option = "Approve\u200bchange\nnext\u001b[2J";
  const result = requestAnswers(tui, [
    {
      type: "multi-choice",
      question: "Confirm\u202esetting?",
      options: [option, "Approve\\u200bchange"],
    },
  ]);
  const screen = frame();
  assert.ok(screen.includes("Confirm\\u202esetting?"));
  assert.ok(screen.includes("Approve\\\\u200bchange"));
  assert.ok(screen.includes("Approve\\u200bchange\\u000anext\\u001b[2J"));
  key("\r");
  assert.deepEqual(await result, [{ answer: option }]);
});
