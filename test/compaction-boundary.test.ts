import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { PromptRequest } from "@durandal/hooks/handlers";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import {
  type AssistantMessage,
  contentText,
  fauxAssistantMessage,
  type Message,
  type TranscriptContext,
} from "@earendil-works/pi-ai";
import { CompactionEntry, type HookApi, MemoryStorage } from "@earendil-works/pi-durable";
import { ChatConversation } from "../src/chat/conversation.ts";
import { TurnRunner } from "../src/chat/turn.ts";
import { fauxModels } from "./faux-models.ts";

test("Pi compaction runs the direct prompt hook and projects its summary as assistant evidence", {
  timeout: 5000,
}, async (t: TestContext): Promise<void> => {
  const { models, faux } = fauxModels();
  let directRequests = 0;
  const conversation = await ChatConversation.open(new MemoryStorage(), models, {
    permissions: { mode: "deny-all" },
    hooks: {
      prePrompt(request: PromptRequest, api: HookApi | undefined): void {
        if (request.purpose.kind !== "direct") return;
        assert.equal(api, undefined);
        directRequests++;
        for (const message of request.messages) {
          if (message.role === "user")
            message.content = contentText(message.content).replaceAll(
              "private-compaction-data",
              "[redacted]",
            );
        }
      },
    },
  });
  t.after((): Promise<void> => conversation.close());
  const runner = new TurnRunner(conversation);
  faux.setResponses([fauxAssistantMessage("first answer"), fauxAssistantMessage("second answer")]);
  await runner.run({ kind: "message", text: "private-compaction-data" });
  await runner.run({ kind: "message", text: "second input" });
  const { root, harness } = await conversation.activate();
  await root.configure({ compaction: { enabled: false, keepRecentTokens: 1 } }, ctx);
  const marker = "MODEL GENERATED SUMMARY";
  faux.appendResponses([
    (context: TranscriptContext): AssistantMessage => {
      assert.doesNotMatch(JSON.stringify(context.messages), /private-compaction-data/);
      assert.match(JSON.stringify(context.messages), /\[redacted\]/);
      return fauxAssistantMessage(marker);
    },
  ]);
  const task = await root.compact(undefined, ctx);
  await harness.waitForTask(task, ctx);
  assert.equal(directRequests, 1);
  assert.ok((await root.context(ctx)).entries.some(CompactionEntry.is));
  faux.appendResponses([
    ({ messages }: TranscriptContext): AssistantMessage => {
      const userMessages = messages.filter((message: Message): boolean => message.role === "user");
      const assistantMessages = messages.filter(
        (message: Message): boolean => message.role === "assistant",
      );
      assert.doesNotMatch(JSON.stringify(userMessages), new RegExp(marker));
      assert.match(JSON.stringify(assistantMessages), new RegExp(marker));
      return fauxAssistantMessage("third answer");
    },
  ]);
  await runner.run({ kind: "message", text: "third input" });
});
