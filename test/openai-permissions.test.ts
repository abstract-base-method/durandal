import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import {
  type Credential,
  type FauxProviderHandle,
  fauxAssistantMessage,
  fauxProvider,
  InMemoryCredentialStore,
  type Provider,
} from "@earendil-works/pi-ai";
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import type { Chat } from "../src/chat/session.ts";
import { SessionStore } from "../src/chat/session-store.ts";
import { openChat } from "../src/chat.ts";
import { fauxUse } from "./faux-models.ts";
import { temporaryProject } from "./temporary-project.ts";

const signIn: Credential = {
  type: "oauth",
  access: "test-only",
  refresh: "test-only",
  expires: Date.now() + 3600000,
};

// Exercise Pi's OpenAI catalog, auth filtering, request serialization and response parsing.
// Only the main chat and HTTP transport are simulated.
async function fixture(
  t: TestContext,
  credential: Credential,
  fetch: typeof globalThis.fetch,
  decisionModel?: string,
  mode: "ask" | "intelligent" = "intelligent",
): Promise<{
  chat: Chat;
  credentials: InMemoryCredentialStore;
  write(text: string): Promise<void>;
  path: string;
}> {
  t.mock.method(globalThis, "fetch", fetch);
  const credentials = new InMemoryCredentialStore();
  await credentials.modify("openai", async (): Promise<Credential> => credential);
  const models = await ModelRuntime.create({
    credentials,
    modelsPath: null,
    refreshOnCreate: false,
  });
  t.after(async (): Promise<void> => {
    await models.dispose();
  });
  const provider = openaiProvider();
  const classify = provider.classify;
  assert.ok(classify);
  const faux: FauxProviderHandle = fauxProvider({
    provider: "openai",
    models: [{ id: "gpt-4.1-mini" }],
    tokensPerSecond: 100000,
  });
  const streamSimple: Provider<"openai-responses">["streamSimple"] = (model, context, options) =>
    model.id === "gpt-4.1-mini"
      ? faux.provider.streamSimple(model, context, options)
      : provider.streamSimple(model, context, { ...options, fetch, maxRetries: 0 });
  const decide: NonNullable<Provider["classify"]> = (model, context, options) =>
    classify(model, context, { ...options, fetch, maxRetries: 0 });
  models.registerNativeProvider({ ...provider, streamSimple, classify: decide });
  const project = await temporaryProject(t);
  const chat = await openChat(new SessionStore("test", project), models, {
    model: "openai/gpt-4.1-mini",
    decisionModel,
    permissions: { mode },
  });
  t.after((): Promise<void> => chat.close());
  const path = join(project, "note");
  return {
    chat,
    credentials,
    path,
    async write(text: string): Promise<void> {
      faux.setResponses([
        fauxAssistantMessage(fauxUse("write_file", { path, content: text }), {
          stopReason: "toolUse",
        }),
        fauxAssistantMessage("done"),
      ]);
      await chat.send(`Save ${text}`);
    },
  };
}

function decisions(): Response {
  const answers = [
    "authorization",
    "relevance",
    "proportionality",
    "containment",
    "recoverability",
    "constraints",
  ].map((name: string): { name: string; type: string; probability: number } => ({
    name,
    type: "predicate",
    probability: 0.99,
  }));
  return Response.json({ answers });
}

function catalog(): Response {
  return Response.json({
    models: [
      { slug: "gpt-6-luna", visibility: "list" },
      { slug: "gpt-5.5", visibility: "hide" },
      { slug: "unknown", visibility: "list" },
      { slug: "gpt-5.4-mini", visibility: "list" },
    ],
  });
}

function review(text: string): Response {
  const item = {
    id: "msg_test",
    type: "message",
    role: "assistant",
    content: [{ type: "output_text", text }],
  };
  const done = { type: "response.output_item.done", output_index: 0, item };
  const completed = {
    type: "response.completed",
    response: { status: "completed", output: [item] },
  };
  return new Response(`data: ${JSON.stringify(done)}\n\ndata: ${JSON.stringify(completed)}\n\n`, {
    headers: { "content-type": "text/event-stream" },
  });
}

