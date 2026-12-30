import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import {
  type AssistantMessage,
  contentText,
  type FauxResponseFactory,
  fauxAssistantMessage,
  fauxToolCall,
  type ToolCall,
  type TranscriptContext,
} from "@earendil-works/pi-ai";
import { MemoryStorage, type ToolHookCall } from "@earendil-works/pi-durable";
import { arr, compile, obj, str } from "@earendil-works/pi-schema";
import { SessionStore } from "../src/chat/session-store.ts";
import { openChat } from "../src/chat.ts";
import { fauxModels, fauxUse } from "./faux-models.ts";
import { temporaryProject } from "./temporary-project.ts";
import { toolFixture } from "./tool-fixture.ts";

const tasks = [
  { id: "design", task: "Design the API" },
  { id: "build", task: "Build it", dependsOn: ["design"] },
  { id: "backend", task: "Backend", parent: "build" },
  { id: "server", task: "Implement the server", parent: "backend" },
  { id: "client", task: "Implement the client", parent: "build" },
  { id: "test", task: "Integration tests", dependsOn: ["build"] },
];

const view = compile(
  obj({
    tasks: arr(obj({ id: str(), status: str(), blockedBy: arr(str()) }, { open: true })),
    ready: arr(str()),
  }),
);

function ready(output: string): string[] {
  const result: unknown = JSON.parse(output);
  assert.ok(view.check(result), output);
  return result.ready;
}
test("todo tracks inherited blockers, rolls up groups and validates changes atomically", async (t: TestContext): Promise<void> => {
  const { request, invoke } = await toolFixture(t);
  const call = (args: ToolCall["arguments"]): Promise<string> => request("todo", args);
  const initial = await call({ action: "set", tasks });
  assert.deepEqual(ready(initial), ["design"]);
  assert.match(initial, /"server".*"blockedBy":\["design"\]/);
  for (const invalid of [
    [
      { id: "x", task: "a" },
      { id: "x", task: "b" },
    ],
    [{ id: "x", task: "a", parent: "y" }],
    [{ id: "x", task: "a", dependsOn: ["y"] }],
    [{ id: "x", task: "a", parent: "x" }],
    [
      { id: "x", task: "a", dependsOn: ["y"] },
      { id: "y", task: "b", dependsOn: ["x"] },
    ],
    [...tasks, { id: "loop", task: "loop", parent: "build", dependsOn: ["test"] }],
  ])
    assert.match(await call({ action: "set", tasks: invalid }), /duplicate|unknown|cycle/i);
  const update = (id: string, status: string): Promise<string> =>
    call({ action: "update", id, status });
  assert.match(await update("test", "done"), /blocked/);
  assert.match(await update("build", "done"), /group/);
  assert.match(await update("server", "in_progress"), /blocked/);
  assert.equal(await invoke("todo", { action: "list" }), initial);
  assert.deepEqual(ready(await update("design", "done")), ["server", "client"]);
  assert.deepEqual(ready(await update("server", "done")), ["client"]);
  assert.match(await update("design", "pending"), /blocked/);
  assert.deepEqual(ready(await update("client", "done")), ["test"]);
  assert.deepEqual(ready(await call({ action: "set", tasks: [] })), []);
});

test("planning needs no grant but delegation requires an unblocked leaf and subagent permission", async (t: TestContext): Promise<void> => {
  const { chat, request } = await toolFixture(t, { permissions: { mode: "ask" } });
  const prompts: ToolHookCall[] = [];
  chat.permissions.prompt = async (call: ToolHookCall): Promise<"deny"> => {
    prompts.push(call);
    return "deny";
  };
  const initial = await request("todo", { action: "set", tasks });
  const delegate = (id: string): Promise<string> => request("todo", { action: "delegate", id });
  assert.match(await delegate("server"), /not ready/);
  assert.match(await delegate("build"), /not ready/);
  assert.equal(prompts.length, 0);
  assert.match(await delegate("design"), /denied/);
  assert.equal(prompts[0]?.name, "subagent");
  assert.deepEqual(prompts[0]?.arguments, { action: "spawn", task: "Design the API" });
  chat.permissions.setMode("deny-all");
  assert.equal(await request("todo", { action: "list" }), initial);
  assert.match(await delegate("design"), /not available/);
  assert.deepEqual(
    ready(await request("todo", { action: "update", id: "design", status: "done" })),
    ["server", "client"],
  );
  assert.equal(prompts.length, 1);
  assert.equal((await chat.agents("root")).nodes.length, 1);
});

