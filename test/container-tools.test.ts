import assert from "node:assert/strict";
import { symlink } from "node:fs/promises";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { setTimeout } from "node:timers/promises";
import {
  type ClassifierContext,
  type ClassifierResult,
  fauxAssistantMessage,
  type ToolCall,
} from "@earendil-works/pi-ai";
import { MemoryStorage, type ToolHookCall } from "@earendil-works/pi-durable";
import type { Line } from "../src/chat/line.ts";
import { openChat } from "../src/chat.ts";
import { parsePolicy } from "../src/cli/parse-policy.ts";
import { containerFixture, sandboxId } from "./container-fixture.ts";
import { fauxModels, fauxUse, withClassifier } from "./faux-models.ts";
import { temporaryProject } from "./temporary-project.ts";
import { toolFixture } from "./tool-fixture.ts";

const allowed = { permissions: parsePolicy("allow-all"), discoverTools: true };

test("default policy asks for all containers and external operations", async (t: TestContext): Promise<void> => {
  const runtime = await containerFixture(t);
  await runtime.install("docker");
  const project = await temporaryProject(t);
  const { chat, invoke } = await toolFixture(t, { discoverTools: true, project });
  const prompts: string[] = [];
  chat.permissions.prompt = async (call: ToolHookCall): Promise<"deny"> => {
    prompts.push(call.name);
    return "deny";
  };
  const container = "sandbox";
  assert.match(await invoke("list_containers", {}), /No containers launched/);
  assert.match(await invoke("list_containers", { all: false }), /No containers launched/);
  await invoke("list_containers", { all: true });
  await invoke("launch_container", { image: "busybox" });
  await invoke("exec_container", { container, command: "true" });
  await invoke("copy_to_container", { container, target: "/report", path: "report" });
  await invoke("extract_container_files", { container, source: "/report", path: "report" });
  await invoke("stop_container", { container });
  assert.deepEqual(prompts, [
    "list_containers",
    "launch_container",
    "exec_container",
    "copy_to_container",
    "extract_container_files",
    "stop_container",
  ]);
  assert.deepEqual(await runtime.calls(false), [["docker", "info"]]);
});

test("intelligent mode automatically lists owned containers and reviews stopping them", async (t: TestContext): Promise<void> => {
  const runtime = await containerFixture(t);
  await runtime.install("docker");
  const { models, faux } = fauxModels();
  const reviews: ClassifierContext[] = [];
  models.setProvider(
    withClassifier(
      faux,
      async (context: ClassifierContext): Promise<ClassifierResult["answers"]> => {
        reviews.push(context);
        const safe = { type: "bool", probability: 0.99 } as const;
        return {
          authorization: safe,
          relevance: safe,
          proportionality: safe,
          containment: safe,
          recoverability: safe,
          constraints: safe,
        };
      },
    ),
  );
  const chat = await openChat(new MemoryStorage(), models, {
    discoverTools: true,
    permissions: parsePolicy("intelligent", ["launch_container=allow", "exec_container=allow"]),
  });
  t.after((): Promise<void> => chat.close());
  const prompts: string[] = [];
  chat.permissions.prompt = async (call: ToolHookCall): Promise<"deny"> => {
    prompts.push(call.name);
    return "deny";
  };
  async function run(call: ToolCall): Promise<void> {
    faux.setResponses([
      fauxAssistantMessage(call, { stopReason: "toolUse" }),
      fauxAssistantMessage("done"),
    ]);
    await chat.send("Manage the sandbox");
  }
  await run(fauxUse("list_containers", {}));
  await run(fauxUse("launch_container", { name: "sandbox", image: "alpine" }));
  await run(fauxUse("list_containers", { all: false, included_stopped: true }));
  assert.equal(reviews.length, 0);
  await run(fauxUse("stop_container", { container: "sandbox" }));
  assert.equal(reviews.length, 1);
  assert.deepEqual(prompts, []);
  await run(fauxUse("exec_container", { container: "other", command: "true" }));
  await run(fauxUse("stop_container", { container: "other" }));
  assert.equal(reviews.length, 1);
  assert.deepEqual(prompts, ["exec_container", "stop_container"]);
  assert.ok(
    (await runtime.calls(false)).some(
      (call: unknown): boolean =>
        Array.isArray(call) && call[1] === "stop" && call.at(-1) === sandboxId,
    ),
  );
});

