import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import {
  type AssistantMessage,
  contentText,
  type FauxProviderHandle,
  type FauxResponseFactory,
  fauxAssistantMessage,
  fauxText,
  fauxThinking,
  fauxToolCall,
  type Message,
  type MutableModels,
  type TranscriptContext,
  type UserMessage,
} from "@earendil-works/pi-ai";
import { MemoryStorage } from "@earendil-works/pi-durable";
import type { Line, ToolLine } from "../src/chat/line.ts";
import { SessionStore } from "../src/chat/session-store.ts";
import { openChat } from "../src/chat.ts";
import { containerFixture } from "./container-fixture.ts";
import { fauxModels } from "./faux-models.ts";
import { temporaryProject } from "./temporary-project.ts";

function setup(speed: number = 10000): {
  models: MutableModels;
  faux: FauxProviderHandle;
  name: string;
} {
  const { models, faux } = fauxModels({
    models: [{ id: "lab/chat" }, { id: "another" }],
    tokensPerSecond: speed,
    tokenSize: { min: 1, max: 1 },
  });
  return { models, faux, name: `${faux.provider.id}/lab/chat` };
}

test("only configured models are selectable, including nested IDs", async (t: TestContext): Promise<void> => {
  const { models, name, faux } = setup();
  models.setProvider({ ...faux.provider, id: "unconfigured", auth: {} });
  const chat = await openChat(new MemoryStorage(), models, { model: name });
  t.after((): Promise<void> => chat.close());
  assert.deepEqual(chat.catalog, [name, `${faux.provider.id}/another`]);
  await assert.rejects(chat.reset("unconfigured/missing"), /unavailable/);
  assert.equal(chat.model, name);
});

test("no credentials leaves the catalog empty with no default model", async (t: TestContext): Promise<void> => {
  const { models, faux } = setup();
  models.setProvider({ ...faux.provider, auth: {} });
  const chat = await openChat(new MemoryStorage(), models);
  t.after((): Promise<void> => chat.close());
  assert.deepEqual(chat.catalog, []);
  assert.equal(chat.model, undefined);
  await assert.rejects(chat.send("hello"), /No chat models/);
  assert.equal(faux.state.callCount, 0);
});

test("a configured default selects a new model and yields to --model", async (t: TestContext): Promise<void> => {
  const { models, faux, name } = setup();
  const defaultModel = `${faux.provider.id}/another`;
  const chat = await openChat(new MemoryStorage(), models, { defaultModel });
  t.after((): Promise<void> => chat.close());
  assert.equal(chat.model, defaultModel);
  const override = await openChat(new MemoryStorage(), models, { defaultModel, model: name });
  t.after((): Promise<void> => override.close());
  assert.equal(override.model, name);
});

test("provider errors are surfaced without ending the conversation", async (t: TestContext): Promise<void> => {
  const { models, faux, name } = setup();
  faux.setResponses([
    fauxAssistantMessage("", { stopReason: "error", errorMessage: "Invalid API key" }),
    fauxAssistantMessage("Recovered"),
  ]);
  const chat = await openChat(new MemoryStorage(), models, { model: name });
  t.after((): Promise<void> => chat.close());
  await assert.rejects(chat.send("hello"), /Invalid API key/);
  await chat.send("retry");
  assert.equal((await chat.history()).at(-1)?.text, "Recovered");
});

test("chat streams only visible text and offers the built-in tools", async (t: TestContext): Promise<void> => {
  const runtime = await containerFixture(t);
  await runtime.install("docker");
  const { models, faux, name } = setup(60);
  const tools: string[] = [];
  const answer = "A streamed answer with **markdown**.";
  faux.setResponses([
    ({ messages }: TranscriptContext): AssistantMessage => {
      for (const message of messages) {
        if (message.role === "system")
          for (const tool of message.toolsAdded ?? []) tools.push(tool.name);
      }
      return fauxAssistantMessage([fauxThinking("hidden"), fauxText(answer)]);
    },
  ]);
  const chat = await openChat(new MemoryStorage(), models, { model: name, discoverTools: true });
  t.after((): Promise<void> => chat.close());
  const initial = await chat.history();
  const snapshots: string[] = [];
  const unsubscribe = chat.stream((text: string): void => {
    snapshots.push(text);
  });
  await chat.send("Hello");
  unsubscribe();
  assert.deepEqual(tools.sort(), [
    "create_directory",
    "exec_container",
    "extract_container_files",
    "launch_container",
    "list_containers",
    "list_directory",
    "question",
    "read_content",
    "read_file",
    "search_directory",
    "stop_container",
    "subagent",
    "write_content",
    "write_file",
  ]);
  assert.ok(snapshots.some((s: string): boolean => s.length > 0 && s.length < answer.length));
  assert.ok(snapshots.every((s: string): boolean => answer.startsWith(s)));
  assert.deepEqual(await chat.history(), [
    ...initial,
    { role: "user", text: "Hello" },
    { role: "assistant", text: answer },
  ]);
  const count = snapshots.length;
  faux.appendResponses([fauxAssistantMessage("Done")]);
  await chat.send("Another prompt");
  assert.equal(snapshots.length, count);
});

