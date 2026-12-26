import assert from "node:assert/strict";
import { mkdir, readFile, symlink } from "node:fs/promises";
import { join, relative } from "node:path";
import { type TestContext, test } from "node:test";
import { setTimeout } from "node:timers/promises";
import type { ToolHookCall } from "@earendil-works/pi-durable";
import type { Line } from "../src/chat/line.ts";
import { parsePolicy } from "../src/cli/parse-policy.ts";
import { containerFixture } from "./container-fixture.ts";
import { temporaryProject } from "./temporary-project.ts";
import { toolFixture } from "./tool-fixture.ts";

const allowed = { permissions: parsePolicy("allow-all"), discoverTools: true };

test("all container tools require approval by default", async (t: TestContext): Promise<void> => {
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
  await invoke("list_containers", {});
  await invoke("launch_container", { image: "busybox" });
  await invoke("exec_container", { container, command: "true" });
  await invoke("extract_container_files", { container, source: "/report", path: "report" });
  await invoke("stop_container", { container });
  assert.deepEqual(prompts, [
    "list_containers",
    "launch_container",
    "exec_container",
    "extract_container_files",
    "stop_container",
  ]);
  assert.deepEqual(await runtime.calls(), [["docker", "info"]]);
});

test("container tools share one working runtime and pass shell text only inside the container", async (t: TestContext): Promise<void> => {
  const runtime = await containerFixture(t);
  await runtime.install("docker", "offline");
  await runtime.install("podman");
  const project = await temporaryProject(t);
  await mkdir(join(project, "host files"));
  const { invoke } = await toolFixture(t, allowed);
  const directory = relative(process.cwd(), project);
  const container = "sandbox";
  const list = await invoke("list_containers", { all: true });
  assert.match(list, /podman ps.*\nabc123 {2}sandbox/);
  assert.doesNotMatch(list, /private runtime details|daemon unavailable/);
  const run = await invoke("launch_container", {
    image: "registry.example:5000/dev:latest",
    name: container,
    workdir: "/src",
    command: "exec sleep 120",
    mounts: [
      { source: join(directory, "host files"), target: "/src" },
      { source: directory, target: "/output", readOnly: false },
    ],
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
  const path = join(project, "local file");
  await invoke("extract_container_files", {
    container,
    source: "/src/report file",
    path: join(directory, "local file"),
  });
  assert.deepEqual(await readFile(path), Buffer.from([0, 12, 255]));
  assert.match(await invoke("stop_container", { container }), /sandbox/);
  assert.deepEqual(await runtime.calls(), [
    ["docker", "info"],
    ["podman", "info"],
    [
      "podman",
      "ps",
      "--all",
      "--format",
      "table {{.ID}}\t{{.Names}}\t{{.Image}}\t{{.Status}}\t{{.Ports}}",
    ],
    [
      "podman",
      "run",
      "--detach",
      "--interactive",
      "--quiet",
      "--name",
      container,
      "--workdir",
      "/src",
      "--rm",
      "--mount",
      `type=bind,source=${project}/host files,target=/src,readonly`,
      "--mount",
      `type=bind,source=${project},target=/output`,
      "--publish",
      "127.0.0.1:8000:80/tcp",
      "--publish",
      "127.0.0.1:5353:53/udp",
      "--entrypoint",
      "/bin/sh",
      "--",
      "registry.example:5000/dev:latest",
      "-c",
      "exec sleep 120",
    ],
    ["podman", "exec", "--workdir", "/src", "--", container, "/bin/sh", "-c", command],
    ["podman", "cp", "--", "sandbox:/src/report file", path],
    ["podman", "stop", "--", container],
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
  assert.deepEqual(await runtime.calls(), [
    ["docker", "info"],
    ["docker", "run", "--detach", "--interactive", "--quiet", "--", "busybox"],
    [
      "docker",
      "run",
      "--detach",
      "--interactive",
      "--quiet",
      "--entrypoint",
      "sleep",
      "--",
      "busybox",
      "30",
    ],
    ["docker", "exec", "--", container, ...argv],
    ["docker", "exec", "--", container, "/bin/sh", "-c", "fail"],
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
  assert.match(await podman.invoke("list_containers", {}), /podman ps/);
  await runtime.install("docker");
  const other = await toolFixture(t, allowed);
  assert.match(await other.invoke("list_containers", {}), /docker ps/);
  assert.match(await podman.invoke("list_containers", {}), /podman ps/);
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
  assert.match(await invoke("list_containers", {}), /podman ps/);
});

test("boot skips fully denied platforms and registers only permitted tools", async (t: TestContext): Promise<void> => {
  const runtime = await containerFixture(t);
  await runtime.install("docker");
  const disabled = await toolFixture(t, {
    discoverTools: true,
    permissions: parsePolicy("deny-all"),
  });
  assert.match(await disabled.invoke("list_containers", {}), /list_containers is not available/);
  const rules = [
    "list_containers",
    "launch_container",
    "exec_container",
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
  assert.match(await invoke("list_containers", {}), /docker ps/);
  chat.permissions.setMode("allow-all");
  assert.match(await invoke("exec_container", args), /docker exec/);
  chat.permissions.setMode("by-tool");
  assert.match(await invoke("exec_container", args), /exec_container is not available/);
  chat.permissions.setMode("deny-all");
  assert.match(await invoke("list_containers", {}), /list_containers is not available/);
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
    { image: "alpine", mounts: [{ source: ".", target: "relative" }] },
    { image: "alpine", mounts: [{ source: ".,rw", target: "/test" }] },
    { image: "alpine", mounts: [{ source: ".", target: "/test,source=/" }] },
  ])
    assert.match(await invoke("launch_container", args), /Validation failed|Mount paths/);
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
  for (const command of ["  ", [], [""], "ls\0"]) {
    assert.match(
      await invoke("exec_container", { container: "test", command }),
      /Validation failed|nonempty/,
    );
  }
  assert.deepEqual(await runtime.calls(), [["docker", "info"]]);
});

test("permissions see rewritten mount sources and guard host destinations before execution", async (t: TestContext): Promise<void> => {
  const runtime = await containerFixture(t);
  await runtime.install("docker");
  const project = await temporaryProject(t);
  const outside = await temporaryProject(t);
  await symlink(outside, join(project, "link"));
  const edited = {
    image: "busybox",
    mounts: [
      { source: join(project, "link"), target: "/src" },
      { source: join(project, "new"), target: "/work" },
    ],
  };
  const { chat, invoke } = await toolFixture(t, {
    discoverTools: true,
    permissions: parsePolicy("allow-from-base"),
    hooks: {
      preTool(call: ToolHookCall): { arguments: typeof edited } | undefined {
        if (call.name === "launch_container") return { arguments: edited };
        return undefined;
      },
    },
  });
  const prompts: ToolHookCall[] = [];
  chat.permissions.prompt = async (call: ToolHookCall): Promise<"once" | "deny"> => {
    prompts.push(call);
    if (call.name !== "launch_container") return "deny";
    await symlink(outside, join(project, "new"));
    return "once";
  };
  assert.match(await invoke("launch_container", { image: "busybox" }), /Permission denied/);
  assert.deepEqual(prompts[0]?.arguments, {
    image: "busybox",
    mounts: [
      { source: outside, target: "/src" },
      { source: join(project, "new"), target: "/work" },
    ],
  });
  const args = { container: "a", source: "/file", path: join(project, "link/out") };
  assert.match(await invoke("extract_container_files", args), /Permission denied/);
  assert.deepEqual(prompts[1]?.arguments, { ...args, path: join(outside, "out") });
  assert.match(
    await invoke("exec_container", { container: "a", command: "true" }),
    /Permission denied/,
  );
  assert.deepEqual(await runtime.calls(), [["docker", "info"]]);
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
  while ((await runtime.calls()).length < 4) await setTimeout(10);
  await chat.abort();
  await interrupted;
});
