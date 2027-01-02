import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { setTimeout } from "node:timers/promises";
import type { Approval } from "@durandal/hooks/decision";
import type { Context } from "@earendil-works/chord/context";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import {
  defineTool,
  MemoryStorage,
  type ToolExecutionApi,
  type ToolExecutionResult,
  type ToolHookCall,
} from "@earendil-works/pi-durable";
import { obj } from "@earendil-works/pi-schema";
import { SessionStore } from "../src/chat/session-store.ts";
import { openChat } from "../src/chat.ts";
import { fauxModels, fauxUse } from "./faux-models.ts";
import { temporaryProject } from "./temporary-project.ts";
import { mockPromptTime, toolFixture } from "./tool-fixture.ts";

test("a round checks all batches and scripts before the first effect, including already allowed calls", {
  timeout: 5000,
}, async (t: TestContext): Promise<void> => {
  const project = await temporaryProject(t);
  const path = join(project, "notes");
  const { models, faux } = fauxModels();
  const events: string[] = [];
  const chat = await openChat(new SessionStore("round", project), models, {
    permissions: { mode: "by-tool", rules: new Map([["create_directory", "allow"]]) },
    hooks: {
      postTool(call: ToolHookCall): undefined {
        events.push(`end ${call.name}`);
      },
    },
  });
  t.after((): Promise<void> => chat.close());
  const dir = join(project, "dir");
  mockPromptTime(t);
  chat.permissions.prompt = async (call: ToolHookCall): Promise<Approval> => {
    // The script must survive both its own prompts and the final sibling approval.
    t.mock.timers.tick(600_000);
    events.push(`ask ${call.name} ${existsSync(dir) || existsSync(path)}`);
    return "once";
  };
  faux.setResponses([
    fauxAssistantMessage(
      [
        fauxUse("create_directory", { path: dir }),
        fauxToolCall("use", {
          calls: [
            { name: "write_file", args: { path, content: "first" } },
            { name: "read_file", args: { path } },
          ],
        }),
        fauxToolCall("list", {}),
        fauxToolCall("use", {
          code: `await Promise.all([
        tools.write_file({path:${JSON.stringify(path)},content:"last"}),
        tools.read_file({path:${JSON.stringify(path)}})
      ])`,
        }),
        fauxUse("read_file", { path }),
      ],
      { stopReason: "toolUse" },
    ),
    fauxAssistantMessage("done"),
  ]);
  await chat.send("use tools");
  assert.deepEqual(events, [
    "ask write_file false",
    "ask read_file false",
    "ask write_file false",
    "ask read_file false",
    "ask read_file false",
    "end create_directory",
    "end write_file",
    "end read_file",
    "end write_file",
    "end read_file",
    "end read_file",
  ]);
  assert.equal(await readFile(path, "utf8"), "last");
});

test("a batch applies path grants and session denials to remaining calls after edits", async (t: TestContext): Promise<void> => {
  const project = await temporaryProject(t);
  const { chat, request } = await toolFixture(t, {
    permissions: { mode: "ask" },
    hooks: {
      preTool(call: ToolHookCall): { arguments: { path: string } } | undefined {
        const { path } = call.arguments;
        if (path === "alias") return { arguments: { path: join(project, "note") } };
        return undefined;
      },
    },
  });
  const prompts: unknown[] = [];
  chat.permissions.prompt = async (call: ToolHookCall): Promise<Approval> => {
    const { path } = call.arguments;
    prompts.push(path);
    if (call.name === "write_file") return "session-path";
    if (call.name === "read_file") return "deny-session";
    return "deny";
  };
  const result = await request("use", {
    calls: [
      { name: "write_file", args: { path: join(project, "note"), content: "one" } },
      { name: "write_file", args: { path: `${project}/./note`, content: "two" } },
      { name: "read_file", args: { path: "alias" } },
      { name: "read_file", args: { path: join(project, "other") } },
      { name: "create_directory", args: { path: join(project, "other") } },
    ],
  });
  assert.deepEqual(prompts, [join(project, "note"), join(project, "note"), join(project, "other")]);
  assert.equal(await readFile(join(project, "note"), "utf8"), "two");
  assert.equal(existsSync(join(project, "other")), false);
  assert.match(result, /denied for read_file/);
  assert.equal(result.match(/"error"/g)?.length, 3);
});

test("code requests dependent calls only once their arguments are known", async (t: TestContext): Promise<void> => {
  const project = await temporaryProject(t);
  const { chat, request } = await toolFixture(t, { permissions: { mode: "ask" } });
  const seen: string[] = [];
  chat.permissions.prompt = async (call: ToolHookCall): Promise<Approval> => {
    const { path } = call.arguments;
    seen.push(`${String(path)} ${existsSync(join(project, "name"))}`);
    return "once";
  };
  const output = await request("use", {
    code: `
    const dir = ${JSON.stringify(project)};
    const [,name] = await Promise.all([
      tools.write_file({path:dir+"/name",content:"next"}),
      Promise.resolve().then(() => tools.read_file({path:dir+"/name"}))
    ]);
    await tools.write_file({path:dir+"/"+name,content:"done"});
    return name;`,
  });
  assert.equal(output, "next");
  assert.deepEqual(seen, [
    `${project}/name false`,
    `${project}/name false`,
    `${project}/next true`,
  ]);
  assert.equal(await readFile(join(project, "next"), "utf8"), "done");
});

