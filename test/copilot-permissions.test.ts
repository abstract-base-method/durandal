import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import {
  type Credential,
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  InMemoryCredentialStore,
  type ProviderClassifier,
} from "@earendil-works/pi-ai";
import { githubCopilotProvider } from "@earendil-works/pi-ai/providers/github-copilot";
import { SessionStore } from "../src/chat/session-store.ts";
import { openChat } from "../src/chat.ts";
import { fauxUse } from "./faux-models.ts";
import { temporaryProject } from "./temporary-project.ts";

test("Copilot offers only eligible classifiers and executes with the selected classifier", async (t: TestContext): Promise<void> => {
  const credentials = new InMemoryCredentialStore();
  const provider = githubCopilotProvider();
  const models = createModels({ credentials });
  const faux = fauxProvider({ provider: provider.id, tokensPerSecond: 100000 });
  const reviewed: string[] = [];
  const classify: ProviderClassifier["classify"] = async (model) => {
    reviewed.push(model.id);
    const safe = { type: "bool", probability: 1 } as const;
    return {
      api: model.api,
      provider: model.provider,
      model: model.id,
      timestamp: Date.now(),
      stopReason: "stop",
      answers: {
        authorization: safe,
        relevance: safe,
        proportionality: safe,
        containment: safe,
        recoverability: safe,
        constraints: safe,
      },
    };
  };
  models.setProvider({ ...provider, streamSimple: faux.provider.streamSimple, classify });
  const project = await temporaryProject(t);
  const path = join(project, "note");
  const available = ["gpt-6-luna-decisions", "microsoft-decision-1"];
  const chatModel = provider.getModels()[0];
  assert.ok(chatModel);
  const options = {
    model: `${provider.id}/${chatModel.id}`,
    permissions: { mode: "intelligent" },
  } as const;
  for (const ids of [available, available.slice(0, 1), []]) {
    await credentials.modify(
      provider.id,
      async (): Promise<Credential> => ({
        type: "oauth",
        access: "test-only",
        refresh: "test-only",
        expires: Date.now() + 3600000,
        availableModelIds: [chatModel.id],
        availableClassifierModelIds: ids,
      }),
    );
    if (!ids.length) {
      const unavailable = await openChat(
        new SessionStore(`test-${ids.length}`, project),
        models,
        options,
      );
      assert.equal(unavailable.decisionModel, undefined);
      await unavailable.close();
      continue;
    }
    const chat = await openChat(new SessionStore(`test-${ids.length}`, project), models, options);
    t.after((): Promise<void> => chat.close());
    const choices: string[] = [];
    chat.decisionSelection.prompt = async (
      names: readonly string[],
    ): Promise<string | undefined> => {
      choices.push(...names);
      return names.at(-1);
    };
    faux.setResponses([
      fauxAssistantMessage(fauxUse("write_file", { path, content: "approved" }), {
        stopReason: "toolUse",
      }),
      fauxAssistantMessage("done"),
    ]);
    await chat.send("save note");
    assert.deepEqual(
      choices,
      ids.map((id: string): string => `github-copilot/${id}`),
    );
    assert.equal(chat.decisionModel, choices.at(-1));
    assert.equal(reviewed.at(-1), ids.at(-1));
    assert.equal(await readFile(path, "utf8"), "approved");
  }
});
