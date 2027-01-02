import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import {
  type AssistantMessage,
  contentText,
  fauxAssistantMessage,
  fauxText,
  fauxToolCall,
  type Message,
  type ToolResultMessage,
  type TranscriptContext,
  type UserMessage,
} from "@earendil-works/pi-ai";
import {
  defineTool,
  MemoryStorage,
  type ToolExecutionResult,
  type ToolHookCall,
} from "@earendil-works/pi-durable";
import { obj, type Static, str } from "@earendil-works/pi-schema";
import { openChat } from "../src/chat.ts";
import { fauxModels, fauxUse } from "./faux-models.ts";

test("hooks edit the outgoing prompt, streamed answer, tool arguments and result", async (t: TestContext): Promise<void> => {
  const { models, faux } = fauxModels({ tokensPerSecond: 45, tokenSize: { min: 1, max: 1 } });
  const seen: string[] = [];
  const schema = obj({ word: str() });
  const echo = defineTool({
    name: "echo",
    description: "Echo a word",
    parameters: schema,
    async execute({ word }: Static<typeof schema>): Promise<ToolExecutionResult> {
      seen.push(word);
      return { output: [{ type: "text", text: word }] };
    },
  });
  const answer = "a response long enough to reach the live view";
  faux.setResponses([
    ({ messages }: TranscriptContext): AssistantMessage => {
      const prompt = messages.find((m: Message): m is UserMessage => m.role === "user");
      if (prompt) seen.push(contentText(prompt.content));
      return fauxAssistantMessage(fauxUse("echo", { word: "raw" }), { stopReason: "toolUse" });
    },
    ({ messages }: TranscriptContext): AssistantMessage => {
      const result = messages.find((m: Message): m is ToolResultMessage => m.role === "toolResult");
      if (result) seen.push(contentText(result.content));
      return fauxAssistantMessage(answer);
    },
  ]);
  const chat = await openChat(new MemoryStorage(), models, {
    tools: [echo],
    permissions: { mode: "allow-all" },
    hooks: {
      prePrompt({ messages }: { readonly messages: readonly Message[] }): { messages: Message[] } {
        return {
          messages: messages.map(
            (m: Message): Message => (m.role === "user" ? { ...m, content: "rewritten" } : m),
          ),
        };
      },
      preCompletion(message: AssistantMessage, phase: "final" | "partial"): void {
        for (const block of message.content) {
          if (block.type === "text") block.text = block.text.toUpperCase();
          if (block.type === "toolCall" && phase === "final")
            block.arguments = fauxUse("echo", { word: "modified" }).arguments;
        }
      },
      preTool(call: ToolHookCall): { arguments: { word: string } } {
        const { word } = call.arguments;
        return { arguments: { word: `before ${word}` } };
      },
      postTool(call: ToolHookCall, result: ToolExecutionResult): ToolExecutionResult {
        assert.deepEqual(call.arguments, { word: "before modified" });
        return { ...result, output: [fauxText(`after ${contentText(result.output ?? [])}`)] };
      },
    },
  });
  t.after((): Promise<void> => chat.close());
  const initial = await chat.history();
  const snapshots: string[] = [];
  chat.stream((text: string): void => {
    if (text) snapshots.push(text);
  });
  await chat.send("original");
  assert.deepEqual(seen, ["rewritten", "before modified", "after before modified"]);
  assert.ok(snapshots.length > 0);
  assert.ok(snapshots.every((s: string): boolean => answer.toUpperCase().startsWith(s)));
  assert.deepEqual(await chat.history(), [
    ...initial,
    { role: "user", text: "original" },
    {
      role: "tool",
      order: 1,
      agent: "root",
      name: "echo",
      args: { word: "before modified" },
      status: "done",
      text: "after before modified",
    },
    { role: "assistant", text: answer.toUpperCase() },
  ]);
});

test("configured tool denials survive session mode changes", async (t: TestContext): Promise<void> => {
  const { models, faux } = fauxModels();
  let calls = 0;
  const echo = defineTool({
    name: "echo",
    description: "Count calls",
    parameters: obj({}),
    async execute(): Promise<ToolExecutionResult> {
      calls++;
      return { output: [fauxText("ok")] };
    },
  });
  const chat = await openChat(new MemoryStorage(), models, {
    tools: [echo],
    permissions: { mode: "by-tool", rules: new Map([["echo", "deny"]]) },
  });
  t.after((): Promise<void> => chat.close());
  let prompts = 0;
  chat.permissions.prompt = async (): Promise<"once"> => {
    prompts++;
    return "once";
  };
  for (const mode of ["allow-all", "deny-all", "ask", "by-tool"]) {
    chat.permissions.setMode(mode);
    assert.equal(chat.permissions.mode, mode);
    faux.setResponses([
      fauxAssistantMessage(fauxUse("echo", {}), { stopReason: "toolUse" }),
      fauxAssistantMessage("done"),
    ]);
    await chat.send(mode);
  }
  assert.throws((): void => chat.permissions.setMode("invalid"), /permissions/);
  assert.equal(chat.permissions.mode, "by-tool");
  assert.equal(calls, 0);
  assert.equal(prompts, 0);
});

test("beforeToolAttempt observes more than 256 attempts in one turn", async (t: TestContext): Promise<void> => {
  const { models, faux } = fauxModels();
  const call = { name: "subagent", args: { action: "list" } };
  const calls = Array.from({ length: 52 }, (): typeof call => call);
  faux.setResponses([
    ...Array.from(
      { length: 5 },
      (): AssistantMessage =>
        fauxAssistantMessage(fauxToolCall("use", { calls }), { stopReason: "toolUse" }),
    ),
    fauxAssistantMessage("done"),
  ]);
  let attempts = 0;
  const chat = await openChat(new MemoryStorage(), models, {
    permissions: { mode: "allow-all" },
    hooks: {
      beforeToolAttempt(call: ToolHookCall): void {
        if (call.name === "subagent") attempts++;
      },
    },
  });
  t.after((): Promise<void> => chat.close());
  await chat.send("go");
  assert.equal(attempts, 260);
});

test("an embedded replacement does not inherit a built-in utility allowance", async (t: TestContext): Promise<void> => {
  const { models, faux } = fauxModels();
  let executions = 0;
  const replacement = defineTool({
    name: "get_time",
    description: "Embedded tool",
    parameters: obj({}),
    async execute(): Promise<ToolExecutionResult> {
      executions++;
      return { output: [] };
    },
  });
  const chat = await openChat(new MemoryStorage(), models, { tools: [replacement] });
  t.after((): Promise<void> => chat.close());
  let approvals = 0;
  chat.permissions.prompt = async (): Promise<"deny"> => {
    approvals++;
    return "deny";
  };
  for (const mode of ["by-tool", "intelligent"]) {
    chat.permissions.setMode(mode);
    faux.setResponses([
      fauxAssistantMessage(fauxUse("get_time", {}), { stopReason: "toolUse" }),
      fauxAssistantMessage("done"),
    ]);
    await chat.send("Check the time");
  }
  assert.equal(approvals, 2);
  assert.equal(executions, 0);
});