test("a later prompt cannot redirect an earlier approved write through a symlink", async (t: TestContext): Promise<void> => {
  const project = await temporaryProject(t);
  const { chat, request } = await toolFixture(t);
  const original = join(project, "original");
  const target = join(project, "target");
  await writeFile(target, "kept");
  chat.permissions.prompt = async (call: ToolHookCall): Promise<Approval> => {
    const { path } = call.arguments;
    if (path === original) return "once";
    await symlink(target, original);
    return "deny";
  };
  const result = await request("use", {
    calls: [
      { name: "write_file", args: { path: join(project, "original"), content: "changed" } },
      { name: "write_file", args: { path: join(project, "other"), content: "changed" } },
    ],
  });
  assert.equal(result.match(/Permission denied/g)?.length, 2);
  assert.equal(await readFile(target, "utf8"), "kept");
});

test("aborting a pending approval leaves earlier calls unexecuted", {
  timeout: 5000,
}, async (t: TestContext): Promise<void> => {
  const project = await temporaryProject(t);
  const { chat, request } = await toolFixture(t);
  const waiting = Promise.withResolvers<void>();
  chat.permissions.prompt = async (call: ToolHookCall, signal?: AbortSignal): Promise<Approval> => {
    const { path } = call.arguments;
    if (path === join(project, "first")) return "once";
    waiting.resolve();
    await new Promise<void>((resolve: () => void): void => {
      signal?.addEventListener("abort", (): void => resolve(), { once: true });
    });
    return "deny";
  };
  const pending = assert.rejects(
    request("use", {
      calls: [
        { name: "write_file", args: { path: join(project, "first"), content: "changed" } },
        { name: "write_file", args: { path: join(project, "second"), content: "changed" } },
      ],
    }),
    /interrupted/,
  );
  await waiting.promise;
  await chat.abort();
  await pending;
  assert.equal(existsSync(join(project, "first")), false);
  assert.equal(existsSync(join(project, "second")), false);
});

test("script session decisions skip matching prompts and preserve individual results", async (t: TestContext): Promise<void> => {
  const project = await temporaryProject(t);
  const { chat, request } = await toolFixture(t, { project, permissions: { mode: "ask" } });
  const prompts: string[] = [];
  chat.permissions.prompt = async (call: ToolHookCall): Promise<Approval> => {
    prompts.push(call.name);
    return call.name === "write_file" ? "session-tool" : "deny-session";
  };
  const output = await request("use", {
    code: `const dir = ${JSON.stringify(project)};
    const results = await Promise.allSettled([
      tools.write_file({path:dir+"/a",content:"first"}),
      tools.read_file(null),
      tools.write_file({path:dir+"/b",content:"second"}),
      tools.read_file({path:dir+"/a"}),
      tools.read_file({path:dir+"/b"})
    ]);
    return results.map(result => result.status);`,
  });
  assert.deepEqual(prompts, ["write_file", "read_file"]);
  assert.deepEqual(JSON.parse(output), [
    "fulfilled",
    "rejected",
    "fulfilled",
    "rejected",
    "rejected",
  ]);
  assert.equal(await readFile(join(project, "a"), "utf8"), "first");
  assert.equal(await readFile(join(project, "b"), "utf8"), "second");
});

test("a change to ask invalidates queued policy approval but preserves an explicit approval", async (t: TestContext): Promise<void> => {
  const project = await temporaryProject(t);
  const { chat, request } = await toolFixture(t, {
    project,
    permissions: { mode: "by-tool", rules: new Map([["write_file", "allow"]]) },
  });
  const file = join(project, "note");
  chat.permissions.prompt = async (): Promise<"once"> => {
    chat.permissions.setMode("ask");
    return "once";
  };
  const result = await request("use", {
    calls: [
      { name: "write_file", args: { path: file, content: "not approved" } },
      { name: "create_directory", args: { path: join(project, "dir") } },
    ],
  });
  assert.match(result, /Permission denied for write_file/);
  assert.equal(existsSync(file), false);
  assert.equal(existsSync(join(project, "dir")), true);
});

test("a script finishing with pending calls drains cancellation before the next wrapper", {
  timeout: 5000,
}, async (t: TestContext): Promise<void> => {
  const { models, faux } = fauxModels();
  const events: string[] = [];
  const quick = defineTool({
    name: "quick",
    description: "Quick result",
    parameters: obj({}),
    async execute(): Promise<ToolExecutionResult> {
      events.push("quick");
      return { output: [{ type: "text", text: "quick" }] };
    },
  });
  const slow = defineTool({
    name: "slow",
    description: "Slow result",
    parameters: obj({}),
    async execute(
      _args: object,
      _api: ToolExecutionApi,
      ctx: Context,
    ): Promise<ToolExecutionResult> {
      events.push("slow:start");
      try {
        await setTimeout(200, undefined, { signal: ctx.abortSignal });
      } catch {
        events.push("slow:abort");
        await setTimeout(30);
      } finally {
        events.push("slow:end");
      }
      return { output: [{ type: "text", text: "slow" }] };
    },
  });
  const later = defineTool({
    name: "later",
    description: "Later result",
    parameters: obj({}),
    async execute(): Promise<ToolExecutionResult> {
      events.push("later");
      return { output: [{ type: "text", text: "later" }] };
    },
  });
  const chat = await openChat(new MemoryStorage(), models, {
    tools: [quick, slow, later],
    permissions: { mode: "allow-all" },
  });
  t.after((): Promise<void> => chat.close());
  faux.setResponses([
    fauxAssistantMessage(
      [
        fauxToolCall("use", {
          code: "return await Promise.race([tools.quick({}), tools.slow({})])",
        }),
        fauxUse("later", {}),
      ],
      { stopReason: "toolUse" },
    ),
    fauxAssistantMessage("done"),
  ]);
  await chat.send("Run script");
  assert.equal(events[0], "quick");
  assert.equal(events.at(-1), "later");
  if (events.includes("slow:start"))
    assert.ok(events.indexOf("slow:end") < events.indexOf("later"));
});
