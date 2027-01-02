import assert from "node:assert/strict";
import { mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import type { Approval } from "@durandal/hooks/decision";
import type { Policy } from "@durandal/hooks/policy";
import type { ToolHookCall } from "@earendil-works/pi-durable";
import { parsePolicy } from "../src/cli/parse-policy.ts";
import { temporaryProject } from "./temporary-project.ts";
import { toolFixture } from "./tool-fixture.ts";

async function projectWithNotes(t: TestContext): Promise<string> {
  const project = await temporaryProject(t);
  await writeFile(join(project, "first.txt"), "first\n");
  await writeFile(join(project, "second.txt"), "second\n");
  return project;
}

test("defaults allow local file operations and subagents but ask for external paths", async (t: TestContext): Promise<void> => {
  const project = await projectWithNotes(t);
  const outside = await projectWithNotes(t);
  await symlink(outside, join(project, "link"));
  const { chat, invoke } = await toolFixture(t, { project });
  const prompts: string[] = [];
  chat.permissions.prompt = async (call: ToolHookCall): Promise<Approval> => {
    prompts.push(call.name);
    return "deny";
  };
  const path = "first.txt";
  const range = { startLine: 1, endLine: 1 };
  const query = { target: "name", pattern: "first" };
  assert.equal(await invoke("read_file", { path }), "first\n");
  assert.equal(await invoke("read_content", { path, ...range }), "first\n");
  assert.match(await invoke("list_directory", { path: "." }), /first\.txt/);
  assert.match(await invoke("search_directory", { path: ".", ...query }), /first\.txt/);
  await invoke("create_directory", { path: "new" });
  const note = "new/note.txt";
  await invoke("write_file", { path: note, content: "draft" });
  assert.equal(await readFile(join(project, note), "utf8"), "draft");
  await invoke("write_content", { path: note, ...range, content: "edited" });
  assert.equal(await readFile(join(project, note), "utf8"), "edited");
  assert.match(await invoke("subagent", { action: "list" }), /"agents":\[/);
  assert.deepEqual(prompts, []);

  const external = "link/first.txt";
  assert.match(await invoke("read_file", { path: external }), /denied/);
  assert.match(await invoke("read_content", { path: external, ...range }), /denied/);
  assert.match(await invoke("list_directory", { path: "link" }), /denied/);
  assert.match(await invoke("search_directory", { path: "link", ...query }), /denied/);
  assert.match(await invoke("write_file", { path: external, content: "bad" }), /denied/);
  assert.match(
    await invoke("write_content", { path: external, ...range, content: "bad" }),
    /denied/,
  );
  assert.match(await invoke("create_directory", { path: "link/new" }), /denied/);
  assert.deepEqual(prompts, [
    "read_file",
    "read_content",
    "list_directory",
    "search_directory",
    "write_file",
    "write_content",
    "create_directory",
  ]);
  assert.equal(await readFile(join(outside, path), "utf8"), "first\n");
});

test("ask defaults to denial, checks rewritten arguments, and scopes session grants by tool and real path", async (t: TestContext): Promise<void> => {
  const root = await temporaryProject(t);
  const path = join(root, "allowed");
  const other = join(root, "other");
  const { chat, invoke } = await toolFixture(t, {
    hooks: {
      preTool(call: ToolHookCall): { arguments: { path: string; content: string } } | undefined {
        const { path: target } = call.arguments;
        if (target === "rewrite") return { arguments: { path: other, content: "second" } };
        return undefined;
      },
    },
  });
  assert.match(await invoke("write_file", { path, content: "bad" }), /denied/);
  await assert.rejects(readFile(path), { code: "ENOENT" });
  const prompts: string[] = [];
  chat.permissions.prompt = async (call: ToolHookCall): Promise<Approval> => {
    const { path: target } = call.arguments;
    prompts.push(String(target));
    if (prompts.length === 1) return "once";
    if (prompts.length === 2) return "session-path";
    return "deny";
  };
  await invoke("write_file", { path, content: "first" });
  await invoke("write_file", { path, content: "second" });
  await invoke("write_file", { path, content: "third" });
  assert.equal(await readFile(path, "utf8"), "third");
  await invoke("write_file", { path: "rewrite", content: "bad" });
  await assert.rejects(readFile(other), { code: "ENOENT" });
  assert.match(await invoke("read_file", { path }), /denied/);
  assert.deepEqual(prompts, [path, path, other, path]);
  const another = await toolFixture(t);
  assert.match(await another.invoke("write_file", { path, content: "bad" }), /denied/);
});

test("session grants survive context resets and expire when starting a new session", async (t: TestContext): Promise<void> => {
  const project = await projectWithNotes(t);
  const { chat, invoke } = await toolFixture(t, { project, permissions: parsePolicy("ask") });
  let requests = 0;
  chat.permissions.prompt = async (): Promise<Approval> => {
    requests++;
    return requests === 1 ? "session-tool" : "deny";
  };
  const read = (): Promise<string> => invoke("read_file", { path: "first.txt" });
  assert.equal(await read(), "first\n");
  await chat.reset();
  assert.equal(await read(), "first\n");
  assert.equal(requests, 1);
  await chat.newSession();
  assert.match(await read(), /denied/);
  assert.equal(requests, 2);
});

test("deny-all and per-tool policies run before execution and grant only the requested scope", async (t: TestContext): Promise<void> => {
  const root = await temporaryProject(t);
  const path = join(root, "notes");
  const denied = await toolFixture(t, { permissions: parsePolicy("deny-all") });
  assert.match(await denied.invoke("write_file", { path, content: "bad" }), /use is not available/);
  const { chat, invoke } = await toolFixture(t, {
    project: root,
    permissions: parsePolicy("by-tool", [
      "read_file=allow",
      "write_file=ask",
      "write_content=deny",
    ]),
  });
  let requests = 0;
  chat.permissions.prompt = async (): Promise<Approval> => {
    requests++;
    return "session-tool";
  };
  await invoke("write_file", { path, content: "one" });
  await invoke("write_file", { path: join(root, "other"), content: "two" });
  assert.match(
    await invoke("write_content", { path, startLine: 1, endLine: 1, content: "bad" }),
    /write_content is not available/,
  );
  assert.equal(await invoke("read_file", { path }), "one");
  assert.equal(requests, 1);
  assert.throws((): Policy => parsePolicy("by-tool", ["typo=allow"]));
  assert.throws((): Policy => parsePolicy("allow-all", ["read_file=deny"]));
});

test("a path changed into a symlink while awaiting approval is denied", async (t: TestContext): Promise<void> => {
  const root = await temporaryProject(t);
  const path = join(root, "requested");
  const other = join(root, "other");
  await writeFile(other, "unchanged");
  const { chat, invoke } = await toolFixture(t);
  chat.permissions.prompt = async (): Promise<Approval> => {
    await symlink(other, path);
    return "session-path";
  };
  assert.match(await invoke("write_file", { path, content: "changed" }), /denied/);
  assert.equal(await readFile(other, "utf8"), "unchanged");
});

test("a denial during approval prevents execution and leaves no grant behind", async (t: TestContext): Promise<void> => {
  const path = join(await temporaryProject(t), "notes");
  const { chat, invoke } = await toolFixture(t);
  let prompts = 0;
  chat.permissions.prompt = async (): Promise<Approval> => {
    prompts++;
    chat.permissions.setMode("deny-all");
    return "session-tool";
  };
  assert.match(await invoke("write_file", { path, content: "first" }), /denied/);
  chat.permissions.setMode("ask");
  assert.match(await invoke("write_file", { path, content: "second" }), /denied/);
  assert.equal(prompts, 2);
  await assert.rejects(readFile(path), { code: "ENOENT" });
});

test("base and individual path grants accumulate without allowing unrelated paths", async (t: TestContext): Promise<void> => {
  const outside = await temporaryProject(t);
  const allowed = join(outside, "allowed");
  const other = join(outside, "other");
  await writeFile(allowed, "outside");
  const { chat, invoke } = await toolFixture(t, {
    project: await projectWithNotes(t),
    permissions: parsePolicy("ask"),
  });
  const choices: Approval[] = ["session-path", "allow-from-base", "deny-session"];
  chat.permissions.prompt = async (): Promise<Approval> => choices.shift() ?? "deny";
  assert.equal(await invoke("read_file", { path: allowed }), "outside");
  assert.equal(await invoke("read_file", { path: "first.txt" }), "first\n");
  assert.equal(await invoke("read_file", { path: allowed }), "outside");
  assert.equal(await invoke("read_file", { path: "second.txt" }), "second\n");
  assert.match(await invoke("read_file", { path: other }), /denied/);
  assert.equal(choices.length, 0);
  assert.match(await invoke("read_file", { path: allowed }), /read_file is not available/);
  assert.match(await invoke("read_file", { path: "first.txt" }), /read_file is not available/);
});

test("allow-from-base scopes paths after edits and resolves missing descendants and symlinks", async (t: TestContext): Promise<void> => {
  const root = await temporaryProject(t);
  const base = join(root, "project");
  const sibling = join(root, "project-old");
  await mkdir(base);
  await mkdir(sibling);
  await symlink(sibling, join(base, "outside"));
  await writeFile(join(sibling, "secret"), "outside");
  const { chat, invoke } = await toolFixture(t, {
    project: base,
    permissions: parsePolicy("allow-from-base"),
    hooks: {
      preTool(call: ToolHookCall): { arguments: { path: string } } | undefined {
        const { path } = call.arguments;
        if (path === "rewrite") return { arguments: { path: join(sibling, "secret") } };
        return undefined;
      },
    },
  });
  const prompts: string[] = [];
  chat.permissions.prompt = async (call: ToolHookCall): Promise<Approval> => {
    prompts.push(call.name);
    return "deny";
  };
  await invoke("create_directory", { path: "one/two", recursive: true });
  await invoke("write_file", { path: "one/two/note", content: "inside" });
  assert.equal(await invoke("read_file", { path: join(base, "one", "two", "note") }), "inside");
  assert.match(await invoke("list_directory", { path: "." }), /one/);
  assert.deepEqual(prompts, []);
  for (const path of ["../project-old/secret", "outside/secret", "rewrite"]) {
    assert.match(await invoke("read_file", { path }), /Permission denied/);
  }
  assert.match(
    await invoke("create_directory", { path: "outside/missing/new", recursive: true }),
    /Permission denied/,
  );
  assert.match(await invoke("subagent", { action: "list" }), /Permission denied/);
  assert.deepEqual(prompts, [
    "read_file",
    "read_file",
    "read_file",
    "create_directory",
    "subagent",
  ]);
});

test("allow-from-base is also available per tool and as a session grant", async (t: TestContext): Promise<void> => {
  const root = await temporaryProject(t);
  const { chat, invoke } = await toolFixture(t, {
    project: await projectWithNotes(t),
    permissions: parsePolicy("by-tool", ["read_file=allow-from-base", "read_content=ask"]),
  });
  const prompts: string[] = [];
  chat.permissions.prompt = async (call: ToolHookCall): Promise<Approval> => {
    prompts.push(call.name);
    return "allow-from-base";
  };
  assert.equal(await invoke("read_file", { path: "first.txt" }), "first\n");
  const args = { startLine: 1, endLine: 1 };
  assert.equal(await invoke("read_content", { ...args, path: "first.txt" }), "first\n");
  assert.equal(await invoke("read_content", { ...args, path: "second.txt" }), "second\n");
  assert.match(
    await invoke("read_content", { ...args, path: join(root, "outside") }),
    /Permission denied/,
  );
  assert.deepEqual(prompts, ["read_content", "read_content"]);
});

test("broad session grants coexist with exact protected and external approvals", async (t: TestContext): Promise<void> => {
  const project = await projectWithNotes(t);
  const outside = join(await projectWithNotes(t), "second.txt");
  await writeFile(join(project, ".env"), "private");
  const { chat, invoke } = await toolFixture(t, { project, permissions: parsePolicy("ask") });
  const requests: string[] = [];
  const choices: Approval[] = [
    "session-tool",
    "session-path",
    "deny",
    "session-tool",
    "session-path",
  ];
  chat.permissions.prompt = async (call: ToolHookCall): Promise<Approval> => {
    requests.push(call.name);
    return choices.shift() ?? "deny";
  };
  const read = (path: string): Promise<string> => invoke("read_file", { path });
  assert.equal(await read("first.txt"), "first\n");
  assert.equal(await read(".env"), "private");
  assert.equal(await read(".env"), "private");
  assert.equal(await read("second.txt"), "second\n");
  assert.match(await invoke("read_content", { path: ".env", startLine: 1, endLine: 1 }), /denied/);
  assert.match(await read(outside), /denied/);
  assert.equal(await read(outside), "second\n");
  assert.equal(await read(outside), "second\n");
  assert.deepEqual(requests, ["read_file", "read_file", "read_content", "read_file", "read_file"]);
});

test("mandatory path prompts override configured allows and restrict session choices", async (t: TestContext): Promise<void> => {
  const project = await projectWithNotes(t);
  await mkdir(join(project, ".git"));
  const { chat, invoke } = await toolFixture(t, {
    project,
    permissions: parsePolicy("by-tool", ["write_file=allow-all"]),
  });
  const prompts: string[] = [];
  const choices: Approval[] = [
    "session-path",
    "session-tool",
    "allow-from-base",
    "deny",
    "deny",
    "deny",
  ];
  chat.permissions.prompt = async (call: ToolHookCall): Promise<Approval> => {
    prompts.push(String(call.arguments["path"]));
    return choices.shift() ?? "deny";
  };
  const write = (path: string): Promise<string> =>
    invoke("write_file", { path, content: "updated" });
  await write("AGENTS.md");
  await write("AGENTS.md");
  assert.equal(await readFile(join(project, "AGENTS.md"), "utf8"), "updated");
  for (const path of ["SKILL.md", "durandal.toml", ".git/config", ".gitignore", ".env.local"]) {
    assert.match(await write(path), /denied/);
    await assert.rejects(readFile(join(project, path)), { code: "ENOENT" });
  }
  await write(".env.example");
  assert.equal(await readFile(join(project, ".env.example"), "utf8"), "updated");
  assert.equal(prompts.length, 6);
});

test("entering ask revokes positive grants while retaining session denials", async (t: TestContext): Promise<void> => {
  const project = await projectWithNotes(t);
  const { chat, invoke } = await toolFixture(t, {
    project,
    permissions: parsePolicy("by-tool", ["read_file=ask", "get_time=ask"]),
  });
  const choices: Approval[] = ["session-tool", "deny-session", "deny"];
  chat.permissions.prompt = async (): Promise<Approval> => choices.shift() ?? "deny";
  const read = (): Promise<string> => invoke("read_file", { path: "first.txt" });
  assert.equal(await read(), "first\n");
  await invoke("get_time", {});
  chat.permissions.setMode("intelligent");
  assert.equal(await read(), "first\n");
  chat.permissions.setMode("ask");
  assert.match(await read(), /denied/);
  assert.match(await invoke("get_time", {}), /not available/);
  assert.deepEqual(choices, []);
});
