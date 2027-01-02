import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { link, mkdir, readdir, readFile, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import type { Approval } from "@durandal/hooks/decision";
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

test("per-tool allow-all applies to ordinary owned transfers and session grants cover only the selected paths", async (t: TestContext): Promise<void> => {
  const runtime = await containerFixture(t);
  await runtime.install("docker");
  const project = await temporaryProject(t);
  const { chat, invoke } = await toolFixture(t, {
    project,
    discoverTools: true,
    permissions: parsePolicy("by-tool", ["copy_to_container=allow-all", "launch_container=allow"]),
  });
  const input = join(project, "input");
  await writeFile(input, "contents");
  const prompts: string[] = [];
  chat.permissions.prompt = async (call: ToolHookCall): Promise<"session-tool"> => {
    prompts.push(call.name);
    return "session-tool";
  };
  await invoke("launch_container", { image: "alpine", name: container });
  for (const name of ["first", "second"]) {
    const path = join(project, name);
    await invoke("copy_to_container", { container, path: input, target });
    await invoke("extract_container_files", { container, source: target, path });
    await invoke("extract_container_files", { container, source: target, path });
    assert.equal(await readFile(path, "utf8"), "contents");
  }
  assert.deepEqual(prompts, ["extract_container_files", "extract_container_files"]);
});

test("external transfer grants bind the container ID, direction and both paths despite explicit allowances", async (t: TestContext): Promise<void> => {
  const runtime = await containerFixture(t);
  await runtime.install("docker");
  const project = await temporaryProject(t);
  const { chat, invoke } = await toolFixture(t, {
    project,
    discoverTools: true,
    permissions: parsePolicy("by-tool", [
      "copy_to_container=allow-all",
      "extract_container_files=allow-all",
    ]),
  });
  for (const name of ["input", "other"]) await writeFile(join(project, name), "contents");
  const prompts: string[] = [];
  const approve: NonNullable<typeof chat.permissions.prompt> = async (
    call,
    _signal,
    _agent,
    _base,
    scope,
  ) => {
    prompts.push(`${call.name} ${scope}`);
    return "session-tool";
  };
  chat.permissions.prompt = approve;
  const upload = (id: string, path: string, destination: string): Promise<string> =>
    invoke("copy_to_container", { container: id, path, target: destination });
  const download = (id: string, path: string, source: string): Promise<string> =>
    invoke("extract_container_files", { container: id, path, source });
  assert.match(await upload(container, "input", target), /docker cp/);
  assert.match(await upload("abc123", "./input", target), /docker cp/);
  assert.equal(prompts.length, 1);
  assert.match(await upload(container, "input", `${target}/`), /docker cp/);
  assert.match(await upload(container, "other", target), /docker cp/);
  assert.match(await upload("other", "input", target), /docker cp/);
  assert.match(await download(container, "input", target), /docker cp/);
  assert.match(await download("abc123", "input", target), /docker cp/);
  assert.match(await download(container, "other", target), /docker cp/);
  assert.match(await download(container, "input", `${target}/`), /docker cp/);
  assert.match(await download("other", "input", target), /docker cp/);
  assert.deepEqual(prompts, [
    ...Array<string>(4).fill("copy_to_container transfer"),
    ...Array<string>(4).fill("extract_container_files transfer"),
  ]);
  await writeFile(join(project, ".gitignore"), "input\n");
  assert.match(await upload(container, "input", target), /ignore rules/);
  assert.match(await download(container, "input", target), /ignore rules/);
  assert.equal(prompts.length, 8);
  await chat.newSession();
  assert.match(await upload(container, "other", target), /docker cp/);
  assert.equal(prompts.length, 9);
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

test("tree manifests prompt on protected descendants even when the transfer pair has a session grant", async (t: TestContext): Promise<void> => {
  const runtime = await containerFixture(t);
  await runtime.install("docker");
  const project = await temporaryProject(t);
  const { chat, invoke } = await toolFixture(t, { project, discoverTools: true });
  const input = join(project, "input");
  const output = join(project, "output");
  await mkdir(join(input, "nested"), { recursive: true });
  await writeFile(join(input, ".env"), "secret");
  await writeFile(join(input, "nested/id_rsa"), "key");
  await writeFile(join(input, "AGENTS.md"), "instructions");
  await writeFile(join(input, ".gitignore"), "");
  const choices: Approval[] = ["once", "deny", "deny", "once"];
  const manifests: unknown[] = [];
  const scopes: string[] = [];
  const approve: NonNullable<typeof chat.permissions.prompt> = async (
    call,
    _signal,
    _agent,
    _base,
    scope,
  ) => {
    scopes.push(String(scope));
    if (scope === "once") {
      const { protectedPaths } = call.arguments;
      manifests.push(protectedPaths);
      return choices.shift() ?? "deny";
    }
    return "session-tool";
  };
  chat.permissions.prompt = approve;
  const upload = (): Promise<string> =>
    invoke("copy_to_container", { container, path: input, target });
  const download = (): Promise<string> =>
    invoke("extract_container_files", { container, path: output, source: target });
  assert.match(await upload(), /docker cp/);
  const afterUpload = await runtime.calls(false);
  assert.match(await upload(), /Permission denied/);
  assert.deepEqual(await runtime.calls(false), afterUpload);
  assert.match(await download(), /Permission denied/);
  await assert.rejects(readdir(output), { code: "ENOENT" });
  assert.deepEqual((await readdir(project)).sort(), [".durandal", "input"]);
  assert.match(await download(), /docker cp/);
  assert.equal(await readFile(join(output, ".env"), "utf8"), "secret");
  const uploaded = [join(input, ".env"), join(input, "nested/id_rsa")];
  const downloaded = [
    join(output, ".env"),
    join(output, ".gitignore"),
    join(output, "AGENTS.md"),
    join(output, "nested/id_rsa"),
  ];
  assert.deepEqual(manifests, [uploaded, uploaded, downloaded, downloaded]);
  assert.deepEqual(scopes, ["transfer", "once", "once", "transfer", "once", "once"]);
});

test("tree transfers recheck ignored paths and staged links after manifest approval", async (t: TestContext): Promise<void> => {
  const project = await temporaryProject(t);
  const input = join(project, "input");
  await mkdir(input);
  await writeFile(join(input, ".env"), "secret");
  let copied = false;
  await assert.rejects(
    transferPath(
      input,
      "upload",
      undefined,
      async (): Promise<string> => {
        copied = true;
        return "ok";
      },
      async (paths: string[]): Promise<void> => {
        assert.deepEqual(paths, [join(input, ".env")]);
        await writeFile(join(project, ".gitignore"), "input/.env\n");
      },
    ),
    /ignore rules/,
  );
  assert.equal(copied, false);

  const output = join(project, "output");
  let staged: string | undefined;
  await assert.rejects(
    transferPath(
      output,
      "download",
      undefined,
      async (snapshot: string): Promise<string> => {
        staged = snapshot;
        await mkdir(snapshot);
        await writeFile(join(snapshot, "AGENTS.md"), "instructions");
        return "ok";
      },
      async (paths: string[]): Promise<void> => {
        assert.deepEqual(paths, [join(output, "AGENTS.md")]);
        assert.ok(staged);
        await symlink(join(input, ".env"), join(staged, "link"));
      },
    ),
    /regular file/,
  );
  await assert.rejects(readdir(output), { code: "ENOENT" });
  assert.ok(staged);
  await assert.rejects(readdir(staged), { code: "ENOENT" });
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
