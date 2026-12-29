import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import {
  type AssistantMessage,
  fauxAssistantMessage,
  type TranscriptContext,
} from "@earendil-works/pi-ai";
import { MemoryStorage } from "@earendil-works/pi-durable";
import { ChatConversation } from "../src/chat/conversation.ts";
import { createSyntheticInput } from "../src/chat/synthetic-input.ts";
import { fauxModels } from "./faux-models.ts";

test("a compacted child recovers its authenticated launch assignment", {
  timeout: 5000,
}, async (t: TestContext): Promise<void> => {
  const { models, faux } = fauxModels();
  const conversation = await ChatConversation.open(new MemoryStorage(), models, {});
  const active = await conversation.activate();
  t.after((): Promise<void> => conversation.close());
  const child = await active.harness.createConversation(
    {
      ownership: { kind: "ownerless" },
      agent: { model: { provider: faux.provider.id, modelId: faux.getModel().id } },
    },
    ctx,
  );
  await child.configure({ compaction: { enabled: false, keepRecentTokens: 1 } }, ctx);
  let firstSeen = "";
  let recovered = "";
  faux.setResponses([
    (request: TranscriptContext): AssistantMessage => {
      firstSeen = JSON.stringify(request.messages);
      return fauxAssistantMessage("first answer");
    },
    fauxAssistantMessage("compact summary"),
    (request: TranscriptContext): AssistantMessage => {
      recovered = JSON.stringify(request.messages);
      return fauxAssistantMessage("second answer");
    },
  ]);
  const input = await child.submit(
    createSyntheticInput("sensitive child assignment", "root", "launch"),
    ctx,
  );
  await input.wait(ctx);
  await child.waitForIdle(ctx);
  assert.match(firstSeen, /sensitive child assignment/);
  const compaction = await child.compact(undefined, ctx);
  await active.harness.waitForTask(compaction, ctx);
  const next = await child.submit({ type: "input", content: "continue" }, ctx);
  await next.wait(ctx);
  await child.waitForIdle(ctx);
  assert.match(recovered, /sensitive child assignment/);
  assert.doesNotMatch(recovered, /durandal\.synthetic:/);
});