test("container tools share one working runtime and pass shell text only inside the container", async (t: TestContext): Promise<void> => {
  const runtime = await containerFixture(t);
  await runtime.install("docker", "offline");
  await runtime.install("podman");
  const { invoke } = await toolFixture(t, allowed);
  const container = "sandbox";
  const list = await invoke("list_containers", { all: true });
  assert.match(list, /podman ps.*\nabc123 {2}sandbox/);
  assert.doesNotMatch(list, /private runtime details|daemon unavailable/);
  const run = await invoke("launch_container", {
    image: "registry.example:5000/dev:latest",
    name: container,
    workdir: "/src",
    command: "exec sleep 120",
    ports: [
      { host: 8000, container: 80 },
      { host: 5353, container: 53, protocol: "udp" },
    ],
    removeOnExit: true,
  });
  assert.match(run, /abc123/);
  const command = "echo \"$(pwd)\" | tee 'report file' && echo $HOME >&2";
  const result = await invoke("exec_container", { container, command, workdir: "/src" });
  assert.match(result, /code 0/);
  assert.match(result, /stdout text/);
  assert.match(result, /stderr text/);
  assert.match(await invoke("stop_container", { container }), /abc123/);
  assert.deepEqual(await runtime.calls(false), [
    ["docker", "info"],
    ["podman", "info"],
    ["podman", "ps", "--format", "table {{.ID}}\t{{.Names}}\t{{.Image}}\t{{.Status}}\t{{.Ports}}"],
    [
      "podman",
      "run",
      "--detach",
      "--interactive",
      "--quiet",
      "--pull=never",
      "--name",
      container,
      "--workdir",
      "/src",
      "--rm",
      "--publish",
      "127.0.0.1:8000:80/tcp",
      "--publish",
      "127.0.0.1:5353:53/udp",
      "--entrypoint",
      "/bin/sh",
      "--",
      "a".repeat(64),
      "-c",
      "exec sleep 120",
    ],
    ["podman", "exec", "--workdir", "/src", "--", sandboxId, "/bin/sh", "-c", command],
    ["podman", "stop", "--", sandboxId],
  ]);
});

test("Docker takes precedence, supports image defaults and literal argv, and never retries a failed command on Podman", async (t: TestContext): Promise<void> => {
  const runtime = await containerFixture(t);
  await runtime.install("docker");
  await runtime.install("podman");
  const { chat, invoke } = await toolFixture(t, allowed);
  await invoke("launch_container", { image: "busybox" });
  await invoke("launch_container", { image: "busybox", command: ["sleep", "30"] });
  const container = "abc123";
  const argv = ["printf", "%s", "$HOME", "&&", "--help", ""];
  await invoke("exec_container", { container, command: argv });
  const failure = await invoke("exec_container", { container, command: "fail" });
  assert.match(failure, /code 27/);
  assert.match(failure, /stdout text/);
  assert.match(failure, /stderr text/);
  const last = (await chat.history()).findLast((line: Line): boolean => line.role === "tool");
  assert.ok(last?.role === "tool" && last.status === "error");
  assert.match(last.text, /code 27/);
  assert.match(last.text, /stderr text/);
  assert.deepEqual(await runtime.calls(false), [
    ["docker", "info"],
    [
      "docker",
      "run",
      "--detach",
      "--interactive",
      "--quiet",
      "--pull=never",
      "--",
      `sha256:${"a".repeat(64)}`,
    ],
    [
      "docker",
      "run",
      "--detach",
      "--interactive",
      "--quiet",
      "--pull=never",
      "--entrypoint",
      "sleep",
      "--",
      `sha256:${"a".repeat(64)}`,
      "30",
    ],
    ["docker", "exec", "--", sandboxId, ...argv],
    ["docker", "exec", "--", sandboxId, "/bin/sh", "-c", "fail"],
  ]);
});

test("offline runtimes leave tools unregistered until a new boot", async (t: TestContext): Promise<void> => {
  const runtime = await containerFixture(t);
  await runtime.install("podman", "offline");
  const { invoke } = await toolFixture(t, allowed);
  assert.deepEqual(await runtime.calls(), [["podman", "info"]]);
  assert.match(await invoke("list_containers", {}), /list_containers is not available/);
  await runtime.install("podman");
  assert.match(await invoke("list_containers", {}), /list_containers is not available/);
  const podman = await toolFixture(t, allowed);
  assert.match(await podman.invoke("list_containers", { all: true }), /podman ps/);
  await runtime.install("docker");
  const other = await toolFixture(t, allowed);
  assert.match(await other.invoke("list_containers", { all: true }), /docker ps/);
  assert.match(await podman.invoke("list_containers", { all: true }), /podman ps/);
});

