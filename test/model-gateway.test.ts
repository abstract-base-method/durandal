import assert from "node:assert/strict";
import { test } from "node:test";
import type { AssistantMessage, Message, TranscriptContext } from "@earendil-works/pi-ai";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import type { HookApi } from "@earendil-works/pi-durable";
import {
  createModelGateway,
  permissionReviewContext,
  ReviewPromptChanged,
} from "../src/chat/model-gateway.ts";
import { requestLabel } from "../src/chat/session-title.ts";
import type { PromptRequest } from "../src/hooks/handlers.ts";
import { fauxModels, withClassifier } from "./faux-models.ts";

test("direct completion hooks receive normalized messages and never reinsert shorthand context", async (): Promise<void> => {
  const { models, faux } = fauxModels();
  let seenPurpose = "";
  let apiWasUndefined = false;
  let providerMessages: readonly Message[] = [];
  faux.setResponses([
    (context: TranscriptContext): AssistantMessage => {
      providerMessages = context.messages;
      return fauxAssistantMessage("answer");
    },
  ]);
  const gateway = createModelGateway(models, {
    prePrompt(request: PromptRequest, api: HookApi | undefined): { messages: Message[] } {
      seenPurpose = request.purpose.kind;
      apiWasUndefined = api === undefined;
      return {
        messages: request.messages.filter((message: Message): boolean => message.role === "user"),
      };
    },
    preCompletion(message: AssistantMessage, phase: "partial" | "final"): void {
      assert.equal(phase, "final");
      const text = message.content.find(
        (part: AssistantMessage["content"][number]): boolean => part.type === "text",
      );
      if (text?.type === "text") text.text = "edited answer";
    },
  });
  const result = await gateway.completeSimple(faux.getModel(), {
    systemPrompt: "private setup",
    messages: [{ role: "user", content: "question", timestamp: Date.now() }],
  });
  assert.equal(seenPurpose, "direct");
  assert.equal(apiWasUndefined, true);
  assert.deepEqual(
    providerMessages.map((message: Message): string => message.role),
    ["user"],
  );
  assert.equal(result.content[0]?.type === "text" ? result.content[0].text : "", "edited answer");
});

test("session title requests pass through the direct model gateway", async (): Promise<void> => {
  const { models, faux } = fauxModels();
  let purpose = "";
  faux.setResponses([fauxAssistantMessage("Short title")]);
  const gateway = createModelGateway(models, {
    prePrompt(request: PromptRequest): undefined {
      purpose = request.purpose.kind;
      return undefined;
    },
  });
  const title = await requestLabel(
    gateway,
    { provider: faux.provider.id, modelId: faux.getModel().id },
    { kind: "goal", text: "Summarize this" },
    new AbortController().signal,
  );
  assert.equal(title, "Short title");
  assert.equal(purpose, "direct");
});

test("permission review declines when a native classifier prompt is changed", async (): Promise<void> => {
  const { models, faux } = fauxModels();
  let providerCalls = 0;
  models.setProvider(
    withClassifier(faux, async (): Promise<Record<string, never>> => {
      providerCalls++;
      return {};
    }),
  );
  const gateway = createModelGateway(models, {
    prePrompt(request: PromptRequest): undefined {
      const message = request.messages.find((item: Message): boolean => item.role === "user");
      if (message?.role === "user") message.content = "changed evidence";
      return undefined;
    },
  });
  const model = models.getModelOfType("classifier", faux.provider.id, "decision");
  assert.ok(model);
  await assert.rejects(
    gateway.classify(model, {
      state: { userRequests: ["read note"] },
      questions: {
        intent: { type: "bool", instructions: "Aligned?", criteria: { true: "yes", false: "no" } },
      },
    }),
    ReviewPromptChanged,
  );
  assert.equal(providerCalls, 0);
});

test("permission review declines when ChatGPT prompt or completion hooks change", async (): Promise<void> => {
  const { models, faux } = fauxModels();
  let providerCalls = 0;
  faux.setResponses([
    (): AssistantMessage => {
      providerCalls++;
      return fauxAssistantMessage("{}");
    },
  ]);
  const gateway = createModelGateway(models, {
    prePrompt(request: PromptRequest): undefined {
      const message = request.messages.find((item: Message): boolean => item.role === "user");
      if (message?.role === "user") message.content = "changed evidence";
      return undefined;
    },
  });
  const context = permissionReviewContext({
    systemPrompt: "Review",
    messages: [{ role: "user", content: "exact evidence", timestamp: Date.now() }],
  });
  await assert.rejects(gateway.completeSimple(faux.getModel(), context), ReviewPromptChanged);
  assert.equal(providerCalls, 0);
});

test("permission review declines when the final response hook changes the verdict", async (): Promise<void> => {
  const { models, faux } = fauxModels();
  faux.setResponses([fauxAssistantMessage('{"security":1}')]);
  const gateway = createModelGateway(models, {
    preCompletion(message: AssistantMessage): void {
      const text = message.content.find(
        (part: AssistantMessage["content"][number]): boolean => part.type === "text",
      );
      if (text?.type === "text") text.text = "{}";
    },
  });
  const context = permissionReviewContext({
    systemPrompt: "Review",
    messages: [{ role: "user", content: "exact evidence", timestamp: Date.now() }],
  });
  await assert.rejects(gateway.completeSimple(faux.getModel(), context), ReviewPromptChanged);
});
