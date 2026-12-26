import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import {
  type AssistantMessage,
  contentText,
  fauxAssistantMessage,
  fauxToolCall,
  type TranscriptContext,
} from "@earendil-works/pi-ai";
import { MemoryStorage, type ToolHookCall } from "@earendil-works/pi-durable";
import { compile, obj, str } from "@earendil-works/pi-schema";
import type { Line, ToolLine } from "../src/chat/line.ts";
import { openChat } from "../src/chat.ts";
import { fauxModels } from "./faux-models.ts";
import { temporaryProject } from "./temporary-project.ts";

function edit(path: string, line: number, content: string): ReturnType<typeof fauxToolCall> {
  return fauxToolCall("write_content", { path, startLine: line, endLine: line, content });
}

test("a tool round finishes each call before the next, including after a failed edit", async (t: TestContext): Promise<void> => {
  const path = join(await temporaryProject(t), "notes");
  await writeFile(path, "first\nsecond\n");
  const { models, faux } = fauxModels();
  const events: string[] = [];
  const chat = await openChat(new MemoryStorage(), models, {
    permissions: { mode: "allow-all" },
    hooks: {
      preTool(call: ToolHookCall): undefined {
        events.push(`start ${call.name}`);
      },
      postTool(call: ToolHookCall): undefined {
        events.push(`end ${call.name}`);
      },
    },
  });
  t.after((): Promise<void> => chat.close());
  faux.setResponses([
    fauxAssistantMessage(
      [
        edit(path, 1, "ONE"),
        edit(path, 3, "invalid"),
        edit(path, 2, "TWO"),
        fauxToolCall("read_file", { path }),
      ],
      { stopReason: "toolUse" },
    ),
    fauxAssistantMessage("done"),
  ]);
  await chat.send("make both valid edits");
  const tools = (await chat.history()).filter(
    (line: Line): line is ToolLine => line.role === "tool",
  );
  assert.deepEqual(events, [
    "start write_content",
    "end write_content",
    "start write_content",
    "end write_content",
    "start write_content",
    "end write_content",
    "start read_file",
    "end read_file",
  ]);
  assert.deepEqual(
    tools.map((line: ToolLine): string => line.status),
    ["done", "error", "done", "done"],
  );
  assert.equal(tools.at(-1)?.text, "ONE\nTWO\n");
  assert.equal(await readFile(path, "utf8"), "ONE\nTWO\n");
});

test("concurrent agents keep both range edits to one file", {
  timeout: 5000,
}, async (t: TestContext): Promise<void> => {
  const path = join(await temporaryProject(t), "notes");
  await writeFile(path, "first\nsecond\n");
  const { models, faux } = fauxModels();
  const ready = Promise.withResolvers<void>();
  let count = 0;
  const chat = await openChat(new MemoryStorage(), models, {
    permissions: { mode: "allow-all" },
    hooks: {
      async preTool(call: ToolHookCall): Promise<undefined> {
        if (call.name !== "write_content") return;
        if (++count === 2) ready.resolve();
        await ready.promise;
      },
    },
  });
  t.after((): Promise<void> => chat.close());
  const launched = compile(obj({ id: str() }, { open: true }));
  const answers: string[] = [];
  function respond({ messages }: TranscriptContext): AssistantMessage {
    const user = messages.find(
      (message: (typeof messages)[number]): boolean => message.role === "user",
    );
    const task = user && contentText(user.content);
    const results: string[] = [];
    for (const message of messages) {
      if (message.role === "toolResult") results.push(contentText(message.content));
    }
    if (task === "team" && results.length === 2) {
      const waits = results.map((result: string): ReturnType<typeof fauxToolCall> => {
        const child: unknown = JSON.parse(result);
        assert.ok(launched.check(child));
        return fauxToolCall("subagent", { action: "wait", to: child.id });
      });
      return fauxAssistantMessage(waits, { stopReason: "toolUse" });
    }
    if (results.length) {
      if (task === "team") answers.push(...results.slice(2));
      return fauxAssistantMessage(`${task} finished`);
    }
    if (task === "team")
      return fauxAssistantMessage(
        [
          fauxToolCall("subagent", { action: "launch", task: "ONE" }),
          fauxToolCall("subagent", { action: "launch", task: "TWO" }),
        ],
        { stopReason: "toolUse" },
      );
    assert.ok(task === "ONE" || task === "TWO");
    return fauxAssistantMessage(edit(path, task === "ONE" ? 1 : 2, task), {
      stopReason: "toolUse",
    });
  }
  faux.setResponses(Array.from({ length: 7 }, (): typeof respond => respond));
  await chat.send("team");
  assert.equal(count, 2);
  assert.equal(answers.length, 2);
  assert.match(answers[0] ?? "", /ONE finished/);
  assert.match(answers[1] ?? "", /TWO finished/);
  assert.equal(await readFile(path, "utf8"), "ONE\nTWO\n");
});