test("a stalled probe falls back, but aborting startup stops discovery", {
  timeout: 5000,
}, async (t: TestContext): Promise<void> => {
  const runtime = await containerFixture(t);
  await runtime.install("docker", "stalled");
  await runtime.install("podman");
  const controller = new AbortController();
  const opening = assert.rejects(
    toolFixture(t, { ...allowed, signal: controller.signal }),
    /cancel startup/,
  );
  while (!(await runtime.calls()).length) await setTimeout(10);
  controller.abort(new Error("cancel startup"));
  await opening;
  assert.deepEqual(await runtime.calls(), [["docker", "info"]]);
  const { invoke } = await toolFixture(t, allowed);
  assert.match(await invoke("list_containers", { all: true }), /podman ps/);
});

test("boot skips fully denied platforms and registers only permitted tools", async (t: TestContext): Promise<void> => {
  const runtime = await containerFixture(t);
  await runtime.install("docker");
  const disabled = await toolFixture(t, {
    discoverTools: true,
    permissions: parsePolicy("deny-all"),
  });
  assert.match(await disabled.invoke("list_containers", {}), /use is not available/);
  const rules = [
    "web_search",
    "list_containers",
    "launch_container",
    "exec_container",
    "copy_to_container",
    "extract_container_files",
    "stop_container",
  ].map((name: string): string => `${name}=deny`);
  await toolFixture(t, { discoverTools: true, permissions: parsePolicy("by-tool", rules) });
  assert.deepEqual(await runtime.calls(), []);
  const { chat, invoke } = await toolFixture(t, {
    discoverTools: true,
    permissions: parsePolicy("by-tool", ["exec_container=deny", "list_containers=allow"]),
  });
  assert.deepEqual(await runtime.calls(), [["docker", "info"]]);
  const args = { container: "x", command: "true" };
  assert.match(await invoke("exec_container", args), /exec_container is not available/);
  assert.match(await invoke("list_containers", { all: true }), /docker ps/);
  chat.permissions.setMode("allow-all");
  assert.match(await invoke("exec_container", args), /exec_container is not available/);
  chat.permissions.setMode("by-tool");
  assert.match(await invoke("exec_container", args), /exec_container is not available/);
  chat.permissions.setMode("deny-all");
  assert.match(await invoke("list_containers", {}), /use is not available/);
});

test("invalid arguments cannot introduce flags, extra mounts or host commands", async (t: TestContext): Promise<void> => {
  const runtime = await containerFixture(t);
  await runtime.install("docker");
  const { invoke } = await toolFixture(t, allowed);
  for (const args of [
    { image: "--privileged" },
    { image: "alpine", name: "--help" },
    { image: "alpine", workdir: "relative" },
    { image: "alpine", ports: [{ host: 0, container: 80 }] },
    { image: "alpine", ports: [{ host: 8080, container: 65536 }] },
    { image: "alpine", mounts: [{ source: ".", target: "/src" }] },
    { image: "alpine", volumes: ["/:/host"] },
  ])
    assert.match(await invoke("launch_container", args), /Validation failed/);
  assert.match(await invoke("stop_container", { container: "--all" }), /Validation failed/);
  assert.match(
    await invoke("exec_container", { container: "a", command: "true", workdir: "relative" }),
    /Validation failed/,
  );
  const path = join(await temporaryProject(t), "report");
  assert.match(
    await invoke("extract_container_files", { container: "a:b", source: "/foo", path }),
    /Validation failed/,
  );
  assert.match(
    await invoke("extract_container_files", { container: "a", source: "relative", path }),
    /Validation failed/,
  );
  assert.match(
    await invoke("copy_to_container", { container: "a", target: "relative", path }),
    /Validation failed/,
  );
  for (const command of ["  ", [], [""], "ls\0"]) {
    assert.match(
      await invoke("exec_container", { container: "test", command }),
      /Validation failed|nonempty/,
    );
  }
  assert.deepEqual(await runtime.calls(false), [["docker", "info"]]);
});

