import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { link, mkdir, rename, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import {
  type AssistantMessage,
  fauxAssistantMessage,
  type TranscriptContext,
} from "@earendil-works/pi-ai";
import type { ToolHookCall, Tx } from "@earendil-works/pi-durable";
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import { ChatConversation } from "../src/chat/conversation.ts";
import { guidanceDocument } from "../src/chat/instructions.ts";
import type { Line } from "../src/chat/line.ts";
import { SessionStore } from "../src/chat/session-store.ts";
import { TurnRunner } from "../src/chat/turn.ts";
import { openChat } from "../src/chat.ts";
import { Transcript } from "../src/ui/transcript.ts";
import { fauxModels, fauxUse } from "./faux-models.ts";
import { temporaryProject } from "./temporary-project.ts";

function developer({ messages }: TranscriptContext): string | undefined {
  let current: string | undefined;
  for (const message of messages) {
    if (message.role !== "system") continue;
    const value = message.sections?.["project-instructions"];
    if (value !== undefined) current = value ?? undefined;
  }
  return current;
}

function notes(lines: Line[]): string[] {
  const paths: string[] = [];
  for (const line of lines) if (line.role === "developer") paths.push(line.path);
  return paths;
}

test("launch instructions appear before the first turn without creating a session", async (t: TestContext): Promise<void> => {
  const dir = await temporaryProject(t);
  const path = join(dir, "AGENTS.md");
  await writeFile(path, "Use local conventions.");
  const { models, faux } = fauxModels();
  const storage = new SessionStore("test", dir);
  const empty = await openChat(storage, models);
  const preview = await empty.history();
  assert.deepEqual(await empty.agents("missing"), {
    nodes: [{ name: "root", parent: undefined }],
    selected: "root",
    model: empty.model,
    lines: preview,
    partial: "",
    running: false,
  });
  await empty.close();
  assert.equal(existsSync(storage.path), false);
  assert.deepEqual(preview, [
    { role: "developer", agent: "root", path, text: "Use local conventions." },
  ]);
  const transcript = new Transcript();
  transcript.setHistory(preview);
  assert.equal(
    stripTerminalSequences(transcript.render(300).join("")).trim(),
    `durandal informed by ${path}`,
  );
  const prompts: (string | undefined)[] = [];
  const respond = (context: TranscriptContext): AssistantMessage => {
    prompts.push(developer(context));
    return fauxAssistantMessage("ok");
  };
  faux.setResponses([respond, respond]);
  const chat = await openChat(storage, models);
  await chat.send("go");
  await chat.close();
  assert.equal(
    prompts[0],
    `<project-instructions>\nInstructions from ${path}\nUse local conventions.\n</project-instructions>`,
  );
  const again = await openChat(storage, models);
  assert.deepEqual(notes(await again.history()), [path]);
  await again.close();
  await writeFile(path, "Updated guidance");
  const revised = await openChat(storage, models);
  t.after((): Promise<void> => revised.close());
  await revised.send("another");
  assert.match(prompts[1] ?? "", /Updated guidance/);
  assert.doesNotMatch(prompts[1] ?? "", /local conventions/);
  assert.deepEqual(notes(await revised.history()), [path, path]);
});

test("authorized file and range reads progressively add applicable project instructions", async (t: TestContext): Promise<void> => {
  const dir = await temporaryProject(t);
  const root = join(dir, "AGENTS.md");
  const source = join(dir, "src", "AGENTS.md");
  const local = join(dir, "src", "lib", "AGENTS.md");
  await mkdir(join(dir, "src", "lib"), { recursive: true });
  await mkdir(join(dir, "sibling"));
  await writeFile(root, "Project guidance");
  await writeFile(source, "Source guidance");
  await writeFile(local, "Library guidance");
  await writeFile(join(dir, "sibling", "AGENTS.md"), "Sibling guidance");
  await writeFile(join(dir, "src", "lib", "code"), "hello");
  const { models, faux } = fauxModels();
  const chat = await openChat(new SessionStore("nested", dir), models, {
    permissions: { mode: "allow-from-base" },
    hooks: {
      preTool(call: ToolHookCall): { arguments: { path: string } } | undefined {
        if (call.name === "read_file") return { arguments: { path: "src/lib/code" } };
        return undefined;
      },
    },
  });
  t.after((): Promise<void> => chat.close());
  const prompts: (string | undefined)[] = [];
  const inspect = (context: TranscriptContext): AssistantMessage => {
    prompts.push(developer(context));
    return fauxAssistantMessage("ok");
  };
  const range = { path: "src/lib/code", startLine: 1, endLine: 1 };
  let initial: string | undefined;
  let updateAfterRead = false;
  faux.setResponses([
    (context: TranscriptContext): AssistantMessage => {
      initial = developer(context);
      return fauxAssistantMessage(
        [fauxUse("read_file", { path: "original" }), fauxUse("read_content", range)],
        { stopReason: "toolUse" },
      );
    },
    (context: TranscriptContext): AssistantMessage => {
      const update = context.messages.findIndex(
        (message: TranscriptContext["messages"][number]): boolean =>
          message.role === "system" &&
          !!message.sections?.["project-instructions"]?.includes("Library guidance"),
      );
      const result = context.messages.findIndex(
        (message: TranscriptContext["messages"][number]): boolean => message.role === "toolResult",
      );
      updateAfterRead = result >= 0 && update > result;
      return inspect(context);
    },
    fauxAssistantMessage(fauxUse("read_content", range), { stopReason: "toolUse" }),
    inspect,
    inspect,
  ]);
  await chat.send("read");
  assert.match(initial ?? "", /Project guidance/);
  assert.doesNotMatch(initial ?? "", /Source guidance|Library guidance/);
  assert.equal(updateAfterRead, true);
  assert.match(prompts[0] ?? "", /Project guidance/);
  assert.match(prompts[0] ?? "", /Project guidance[\s\S]*Source guidance[\s\S]*Library guidance/);
  assert.doesNotMatch(prompts[0] ?? "", /Sibling guidance/);
  assert.deepEqual(notes(await chat.history()), [root, source, local]);
  await writeFile(local, "Revised instructions");
  await chat.send("read range");
  assert.match(prompts[1] ?? "", /Project guidance/);
  assert.match(prompts[1] ?? "", /Source guidance[\s\S]*Revised instructions/);
  assert.doesNotMatch(prompts[1] ?? "", /Library guidance/);
  assert.deepEqual(notes(await chat.history()), [root, source, local, local]);
  await chat.reset();
  assert.deepEqual(notes(await chat.history()), [root]);
  await chat.send("reset");
  assert.match(prompts[2] ?? "", /Project guidance/);
  assert.doesNotMatch(prompts[2] ?? "", /Source guidance|Revised instructions/);
});

test("denied and failed reads, symlinks and ignored instruction files never inject guidance", async (t: TestContext): Promise<void> => {
  const dir = await temporaryProject(t);
  await writeFile(join(dir, ".gitignore"), "/AGENTS.md\nignored/AGENTS.md\n");
  await writeFile(join(dir, "AGENTS.md"), "hidden");
  for (const name of ["denied", "missing", "ignored", "link", "hardlink"]) {
    await mkdir(join(dir, name));
    if (name !== "missing") await writeFile(join(dir, name, "code"), "content");
    const path = join(dir, name, "AGENTS.md");
    if (name === "link") await symlink(join(dir, "AGENTS.md"), path);
    else if (name === "hardlink") await link(join(dir, "AGENTS.md"), path);
    else await writeFile(path, "hidden");
  }
  const external = await temporaryProject(t);
  await writeFile(join(external, "AGENTS.md"), "External guidance");
  await writeFile(join(external, "code"), "external content");
  const { models, faux } = fauxModels();
  const chat = await openChat(new SessionStore("safety", dir), models, {
    permissions: { mode: "by-tool", rules: new Map([["read_file", "allow"]]) },
  });
  t.after((): Promise<void> => chat.close());
  let prompt: string | undefined;
  faux.setResponses([
    fauxAssistantMessage(
      [
        fauxUse("read_content", { path: "denied/code", startLine: 1, endLine: 1 }),
        fauxUse("read_file", { path: "missing/code" }),
        fauxUse("read_file", { path: "ignored/code" }),
        fauxUse("read_file", { path: "link/code" }),
        fauxUse("read_file", { path: "hardlink/code" }),
        fauxUse("read_file", { path: join(external, "code") }),
      ],
      { stopReason: "toolUse" },
    ),
    (context: TranscriptContext): AssistantMessage => {
      prompt = developer(context);
      return fauxAssistantMessage("ok");
    },
  ]);
  await chat.send("try");
  assert.equal(prompt, undefined);
  assert.deepEqual(notes(await chat.history()), []);
});

test("ask mode prompts for project instruction reads, ordinary reads and aliases", async (t: TestContext): Promise<void> => {
  const dir = await temporaryProject(t);
  await mkdir(join(dir, "src"));
  const root = join(dir, "AGENTS.md");
  const local = join(dir, "src", "AGENTS.md");
  await writeFile(root, "Root guidance");
  await writeFile(local, "Nested guidance");
  await writeFile(join(dir, "src", "code"), "content");
  await symlink(local, join(dir, "alias"));
  const external = await temporaryProject(t);
  await writeFile(join(external, "AGENTS.md"), "External guidance");
  const { models, faux } = fauxModels();
  const chat = await openChat(new SessionStore("automatic", dir), models, {
    permissions: { mode: "ask" },
  });
  t.after((): Promise<void> => chat.close());
  const requested: ToolHookCall[] = [];
  chat.permissions.prompt = async (call: ToolHookCall): Promise<"once" | "deny"> => {
    requested.push(call);
    return requested.length <= 2 ? "once" : "deny";
  };
  const prompts: (string | undefined)[] = [];
  faux.setResponses([
    (context: TranscriptContext): AssistantMessage => {
      prompts.push(developer(context));
      return fauxAssistantMessage(fauxUse("read_file", { path: "src/AGENTS.md" }), {
        stopReason: "toolUse",
      });
    },
    (context: TranscriptContext): AssistantMessage => {
      prompts.push(developer(context));
      return fauxAssistantMessage(
        [
          fauxUse("read_content", { path: "src/AGENTS.md", startLine: 1, endLine: 1 }),
          fauxUse("read_file", { path: "src/code" }),
          fauxUse("read_file", { path: "alias" }),
          fauxUse("read_file", { path: join(external, "AGENTS.md") }),
        ],
        { stopReason: "toolUse" },
      );
    },
    (context: TranscriptContext): AssistantMessage => {
      prompts.push(developer(context));
      assert.match(
        JSON.stringify(
          context.messages.filter(
            (message: TranscriptContext["messages"][number]): boolean =>
              message.role === "toolResult",
          ),
        ),
        /Nested guidance/,
      );
      return fauxAssistantMessage("ok");
    },
  ]);
  await chat.send("read the code and instructions");
  assert.match(prompts[0] ?? "", /Root guidance/);
  assert.doesNotMatch(prompts[0] ?? "", /Nested guidance/);
  assert.match(prompts[1] ?? "", /Nested guidance/);
  assert.equal(prompts[2], prompts[1]);
  assert.deepEqual(notes(await chat.history()), [root, local]);
  assert.deepEqual(
    requested.map((call: ToolHookCall): unknown => call.arguments["path"]),
    [local, local, join(dir, "src", "code"), local, join(external, "AGENTS.md")],
  );
});

test("restored nested guidance is revalidated independently of tool permissions", async (t: TestContext): Promise<void> => {
  const dir = await temporaryProject(t);
  await mkdir(join(dir, "src"));
  const root = join(dir, "AGENTS.md");
  const local = join(dir, "src", "AGENTS.md");
  await writeFile(root, "Root guidance");
  await writeFile(local, "Original nested guidance");
  await writeFile(join(dir, "src", "code"), "content");
  const { models, faux } = fauxModels();
  const storage = new SessionStore("restored", dir);
  const options = { permissions: { mode: "allow-from-base" as const } };
  const first = await openChat(storage, models, options);
  faux.setResponses([
    fauxAssistantMessage(fauxUse("read_file", { path: "src/code" }), { stopReason: "toolUse" }),
    fauxAssistantMessage("ok"),
  ]);
  await first.send("read");
  await first.close();
  await writeFile(local, "Revised nested guidance");
  const prompts: (string | undefined)[] = [];
  const inspect = (context: TranscriptContext): AssistantMessage => {
    prompts.push(developer(context));
    return fauxAssistantMessage("ok");
  };
  faux.setResponses([inspect, inspect, inspect, inspect]);
  const restored = await openChat(storage, models, options);
  t.after((): Promise<void> => restored.close());
  await restored.send("continue");
  assert.match(prompts[0] ?? "", /Revised nested guidance/);
  assert.doesNotMatch(prompts[0] ?? "", /Original nested guidance/);
  assert.deepEqual(notes(await restored.history()), [root, local, local]);
  restored.permissions.setMode("deny-all");
  await restored.send("continue without files");
  assert.match(prompts[1] ?? "", /Revised nested guidance/);
  restored.permissions.setMode("allow-from-base");
  await restored.send("continue");
  assert.match(prompts[2] ?? "", /Revised nested guidance/);
  assert.deepEqual(notes(await restored.history()), [root, local, local]);
  await restored.close();
  const external = await temporaryProject(t);
  await writeFile(join(external, "AGENTS.md"), "External guidance");
  await rename(join(dir, "src"), join(dir, "old"));
  await symlink(external, join(dir, "src"));
  const reopened = await openChat(storage, models, { permissions: { mode: "deny-all" } });
  t.after((): Promise<void> => reopened.close());
  await reopened.send("continue without file tools");
  assert.match(prompts[3] ?? "", /Root guidance/);
  assert.doesNotMatch(prompts[3] ?? "", /Revised nested guidance|External guidance/);
});

test("legacy sessions reopen and discard stale instruction paths before enforcing current limits", async (t: TestContext): Promise<void> => {
  const dir = await temporaryProject(t);
  const external = await temporaryProject(t);
  await mkdir(join(dir, "src"));
  const rootPath = join(dir, "AGENTS.md");
  const local = join(dir, "src", "AGENTS.md");
  await writeFile(rootPath, "Root guidance");
  await writeFile(local, "Current nested guidance");
  await writeFile(join(external, "AGENTS.md"), "External guidance");
  const { models, faux } = fauxModels();
  const storage = new SessionStore("legacy", dir);
  const legacy = await ChatConversation.open(storage, models, {});
  try {
    const { root } = await legacy.activate();
    await root.commit(async (tx: Tx): Promise<void> => {
      const state = await tx.doc(guidanceDocument, root.id);
      state.files[local] = "Old nested guidance";
      state.files[join(dir, "deleted", "AGENTS.md")] = "x".repeat(1024 * 1024 + 1);
      state.files[join(external, "AGENTS.md")] = "External guidance";
    }, ctx);
  } finally {
    await legacy.close();
  }
  const restored = await ChatConversation.open(storage, models, {
    permissions: { mode: "deny-all" },
  });
  t.after((): Promise<void> => restored.close());
  let prompt: string | undefined;
  faux.setResponses([
    (context: TranscriptContext): AssistantMessage => {
      prompt = developer(context);
      return fauxAssistantMessage("ok");
    },
  ]);
  await new TurnRunner(restored).run({ kind: "message", text: "Continue" });
  assert.match(prompt ?? "", /Root guidance[\s\S]*Current nested guidance/);
  assert.doesNotMatch(prompt ?? "", /External guidance|Old nested guidance/);
  assert.deepEqual(notes(await restored.history()), [rootPath, local]);
  const { root, harness } = await restored.activate();
  assert.deepEqual((await harness.snapshot(guidanceDocument, root.id, ctx))?.files, {
    [rootPath]: "Root guidance",
    [local]: "Current nested guidance",
  });
});

test("child file reads add scoped guidance to the child and mirror its timeline note", async (t: TestContext): Promise<void> => {
  const dir = await temporaryProject(t);
  const path = join(dir, "sub", "AGENTS.md");
  await mkdir(join(dir, "sub"));
  await writeFile(join(dir, "AGENTS.md"), "Common");
  await writeFile(path, "Child instructions");
  await writeFile(join(dir, "sub", "file"), "abc");
  const { models, faux } = fauxModels();
  const chat = await openChat(new SessionStore("child", dir), models, {
    permissions: { mode: "allow-all" },
  });
  t.after((): Promise<void> => chat.close());
  const prompts: (string | undefined)[] = [];
  faux.setResponses([
    fauxAssistantMessage(fauxUse("subagent", { action: "spawn", task: "child" }), {
      stopReason: "toolUse",
    }),
    (context: TranscriptContext): AssistantMessage => {
      prompts.push(developer(context));
      return fauxAssistantMessage(fauxUse("read_file", { path: "sub/file" }), {
        stopReason: "toolUse",
      });
    },
    (context: TranscriptContext): AssistantMessage => {
      prompts.push(developer(context));
      return fauxAssistantMessage("child done");
    },
    (context: TranscriptContext): AssistantMessage => {
      prompts.push(developer(context));
      return fauxAssistantMessage("done");
    },
  ]);
  await chat.send("go");
  assert.match(prompts[0] ?? "", /Common/);
  assert.match(prompts[1] ?? "", /Common[\s\S]*Child instructions/);
  assert.equal(prompts[2], prompts[0]);
  const tree = await chat.agents("root");
  const child = tree.nodes[1];
  assert.ok(child);
  assert.deepEqual(notes(tree.lines), [join(dir, "AGENTS.md"), path]);
  assert.deepEqual(notes((await chat.agents(child.name)).lines), notes(tree.lines));
});

test("goal reviewer sees applicable project guidance and tool evidence after the full turn", async (t: TestContext): Promise<void> => {
  const dir = await temporaryProject(t);
  await mkdir(join(dir, "src"));
  await writeFile(join(dir, "AGENTS.md"), "Project review rule");
  await writeFile(join(dir, "src", "AGENTS.md"), "Nested review rule");
  await writeFile(join(dir, "src", "code"), "Reviewed evidence");
  const { models, faux } = fauxModels();
  const storage = new SessionStore("goal", dir);
  const chat = await openChat(storage, models, {
    permissions: { mode: "allow-from-base" },
  });
  let guidance: string | undefined;
  let evidence = "";
  faux.setResponses([
    fauxAssistantMessage(fauxUse("read_file", { path: "src/code" }), {
      stopReason: "toolUse",
    }),
    fauxAssistantMessage("Read the file"),
    (context: TranscriptContext): AssistantMessage => {
      guidance = developer(context);
      evidence = JSON.stringify(context.messages);
      return fauxAssistantMessage('{"status":"complete"}');
    },
  ]);
  try {
    await chat.goal("Read the file");
    assert.match(guidance ?? "", /Project review rule/);
    assert.match(guidance ?? "", /Nested review rule/);
    assert.match(evidence, /Reviewed evidence/);
  } finally {
    await chat.close();
  }
  const resumed = await openChat(storage, models);
  t.after((): Promise<void> => resumed.close());
  const history = await resumed.history();
  assert.equal(history.at(-1)?.text, "Read the file");
  assert.deepEqual(
    history.find((line: Line): boolean => line.role === "user"),
    {
      role: "user",
      text: "Read the file",
      goal: "start",
    },
  );
  const reviewer = (await resumed.agents("root")).nodes[1];
  assert.ok(reviewer);
  assert.equal((await resumed.agents(reviewer.name)).lines.at(-1)?.text, '{"status":"complete"}');
});
