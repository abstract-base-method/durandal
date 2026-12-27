import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import {
  type AssistantMessage,
  fauxAssistantMessage,
  type TranscriptContext,
} from "@earendil-works/pi-ai";
import type { ToolHookCall } from "@earendil-works/pi-durable";
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import type { Line } from "../src/chat/line.ts";
import { SessionStore } from "../src/chat/session-store.ts";
import { openChat } from "../src/chat.ts";
import { Transcript } from "../src/ui/transcript.ts";
import { fauxModels, fauxUse } from "./faux-models.ts";
import { temporaryProject } from "./temporary-project.ts";

function developer({ messages }: TranscriptContext): string | undefined {
  let current: string | undefined;
  for (const message of messages) {
    if (message.role !== "system") continue;
    const { developer: value } = message.sections ?? {};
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
    `instructed by ${path}`,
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
    `<developer>\nInstructions from ${path}\nUse local conventions.\n</developer>`,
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

test("file and range reads load directory instructions once, update them and reset cleanly", async (t: TestContext): Promise<void> => {
  const dir = await temporaryProject(t);
  const root = join(dir, "AGENTS.md");
  const local = join(dir, "src", "AGENTS.md");
  await mkdir(join(dir, "src"));
  await writeFile(root, "Project guidance");
  await writeFile(local, "Source guidance");
  await writeFile(join(dir, "src", "code"), "hello");
  const { models, faux } = fauxModels();
  const chat = await openChat(new SessionStore("nested", dir), models, {
    permissions: { mode: "allow-from-base" },
    hooks: {
      preTool(call: ToolHookCall): { arguments: { path: string } } | undefined {
        if (call.name === "read_file") return { arguments: { path: "src/code" } };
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
  const range = { path: "src/code", startLine: 1, endLine: 1 };
  faux.setResponses([
    fauxAssistantMessage(
      [fauxUse("read_file", { path: "original" }), fauxUse("read_content", range)],
      { stopReason: "toolUse" },
    ),
    inspect,
    fauxAssistantMessage(fauxUse("read_content", range), { stopReason: "toolUse" }),
    inspect,
    inspect,
  ]);
  await chat.send("read");
  assert.match(prompts[0] ?? "", /Project guidance[\s\S]*Source guidance/);
  assert.deepEqual(notes(await chat.history()), [root, local]);
  await writeFile(local, "Revised instructions");
  await chat.send("read range");
  assert.match(prompts[1] ?? "", /Revised instructions/);
  assert.doesNotMatch(prompts[1] ?? "", /Source guidance/);
  assert.deepEqual(notes(await chat.history()), [root, local, local]);
  await chat.reset();
  assert.deepEqual(notes(await chat.history()), [root]);
  await chat.send("reset");
  assert.match(prompts[2] ?? "", /Project guidance/);
  assert.doesNotMatch(prompts[2] ?? "", /Revised instructions/);
});

test("denied and failed reads, symlinks and ignored instruction files never inject guidance", async (t: TestContext): Promise<void> => {
  const dir = await temporaryProject(t);
  await writeFile(join(dir, ".gitignore"), "/AGENTS.md\nignored/AGENTS.md\n");
  await writeFile(join(dir, "AGENTS.md"), "hidden");
  for (const name of ["denied", "missing", "ignored", "link"]) {
    await mkdir(join(dir, name));
    if (name !== "missing") await writeFile(join(dir, name, "code"), "content");
    const path = join(dir, name, "AGENTS.md");
    if (name === "link") await symlink(join(dir, "AGENTS.md"), path);
    else await writeFile(path, "hidden");
  }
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

test("a child's reads annotate both timelines and update only its own model context", async (t: TestContext): Promise<void> => {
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
  assert.match(prompts[1] ?? "", /Child instructions/);
  assert.equal(prompts[2], prompts[0]);
  const tree = await chat.agents("root");
  const child = tree.nodes[1];
  assert.ok(child);
  assert.deepEqual(notes(tree.lines), [join(dir, "AGENTS.md"), path]);
  assert.deepEqual(notes((await chat.agents(child.name)).lines), notes(tree.lines));
});

test("goal reviewer sees project and directory guidance and tool evidence after the full turn", async (t: TestContext): Promise<void> => {
  const dir = await temporaryProject(t);
  await mkdir(join(dir, "src"));
  await writeFile(join(dir, "AGENTS.md"), "Project review rule");
  await writeFile(join(dir, "src", "AGENTS.md"), "Nested review rule");
  await writeFile(join(dir, "src", "code"), "Reviewed evidence");
  const { models, faux } = fauxModels();
  const storage = new SessionStore("goal", dir);
  const chat = await openChat(storage, models, { permissions: { mode: "allow-from-base" } });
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
    assert.match(guidance ?? "", /Project review rule[\s\S]*Nested review rule/);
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