test("SQLite restores context and reset clears it while selecting a new model", async (t: TestContext): Promise<void> => {
  const { models, faux, name } = setup();
  const dir = await temporaryProject(t);
  const storage = new SessionStore("chat", dir);
  const prompts: string[][] = [];
  faux.setResponses(
    ["one", "two", "three"].map(
      (reply: string): FauxResponseFactory =>
        ({ messages }: TranscriptContext): AssistantMessage => {
          prompts.push(
            messages
              .filter((m: Message): m is UserMessage => m.role === "user")
              .map((m: UserMessage): string => contentText(m.content)),
          );
          return fauxAssistantMessage(reply);
        },
    ),
  );
  const first = await openChat(storage, models, { model: name });
  try {
    await first.send("first");
  } finally {
    await first.close();
  }
  const second = await openChat(storage, models, {
    defaultModel: `${faux.provider.id}/another`,
  });
  t.after((): Promise<void> => second.close());
  assert.equal(second.model, name);
  assert.equal((await second.history()).length, 2);
  await second.send("again");
  await second.reset(`${faux.provider.id}/another`);
  assert.deepEqual(await second.history(), []);
  await second.send("fresh");
  assert.deepEqual(prompts, [["first"], ["first", "again"], ["fresh"]]);
});

test("interrupting a response returns control to the chat", {
  timeout: 5000,
}, async (t: TestContext): Promise<void> => {
  const { models, faux, name } = setup(25);
  faux.setResponses([
    fauxAssistantMessage("A very long answer ".repeat(20)),
    fauxAssistantMessage("ok"),
  ]);
  const chat = await openChat(new MemoryStorage(), models, { model: name });
  t.after((): Promise<void> => chat.close());
  const partial = Promise.withResolvers<void>();
  chat.stream((text: string): void => {
    if (text) partial.resolve();
  });
  const interrupted = assert.rejects(chat.send("stop"), /interrupted/);
  await partial.promise;
  await assert.rejects(chat.send("too soon"), /turn is already running/);
  await assert.rejects(chat.reset(), /Cannot reset during a turn/);
  await assert.rejects(chat.newSession(), /turn is already running/);
  await chat.abort();
  await interrupted;
  await chat.send("next");
  assert.equal((await chat.history()).at(-1)?.text, "ok");
});

test("consecutive tool-only replies have distinct groups", async (t: TestContext): Promise<void> => {
  const { models, faux } = setup();
  const call = (): ReturnType<typeof fauxToolCall> => fauxToolCall("subagent", { action: "list" });
  faux.setResponses([
    fauxAssistantMessage([call(), call()], { stopReason: "toolUse" }),
    fauxAssistantMessage([call(), call()], { stopReason: "toolUse" }),
    fauxAssistantMessage(call(), { stopReason: "toolUse" }),
    fauxAssistantMessage("done"),
  ]);
  const chat = await openChat(new MemoryStorage(), models, { permissions: { mode: "allow-all" } });
  t.after((): Promise<void> => chat.close());
  await chat.send("go");
  const tools = (await chat.history()).filter(
    (line: Line): line is ToolLine => line.role === "tool",
  );
  const groups = tools.map((tool: ToolLine): number | undefined => tool.group);
  const [first, , second] = groups;
  assert.ok(first !== undefined && second !== undefined && first !== second);
  assert.deepEqual(groups, [first, first, second, second, undefined]);
});