test("ChatGPT reviews use the selected subscription model even with an environment key", async (t: TestContext): Promise<void> => {
  const env = process.env;
  t.after((): void => {
    process.env = env;
  });
  process.env = { ...env, OPENAI_API_KEY: "sk-never-use" };
  const requests: Request[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    requests.push(request);
    if (request.url.endsWith("/models")) return catalog();
    return review(
      JSON.stringify({
        authorization: 0.99,
        proportionality: 1,
        recoverability: 1,
        constraints: 1,
        containment: 1,
        relevance: requests.length === 2 ? 0.95 : 0.94,
      }),
    );
  };
  const { chat, write, path } = await fixture(t, signIn, fetch, undefined, "ask");
  assert.equal(requests.length, 0);
  chat.permissions.setMode("intelligent");
  const choices: (readonly string[])[] = [];
  chat.decisionSelection.prompt = async (
    names: readonly string[],
    source: string,
  ): Promise<string | undefined> => {
    assert.equal(source, "ChatGPT subscription");
    choices.push(names);
    return names[1];
  };
  await Promise.all([chat.decisionSelection.ensure(), chat.decisionSelection.ensure()]);
  assert.deepEqual(choices, [["openai/gpt-6-luna", "openai/gpt-5.4-mini"]]);
  assert.equal(chat.decisionModel, "openai/gpt-5.4-mini");
  assert.equal(chat.decisionSelection.source, "ChatGPT subscription");
  let prompts = 0;
  chat.permissions.prompt = async (): Promise<"deny"> => {
    prompts++;
    return "deny";
  };
  await write("first");
  assert.equal(prompts, 0);
  await write("second");
  assert.equal(prompts, 1);
  assert.equal(await readFile(path, "utf8"), "first");
  assert.deepEqual(
    requests.map((request: Request): string => request.url),
    [
      "https://api.openai.com/v1/models",
      "https://api.openai.com/v1/responses",
      "https://api.openai.com/v1/responses",
    ],
  );
  for (const request of requests)
    assert.equal(request.headers.get("authorization"), "Bearer test-only");
  const body = await requests[1]?.text();
  assert.ok(body);
  assert.match(body, /"model":\s*"gpt-5.4-mini"/);
  assert.match(body, /"stream":\s*true/);
  assert.match(body, /"store":\s*false/);
  assert.doesNotMatch(body, /"tools":/);
  assert.match(body, /Save first/);
  assert.match(body, /write_file/);
  assert.equal(choices.length, 1);
});

test("explicit OpenAI model skips selection and uses the native Decisions API", async (t: TestContext): Promise<void> => {
  const requests: Request[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    requests.push(new Request(input, init));
    return decisions();
  };
  const { chat, write, path } = await fixture(
    t,
    { type: "api_key", key: "sk-test-only" },
    fetch,
    "openai/gpt-6-luna",
  );
  assert.equal(chat.decisionModel, "openai/gpt-6-luna");
  assert.equal(chat.decisionSelection.source, "OpenAI Decisions · API key");
  await write("first");
  assert.equal(requests[0]?.url, "https://api.openai.com/v1/decisions");
  assert.equal(await readFile(path, "utf8"), "first");
});

test("ChatGPT sign-in alone supports a configured reviewer and blocks invalid output without a prompt", async (t: TestContext): Promise<void> => {
  const env = process.env;
  t.after((): void => {
    process.env = env;
  });
  process.env = { ...env, OPENAI_API_KEY: "" };
  let calls = 0;
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.url.endsWith("/models")) return catalog();
    assert.equal(request.url, "https://api.openai.com/v1/responses");
    return review(
      ++calls === 1
        ? '{"authorization":1,"relevance":1,"proportionality":1,"containment":1,"recoverability":1,"constraints":1}'
        : '{"security":1,"stability":1}',
    );
  };
  const { chat, path, write } = await fixture(t, signIn, fetch, "openai/gpt-6-luna");
  assert.equal(chat.decisionModel, "openai/gpt-6-luna");
  await write("first");
  await write("second");
  assert.equal(await readFile(path, "utf8"), "first");
});

test("a lost subscription cannot switch a review to API billing", async (t: TestContext): Promise<void> => {
  let calls = 0;
  const fetch: typeof globalThis.fetch = async () => {
    calls++;
    return catalog();
  };
  const { credentials, write, path } = await fixture(t, signIn, fetch, "gpt-6-luna");
  await credentials.modify(
    "openai",
    async (): Promise<Credential> => ({ type: "api_key", key: "sk-never-use" }),
  );
  await write("first");
  assert.equal(calls, 1);
  await assert.rejects(readFile(path), { code: "ENOENT" });
});

test("unavailable ChatGPT models require manual approval without a Decisions fallback", async (t: TestContext): Promise<void> => {
  assert.equal(
    (await fixture(t, signIn, async (): Promise<Response> => catalog(), "gpt-5.5")).chat
      .decisionModel,
    undefined,
  );
  assert.equal(
    (await fixture(t, signIn, async (): Promise<Response> => Response.json({ models: [] }))).chat
      .decisionModel,
    undefined,
  );
  assert.equal(
    (await fixture(t, signIn, async (): Promise<Response> => new Response(null, { status: 401 })))
      .chat.decisionModel,
    undefined,
  );
});

test("explicit model must be a decision model on the active provider", async (t: TestContext): Promise<void> => {
  const fetch: typeof globalThis.fetch = async () => assert.fail("Unexpected request");
  for (const name of ["openai/gpt-4.1-mini", "github-copilot/gpt-6-luna-decisions"])
    assert.equal(
      (await fixture(t, { type: "api_key", key: "sk-test-only" }, fetch, name)).chat.decisionModel,
      undefined,
    );
});