test("approvals see edited copy arguments and block changes while waiting", async (t: TestContext): Promise<void> => {
  const runtime = await containerFixture(t);
  await runtime.install("docker");
  const project = await temporaryProject(t);
  const outside = await temporaryProject(t);
  const edited = { container: "other", target: "/input", path: "new" };
  const { chat, invoke } = await toolFixture(t, {
    project,
    discoverTools: true,
    permissions: parsePolicy("ask"),
    hooks: {
      preTool(call: ToolHookCall): { arguments: typeof edited } | undefined {
        if (call.name === "copy_to_container") return { arguments: edited };
        return undefined;
      },
    },
  });
  const prompts: ToolHookCall[] = [];
  chat.permissions.prompt = async (call: ToolHookCall): Promise<"once" | "deny"> => {
    prompts.push(call);
    if (call.name !== "copy_to_container") return "deny";
    await symlink(outside, join(project, "new"));
    return "once";
  };
  const upload = { container: "a", path: "local", target: "/file" };
  assert.match(await invoke("copy_to_container", upload), /Permission denied/);
  assert.deepEqual(prompts[0]?.arguments, {
    ...edited,
    authorizationDetails: { container: "d".repeat(64) },
    path: join(project, "new"),
  });
  const args = { container: "a", source: "/file", path: "out" };
  assert.match(await invoke("extract_container_files", args), /Permission denied/);
  assert.deepEqual(prompts[1]?.arguments, {
    ...args,
    authorizationDetails: { container: sandboxId },
    path: join(project, "out"),
  });
  assert.match(
    await invoke("exec_container", { container: "a", command: "true" }),
    /Permission denied/,
  );
  assert.deepEqual(await runtime.calls(false), [["docker", "info"]]);
});

test("container command output stays bounded and a timeout or cancellation terminates the CLI", {
  timeout: 7000,
}, async (t: TestContext): Promise<void> => {
  const runtime = await containerFixture(t);
  await runtime.install("docker");
  const { chat, invoke } = await toolFixture(t, allowed);
  const container = "a";
  const large = await invoke("exec_container", { container, command: "large" });
  assert.match(large, /truncated/i);
  assert.ok(large.length < 200000);
  const args = { container, command: "wait" };
  const timeout = await invoke("exec_container", { ...args, timeoutSeconds: 1 });
  assert.match(timeout, /timed out after 1s/);
  const interrupted = assert.rejects(invoke("exec_container", args), /interrupted/);
  while ((await runtime.calls(false)).length < 4) await setTimeout(10);
  await chat.abort();
  await interrupted;
});

test("session grants follow container IDs across aliases but never replacements or other launches", async (t: TestContext): Promise<void> => {
  const runtime = await containerFixture(t);
  await runtime.install("docker");
  const { chat, invoke } = await toolFixture(t, { discoverTools: true });
  const prompts: string[] = [];
  const approve: NonNullable<typeof chat.permissions.prompt> = async (
    call,
    _signal,
    _agent,
    _base,
    scope,
  ) => {
    prompts.push(`${call.name} ${scope ?? "tool"}`);
    return "session-tool";
  };
  chat.permissions.prompt = approve;
  const exec = (container: string): Promise<string> =>
    invoke("exec_container", { container, command: "true" });
  await invoke("launch_container", { image: "alpine", name: "sandbox" });
  await invoke("launch_container", { image: "alpine", name: "other" });
  assert.match(await exec("sandbox"), /docker exec/);
  assert.match(await exec("abc123"), /docker exec/);
  assert.match(await exec("other"), /docker exec/);
  assert.match(await invoke("stop_container", { container: "sandbox" }), /docker stop/);
  assert.match(await invoke("stop_container", { container: "abc123" }), /docker stop/);
  await runtime.install("docker", "replaced");
  assert.match(await exec("sandbox"), /docker exec/);
  assert.match(await exec("sandbox"), /docker exec/);
  assert.deepEqual(prompts, [
    "launch_container image",
    "exec_container container",
    "exec_container container",
    "stop_container container",
    "exec_container container",
  ]);
  await chat.newSession();
  assert.match(await exec("abc123"), /docker exec/);
  assert.match(await exec("abc123"), /docker exec/);
  assert.match(await invoke("stop_container", { container: "abc123" }), /docker stop/);
  assert.match(await invoke("stop_container", { container: "abc123" }), /docker stop/);
  assert.deepEqual(prompts.slice(-2), ["exec_container container", "stop_container container"]);
});

