import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { PromptRequest } from "@durandal/hooks/handlers";
import {
  type AssistantMessage,
  type FauxResponseFactory,
  fauxAssistantMessage,
  type TranscriptContext,
} from "@earendil-works/pi-ai";
import { type HookApi, MemoryStorage } from "@earendil-works/pi-durable";
import { openChat } from "../src/chat.ts";
import { fauxModels } from "./faux-models.ts";

test("session and goal labels pass through the direct model redaction hook", async (t: TestContext): Promise<void> => {
  const { models, faux } = fauxModels();
  let directRequests = 0;
  const chat = await openChat(new MemoryStorage(), models, {
    hooks: {
      prePrompt(request: PromptRequest, api: HookApi | undefined): void {
        if (request.purpose.kind !== "direct") return;
        assert.equal(api, undefined);
        directRequests++;
        for (const message of request.messages) {
          if (message.role === "user" && typeof message.content === "string")
            message.content = message.content.replaceAll("PRIVATE_LABEL", "[redacted]");
        }
      },
    },
  });
  t.after((): Promise<void> => chat.close());
  const inspect = ({ messages }: TranscriptContext): AssistantMessage => {
    assert.doesNotMatch(JSON.stringify(messages), /PRIVATE_LABEL/);
    assert.match(JSON.stringify(messages), /\[redacted\]/);
    return fauxAssistantMessage("Redacted title");
  };
  faux.setResponses([inspect, inspect]);
  const { signal } = new AbortController();
  assert.equal(
    await chat.requestTitle([{ role: "user", text: "PRIVATE_LABEL" }], signal),
    "Redacted title",
  );
  assert.equal(await chat.requestGoalSummary("PRIVATE_LABEL", signal), "Redacted title");
  assert.equal(directRequests, 2);
});

test("an idle label delayed into the next turn does not consume that turn's model budget", {
  timeout: 5000,
}, async (t: TestContext): Promise<void> => {
  const { models, faux } = fauxModels();
  const labelReady = Promise.withResolvers<void>();
  const generationReady = Promise.withResolvers<void>();
  const releaseLabel = Promise.withResolvers<void>();
  const releaseGeneration = Promise.withResolvers<void>();
  const chat = await openChat(new MemoryStorage(), models, {
    maxConcurrentCompletions: 1,
    turnBudget: { modelAttempts: 1 },
    hooks: {
      async prePrompt(request: PromptRequest): Promise<void> {
        if (request.purpose.kind === "direct") {
          labelReady.resolve();
          await releaseLabel.promise;
        } else if (request.purpose.kind === "generation") {
          generationReady.resolve();
          await releaseGeneration.promise;
        }
      },
    },
  });
  t.after(async (): Promise<void> => {
    releaseLabel.resolve();
    releaseGeneration.resolve();
    await chat.close();
  });
  faux.setResponses([fauxAssistantMessage("Delayed label"), fauxAssistantMessage("Turn answer")]);
  const title = chat.requestTitle(
    [{ role: "user", text: "Earlier work" }],
    new AbortController().signal,
  );
  await labelReady.promise;
  const sending = chat.send("Current work");
  await generationReady.promise;
  releaseLabel.resolve();
  assert.equal(await title, "Delayed label");
  releaseGeneration.resolve();
  await sending;
  assert.equal((await chat.history()).at(-1)?.text, "Turn answer");
});

test("a host callback error after submission stops durable work before allowing the next turn", {
  timeout: 5000,
}, async (t: TestContext): Promise<void> => {
  const { models, faux } = fauxModels();
  const chat = await openChat(new MemoryStorage(), models);
  t.after((): Promise<void> => chat.close());
  const blocked: FauxResponseFactory = (_context, options) => {
    const response = Promise.withResolvers<AssistantMessage>();
    const signal = options?.signal;
    if (!signal || signal.aborted) response.reject(new Error("Interrupted"));
    else
      signal.addEventListener("abort", (): void => response.reject(signal.reason), { once: true });
    return response.promise;
  };
  faux.setResponses([blocked]);
  const stop = chat.onToolsChanged((): void => {
    throw new Error("timeline callback failed");
  });
  await assert.rejects(chat.goal("Start work"), /timeline callback failed/);
  stop();
  faux.setResponses([fauxAssistantMessage("recovered")]);
  await chat.send("Next turn");
  assert.equal((await chat.history()).at(-1)?.text, "recovered");
});
