import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import type { ToolHookCall } from "@earendil-works/pi-durable";
import { arr, bool, compile, obj, opt, str } from "@earendil-works/pi-schema";
import { temporaryProject } from "./temporary-project.ts";
import { toolFixture } from "./tool-fixture.ts";

const batch = compile(
  arr(obj({ name: str(), output: opt(str()), error: opt(str()), truncated: opt(bool()) })),
);

test("list and search follow current permissions without exposing wrappers or asking", async (t: TestContext): Promise<void> => {
  const { chat, request } = await toolFixture(t, {
    permissions: { mode: "by-tool", rules: new Map([["write_file", "deny"]]) },
  });
  let prompts = 0;
  chat.permissions.prompt = async (): Promise<"deny-session"> => {
    prompts++;
    return "deny-session";
  };
  const list = await request("list", {});
  assert.deepEqual(JSON.parse(list), [
    "create_directory",
    "get_time",
    "list_directory",
    "list_timers",
    "question",
    "read_content",
    "read_file",
    "search_directory",
    "start_timer",
    "stop_timer",
    "subagent",
    "todo",
    "web_get",
    "write_content",
  ]);
  const exact = await request("search", { query: "READ_FILE" });
  assert.match(exact, /"name":"read_file"/);
  assert.match(exact, /"required":\["path"\]/);
  assert.doesNotMatch(exact, /"name":"read_content"/);
  assert.match(await request("search", { query: "regex", limit: 1 }), /search_directory/);
  assert.equal(await request("search", { query: "nonexistentkeyword" }), "[]");
  assert.doesNotMatch(await request("search", { query: "write_file" }), /"name":"write_file"/);
  assert.equal(prompts, 0);
  await request("use", { calls: [{ name: "read_file", args: { path: "test" } }] });
  assert.equal(prompts, 1);
  assert.doesNotMatch(await request("list", {}), /read_file/);
  chat.permissions.setMode("allow-all");
  assert.doesNotMatch(await request("list", {}), /write_file/);
  assert.doesNotMatch(await request("list", {}), /read_file/);
});

test("use runs in order and reports each validation failure, denial and success independently", async (t: TestContext): Promise<void> => {
  const root = await temporaryProject(t);
  const path = join(root, "notes");
  const other = join(root, "other");
  const { chat, request } = await toolFixture(t, {
    permissions: { mode: "ask" },
    hooks: {
      preTool(call: ToolHookCall): { arguments: { path: string; content: string } } | undefined {
        const { path: target } = call.arguments;
        if (target === "redirect") return { arguments: { path: other, content: "no" } };
        return undefined;
      },
    },
  });
  const prompts: string[] = [];
  chat.permissions.prompt = async (call: ToolHookCall): Promise<"once" | "deny"> => {
    const { path: target } = call.arguments;
    assert.equal(typeof target, "string");
    prompts.push(String(target));
    return target === other ? "deny" : "once";
  };
  const result: unknown = JSON.parse(
    await request("use", {
      calls: [
        { name: "write_file", args: { path, content: "first" } },
        { name: "write_file", args: { path: "redirect", content: "bad" } },
        { name: "read_file" },
        { name: "missing" },
        { name: "use", args: { code: "return 1" } },
        { name: "read_file", args: { path } },
      ],
    }),
  );
  assert.ok(batch.check(result));
  assert.equal(result.length, 6);
  assert.equal(result[0]?.error, undefined);
  assert.match(result[1]?.error ?? "", /denied/);
  assert.match(result[2]?.error ?? "", /Validation failed/);
  assert.match(result[3]?.error ?? "", /not available/);
  assert.match(result[4]?.error ?? "", /not available/);
  assert.equal(result[5]?.output, "first");
  assert.deepEqual(prompts, [path, other, path]);
  await assert.rejects(readFile(other), { code: "ENOENT" });
});

test("direct calls and ambiguous or empty use requests cannot execute a tool", async (t: TestContext): Promise<void> => {
  const { request } = await toolFixture(t, { permissions: { mode: "allow-all" } });
  const path = join(await temporaryProject(t), "untouched");
  const args = { path, content: "oops" };
  assert.match(await request("write_file", args), /not available/);
  assert.match(
    await request("use", { calls: [{ name: "write_file", args }], code: "return 1" }),
    /either calls or code/,
  );
  assert.match(await request("use", {}), /either calls or code/);
  assert.match(await request("use", { calls: [] }), /Validation failed/);
  await assert.rejects(readFile(path), { code: "ENOENT" });
});

test("sandbox serializes calls, filters intermediate output and has no host APIs", async (t: TestContext): Promise<void> => {
  const project = await temporaryProject(t);
  const { request } = await toolFixture(t, { project, permissions: { mode: "allow-all" } });
  const result = await request("use", {
    code: `
    const [,value] = await Promise.all([
      tools.write_file({path:'notes',content:'private content'}),
      tools.read_file({path:'notes'}),
    ]);
    return [value.length, typeof process, typeof require, typeof fetch, ALL_TOOLS.some(t=>t.name==="use")];`,
  });
  assert.deepEqual(JSON.parse(result), [15, "undefined", "undefined", "undefined", false]);
  assert.match(
    await request("use", { code: "return await tools.read_file({})" }),
    /Validation failed/,
  );
  assert.match(await request("use", { code: 'throw Error("oops")' }), /oops/);
});

test("script calls require approval and a denial is catchable without side effects", async (t: TestContext): Promise<void> => {
  const project = await temporaryProject(t);
  const path = join(project, "original");
  await writeFile(path, "kept");
  const { chat, request } = await toolFixture(t, {
    project,
    permissions: { mode: "by-tool", rules: new Map([["read_file", "allow-from-base"]]) },
  });
  const prompts: string[] = [];
  chat.permissions.prompt = async (call: ToolHookCall): Promise<"deny"> => {
    prompts.push(call.name);
    return "deny";
  };
  const result = await request("use", {
    code: `
    try { await tools.write_file({path:'original',content:'changed'}) }
    catch(e) { return [e.message,await tools.read_file({path:'original'})] }`,
  });
  assert.deepEqual(JSON.parse(result), [
    "Tool call blocked: Permission denied for write_file.",
    "kept",
  ]);
  assert.deepEqual(prompts, ["write_file"]);
  assert.equal(await readFile(path, "utf8"), "kept");
});

test("large batch outputs keep later results and valid JSON", async (t: TestContext): Promise<void> => {
  const project = await temporaryProject(t);
  await writeFile(join(project, "large"), "😀".repeat(12000));
  await writeFile(join(project, "small"), "kept");
  const { request } = await toolFixture(t, { project });
  const result: unknown = JSON.parse(
    await request("use", {
      calls: [
        { name: "read_file", args: { path: "large" } },
        { name: "read_file", args: { path: "large" } },
        { name: "read_file", args: { path: "small" } },
      ],
    }),
  );
  assert.ok(batch.check(result));
  assert.equal(result[0]?.truncated, true);
  assert.equal(result[1]?.truncated, true);
  assert.equal(result[2]?.output, "kept");
});