test("delegation uses the selected or same-provider model, isolates child plans and waits for review", {
  timeout: 10000,
}, async (t: TestContext): Promise<void> => {
  const { models, faux } = fauxModels({ models: [{ id: "worker" }, { id: "selected" }] });
  const storage = new SessionStore("todo", await temporaryProject(t));
  const chat = await openChat(storage, models, {
    model: `${faux.provider.id}/selected`,
    maxConcurrentCompletions: 1,
  });
  const run = (...calls: ToolCall[]): ReturnType<typeof fauxAssistantMessage> =>
    fauxAssistantMessage(calls, { stopReason: "toolUse" });
  const todo = (args: ToolCall["arguments"]): ToolCall => fauxToolCall("todo", args);
  const delegate = { action: "delegate", id: "design" };
  faux.setResponses([
    run(
      todo({ action: "set", tasks }),
      fauxUse("todo", { ...delegate, model: "other/worker" }),
      todo(delegate),
    ),
    run(todo({ action: "list" })),
    fauxAssistantMessage("Design ready"),
    run(
      todo(delegate),
      todo({ action: "update", id: "design", status: "done" }),
      fauxUse("todo", { action: "delegate", id: "server", model: "worker" }),
    ),
    fauxAssistantMessage("Server ready"),
    fauxAssistantMessage("Review pending"),
  ]);
  try {
    await chat.send("Build it");
    const history = await chat.history();
    const transcript = history
      .map((line: (typeof history)[number]): string => line.text)
      .join("\n");
    assert.match(transcript, /Unknown model/);
    assert.match(transcript, /not ready/);
    assert.match(transcript, /"tasks":\[\],"ready":\[\]/);
    const tree = await chat.agents("root");
    assert.equal(tree.nodes.length, 3, transcript);
    const [, first, second] = tree.nodes;
    assert.ok(first && second);
    assert.equal((await chat.agents(first.name)).model, `${faux.provider.id}/selected`);
    assert.equal((await chat.agents(second.name)).model, `${faux.provider.id}/worker`);
  } finally {
    await chat.close();
  }
  const resumed = await openChat(storage, models);
  t.after((): Promise<void> => resumed.close());
  faux.setResponses([run(todo({ action: "list" })), fauxAssistantMessage("OK")]);
  await resumed.send("Continue");
  const saved = await resumed.todos();
  assert.equal(saved[0]?.agents.length, 1);
  assert.equal(saved[3]?.agents.length, 1);
  assert.equal(saved[3]?.agents[0]?.working, false);
  const output = (await resumed.history()).at(-2)?.text ?? "";
  assert.deepEqual(ready(output), ["client"]);
  assert.match(output, /"server".*"in_progress"/);
  await resumed.reset();
  assert.deepEqual(await resumed.todos(), []);
});

test("independent todos can launch concurrently and return child IDs for wait", {
  timeout: 10000,
}, async (t: TestContext): Promise<void> => {
  const { models, faux } = fauxModels();
  const chat = await openChat(new MemoryStorage(), models, { maxConcurrentCompletions: 3 });
  t.after((): Promise<void> => chat.close());
  const ids = ["one", "two"];
  const launched = compile(obj({ id: str() }, { open: true }));
  const together = Promise.withResolvers<void>();
  let children = 0;
  const answers: string[] = [];
  const respond: FauxResponseFactory = async ({
    messages,
  }: TranscriptContext): Promise<AssistantMessage> => {
    const results: string[] = [];
    for (const message of messages)
      if (message.role === "toolResult") results.push(contentText(message.content));
    if (!results.length) {
      if (++children === 2) {
        const active = await chat.todos();
        assert.equal(active[0]?.agents[0]?.working, true);
        assert.equal(active[1]?.agents[0]?.working, true);
        together.resolve();
      }
      await together.promise;
      return fauxAssistantMessage("Finished");
    }
    if (results.length === 3) {
      const waits = results.slice(1).map((result: string): ToolCall => {
        const child: unknown = JSON.parse(result);
        assert.ok(launched.check(child));
        return fauxUse("subagent", { action: "wait", to: child.id });
      });
      return fauxAssistantMessage(waits, { stopReason: "toolUse" });
    }
    answers.push(...results.slice(3));
    return fauxAssistantMessage("Reviewed");
  };
  faux.setResponses([
    fauxAssistantMessage(
      [
        fauxToolCall("todo", {
          action: "set",
          tasks: ids.map((id: string): { id: string; task: string } => ({ id, task: id })),
        }),
        ...ids.map(
          (id: string): ToolCall =>
            fauxToolCall("todo", { action: "delegate", id, background: true }),
        ),
      ],
      { stopReason: "toolUse" },
    ),
    respond,
    respond,
    respond,
    respond,
  ]);
  await chat.send("Delegate");
  assert.equal(children, 2);
  assert.equal(answers.length, 2);
  for (const answer of answers) assert.match(answer, /Finished/);
});
