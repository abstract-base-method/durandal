import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { link, mkdir, readdir, readFile, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import {
  type ClassifierContext,
  type ClassifierResult,
  fauxAssistantMessage,
  type ToolCall,
} from "@earendil-works/pi-ai";
import { MemoryStorage, type ToolHookCall } from "@earendil-works/pi-durable";
import { openChat } from "../src/chat.ts";
import { parsePolicy } from "../src/cli/parse-policy.ts";
import { transferPath } from "../src/tools/core/container/transfer.ts";
import { containerFixture, sandboxId } from "./container-fixture.ts";
import { fauxModels, fauxUse, withClassifier } from "./faux-models.ts";
import { temporaryProject } from "./temporary-project.ts";
import { toolFixture } from "./tool-fixture.ts";

const allowed = { permissions: parsePolicy("allow-all"), discoverTools: true };
const container = "sandbox";
const target = "/src/report file";

test("allow-all runs copies in both directions without asking", async (t: TestContext): Promise<void> => {
  const runtime = await containerFixture(t);
  await runtime.install("podman");
  const project = await temporaryProject(t);
  const { chat, invoke } = await toolFixture(t, { ...allowed, project });
  await writeFile(join(project, ".gitignore"), "*.bin\n!input file.bin\n");
  const input = join(project, "input file.bin");
  const output = join(project, "output");
  const bytes = Buffer.from([0, 12, 255]);
  await writeFile(input, bytes);
  const upload = { container, path: "input file.bin", target };
  const download = { container, source: target, path: "output" };
  chat.permissions.prompt = async (): Promise<"deny"> => "deny";
  assert.match(await invoke("copy_to_container", upload), /podman cp exited with code 0/);
  assert.match(await invoke("extract_container_files", download), /podman cp exited with code 0/);
  assert.deepEqual(await readFile(output), bytes);
  const calls = await runtime.calls(false);
  assert.equal(calls.length, 3);
  const uploadCall = calls[1];
  assert.ok(Array.isArray(uploadCall));
  const snapshot: unknown = uploadCall[3];
  assert.ok(typeof snapshot === "string" && snapshot.endsWith("/input file.bin"));
  assert.deepEqual(uploadCall, ["podman", "cp", "--", snapshot, `${sandboxId}:${target}`]);
  await assert.rejects(readFile(snapshot), { code: "ENOENT" });
  assert.ok(Array.isArray(calls[2]));
  assert.deepEqual(calls[2].slice(0, 4), ["podman", "cp", "--", `${sandboxId}:${target}`]);
});

test("even approved copies reject ignored host paths, links and ignored descendants before cp", async (t: TestContext): Promise<void> => {
  const runtime = await containerFixture(t);
  await runtime.install("docker");
  const project = await temporaryProject(t);
  const { invoke } = await toolFixture(t, allowed);
  await mkdir(join(project, ".git/info"), { recursive: true });
  await writeFile(join(project, ".git/info/exclude"), "local\n");
  await mkdir(join(project, "private"));
  await mkdir(join(project, "src"));
  await writeFile(join(project, ".gitignore"), "private/\n*.key\n");
  await writeFile(join(project, "src/.gitignore"), "nested\n");
  await writeFile(join(project, "src/nested"), "nested secret");
  await writeFile(join(project, "secret.key"), "secret");
  await symlink(join(project, "secret.key"), join(project, "alias"));
  await link(join(project, "secret.key"), join(project, "hardlink"));
  const cases: [string, RegExp][] = [
    ["private/file", /ignore rules/],
    ["secret.key", /ignore rules/],
    ["src/nested", /ignore rules/],
    ["local", /ignore rules/],
    [".git/config", /ignore rules/],
    ["alias", /Permission denied/],
    ["hardlink", /regular file/],
  ];
  assert.match(
    await invoke("copy_to_container", { container, target, path: join(project, "src") }),
    /ignore rules/,
  );
  for (const [name, error] of cases) {
    const path = join(project, name);
    assert.match(await invoke("copy_to_container", { container, target, path }), error);
    assert.match(
      await invoke("extract_container_files", { container, source: target, path }),
      error,
    );
  }
  assert.equal(await readFile(join(project, "secret.key"), "utf8"), "secret");
  assert.deepEqual(await runtime.calls(false), [["docker", "info"]]);
});

test("failed, directory and symlink extractions leave no partial files", async (t: TestContext): Promise<void> => {
  const runtime = await containerFixture(t);
  await runtime.install("docker");
  const project = await temporaryProject(t);
  const path = join(project, "report");
  await writeFile(path, "original");
  const { invoke } = await toolFixture(t, allowed);
  for (const source of ["/tree", "/link", "/failure"]) {
    const result = await invoke("extract_container_files", { container, source, path });
    assert.match(result, source === "/failure" ? /code 1/ : /regular file|new path/);
    assert.equal(await readFile(path, "utf8"), "original");
    assert.deepEqual(await readdir(project), ["report"]);
  }
});

test("per-tool allow-all applies only to that tool and session grants cover copies", async (t: TestContext): Promise<void> => {
  const runtime = await containerFixture(t);
  await runtime.install("docker");
  const { chat, invoke } = await toolFixture(t, {
    discoverTools: true,
    permissions: parsePolicy("by-tool", ["copy_to_container=allow-all"]),
  });
  const project = await temporaryProject(t);
  const input = join(project, "input");
  await writeFile(input, "contents");
  const prompts: string[] = [];
  chat.permissions.prompt = async (call: ToolHookCall): Promise<"session-tool"> => {
    prompts.push(call.name);
    return "session-tool";
  };
  for (const name of ["first", "second"]) {
    const path = join(project, name);
    await invoke("copy_to_container", { container, path: input, target });
    await invoke("extract_container_files", { container, source: target, path });
    assert.equal(await readFile(path, "utf8"), "contents");
  }
  assert.deepEqual(prompts, ["extract_container_files"]);
});

test("intelligent mode requires manual permission for container transfers", async (t: TestContext): Promise<void> => {
  const runtime = await containerFixture(t);
  await runtime.install("docker");
  const project = await temporaryProject(t);
  const path = join(project, "input");
  const output = join(project, "output");
  await writeFile(path, "contents");
  const { models, faux } = fauxModels();
  const reviews: ClassifierContext[] = [];
  models.setProvider(
    withClassifier(
      faux,
      async (context: ClassifierContext): Promise<ClassifierResult["answers"]> => {
        reviews.push(context);
        const safe = { type: "bool", probability: 0.99 } as const;
        return {
          authorization: reviews.length === 2 ? { type: "bool", probability: 0.1 } : safe,
          containment: safe,
          relevance: safe,
        };
      },
    ),
  );
  const chat = await openChat(new MemoryStorage(), models, {
    discoverTools: true,
    permissions: parsePolicy("intelligent", ["copy_to_container=ask", "list_containers=allow"]),
  });
  t.after((): Promise<void> => chat.close());
  const prompts: string[] = [];
  chat.permissions.prompt = async (call: ToolHookCall): Promise<"deny" | "once"> => {
    prompts.push(call.name);
    return prompts.length === 2 ? "deny" : "once";
  };
  async function run(call: ToolCall): Promise<void> {
    faux.setResponses([
      fauxAssistantMessage(call, { stopReason: "toolUse" }),
      fauxAssistantMessage("done"),
    ]);
    await chat.send("Copy report");
  }
  await run(fauxUse("list_containers", { all: true }));
  assert.equal(reviews.length, 0);
  await run(fauxUse("copy_to_container", { container, path, target }));
  assert.equal(reviews.length, 0);
  assert.deepEqual(prompts, ["copy_to_container"]);
  chat.permissions.setMode("intelligent");
  const download = { container, source: target, path: output };
  await run(fauxUse("extract_container_files", download));
  await assert.rejects(readFile(output), { code: "ENOENT" });
  await run(fauxUse("extract_container_files", download));
  assert.equal(reviews.length, 0);
  assert.deepEqual(prompts, [
    "copy_to_container",
    "extract_container_files",
    "extract_container_files",
  ]);
  assert.equal(await readFile(output, "utf8"), "contents");
  assert.equal((await runtime.calls(false)).length, 4);
});

test("directories round-trip nested files and empty directories without exposing ignored or linked entries", async (t: TestContext): Promise<void> => {
  const runtime = await containerFixture(t);
  await runtime.install("docker");
  const project = await temporaryProject(t);
  const { invoke } = await toolFixture(t, { ...allowed, project });
  const input = join(project, "input");
  await mkdir(join(input, "nested/empty"), { recursive: true });
  await writeFile(join(input, "nested/file"), "hello");
  const upload = (): Promise<string> =>
    invoke("copy_to_container", { container, path: input, target });
  assert.match(await upload(), /docker cp/);
  const download = (path: string): Promise<string> =>
    invoke("extract_container_files", { container, source: target, path });
  assert.match(await download("output"), /docker cp/);
  assert.equal(await readFile(join(project, "output/nested/file"), "utf8"), "hello");
  assert.deepEqual(await readdir(join(project, "output/nested/empty")), []);
  await writeFile(join(project, ".gitignore"), "blocked/\nsecret/nested/file\n");
  assert.match(await download("blocked"), /ignore rules/);
  assert.match(await download("secret"), /ignore rules/);
  await assert.rejects(readdir(join(project, "secret")), { code: "ENOENT" });
  await symlink(join(input, "nested/file"), join(input, "nested/link"));
  assert.match(await upload(), /regular file/);
});

test("Git directory rules protect new extraction targets even for empty trees", async (t: TestContext): Promise<void> => {
  const project = await temporaryProject(t);
  try {
    execFileSync("git", ["init", "--quiet", project]);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT")
      return t.skip("Git unavailable");
    throw error;
  }
  await writeFile(join(project, ".gitignore"), "ignored/\n");
  const path = join(project, "ignored");
  await assert.rejects(
    transferPath(path, "download", undefined, async (snapshot: string): Promise<string> => {
      await mkdir(snapshot);
      return "ok";
    }),
    /ignore rules/,
  );
  await assert.rejects(readdir(path), { code: "ENOENT" });
});