test("first-pull grants bind to the launched image and moved tags require approval", async (t: TestContext): Promise<void> => {
  const runtime = await containerFixture(t);
  await runtime.install("docker", "missing");
  const { chat, invoke } = await toolFixture(t, { discoverTools: true });
  const prompts: string[] = [];
  chat.permissions.prompt = async (call: ToolHookCall): Promise<"session-tool"> => {
    prompts.push(call.name);
    return "session-tool";
  };
  const launch = (): Promise<string> => invoke("launch_container", { image: "alpine:latest" });
  assert.match(await launch(), /docker run/);
  await runtime.install("docker");
  assert.match(await launch(), /docker run/);
  assert.deepEqual(prompts, ["launch_container"]);
  await runtime.install("docker", "retagged");
  assert.match(await launch(), /docker run/);
  assert.deepEqual(prompts, ["launch_container", "launch_container"]);
});

test("managed search cannot be targeted through names or IDs even under allow-all", async (t: TestContext): Promise<void> => {
  const runtime = await containerFixture(t);
  await runtime.install("podman");
  const { invoke } = await toolFixture(t, allowed);
  const container = "012345abcdef";
  assert.match(
    await invoke("launch_container", { image: "alpine", name: "durandal-searxng" }),
    /reserved/,
  );
  assert.match(await invoke("exec_container", { container, command: "true" }), /Permission denied/);
  assert.match(
    await invoke("stop_container", { container: "durandal-searxng" }),
    /Permission denied/,
  );
  assert.match(
    await invoke("copy_to_container", { container, path: "report", target: "/file" }),
    /Permission denied/,
  );
  assert.match(
    await invoke("extract_container_files", { container, path: "report", source: "/file" }),
    /Permission denied/,
  );
  assert.deepEqual(await runtime.calls(false), [["podman", "info"]]);
});

test("explicit ask overrides automatic defaults and one-time execution stays pinned during approval", async (t: TestContext): Promise<void> => {
  const runtime = await containerFixture(t);
  await runtime.install("docker");
  const { chat, invoke } = await toolFixture(t, {
    discoverTools: true,
    permissions: parsePolicy(undefined, ["list_containers=ask", "stop_container=ask"]),
  });
  const prompts: string[] = [];
  chat.permissions.prompt = async (call: ToolHookCall): Promise<"once"> => {
    prompts.push(call.name);
    if (call.name === "exec_container") await runtime.install("docker", "replaced");
    return "once";
  };
  await invoke("list_containers", {});
  assert.match(
    await invoke("exec_container", { container: "sandbox", command: "true" }),
    /docker exec/,
  );
  assert.deepEqual((await runtime.calls()).at(-1), [
    "docker",
    "exec",
    "--",
    sandboxId,
    "/bin/sh",
    "-c",
    "true",
  ]);
  await invoke("launch_container", { image: "alpine" });
  await invoke("stop_container", { container: sandboxId });
  assert.deepEqual(prompts, [
    "list_containers",
    "exec_container",
    "launch_container",
    "stop_container",
  ]);
});

test("list_containers selects ownership and status independently and shares runtime approval across statuses", async (t: TestContext): Promise<void> => {
  const runtime = await containerFixture(t);
  await runtime.install("docker");
  const { chat, invoke } = await toolFixture(t, { discoverTools: true });
  const prompts: string[] = [];
  chat.permissions.prompt = async (call: ToolHookCall): Promise<"once" | "session-tool"> => {
    prompts.push(call.name);
    return call.name === "list_containers" ? "session-tool" : "once";
  };
  for (const name of ["sandbox", "other"])
    await invoke("launch_container", { name, image: "alpine" });
  const running = await invoke("list_containers", {});
  assert.match(running, /sandbox/);
  assert.doesNotMatch(running, /other|external|archived/);
  const owned = await invoke("list_containers", { included_stopped: true });
  assert.match(owned, /sandbox/);
  assert.match(owned, /other/);
  assert.doesNotMatch(owned, /external|archived/);
  assert.deepEqual(prompts, ["launch_container", "launch_container"]);
  const active = await invoke("list_containers", { all: true });
  assert.match(active, /sandbox/);
  assert.match(active, /external/);
  assert.doesNotMatch(active, /other|archived/);
  const everything = await invoke("list_containers", { all: true, included_stopped: true });
  for (const name of ["sandbox", "other", "external", "archived"])
    assert.ok(everything.includes(name));
  assert.deepEqual(prompts, ["launch_container", "launch_container", "list_containers"]);
  await chat.newSession();
  assert.match(
    await invoke("list_containers", { included_stopped: true }),
    /No containers launched/,
  );
  chat.permissions.prompt = async (): Promise<"deny"> => "deny";
  assert.match(
    await invoke("list_containers", { all: true, included_stopped: true }),
    /Permission denied/,
  );
});
