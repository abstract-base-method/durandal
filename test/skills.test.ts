import assert from "node:assert/strict";
import { mkdir, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { type TestContext, test } from "node:test";
import {
  type AssistantMessage,
  fauxAssistantMessage,
  type TranscriptContext,
} from "@earendil-works/pi-ai";
import type { Skill } from "@earendil-works/pi-coding-agent";
import type { ToolHookCall } from "@earendil-works/pi-durable";
import { SessionStore } from "../src/chat/session-store.ts";
import { discoverSkills } from "../src/chat/skills.ts";
import { openChat } from "../src/chat.ts";
import { fauxModels, fauxUse } from "./faux-models.ts";
import { temporaryProject } from "./temporary-project.ts";

async function install(base: string, name: string, fields: string): Promise<string> {
  const path = join(base, ".agents", "skills", name, "SKILL.md");
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `---\nname: ${name}\n${fields}\n---\nBody of ${name}`);
  return path;
}

test("skill discovery parses YAML and prefers valid project skills over personal ones", async (t: TestContext): Promise<void> => {
  const project = await temporaryProject(t);
  const home = await temporaryProject(t);
  await install(home, "review", "description: Personal review");
  const other = await install(home, "build", "description: Personal build");
  await install(project, "build", "description: []");
  const review = await install(
    project,
    "review",
    `description: >-
  Review code:
  look for bugs.
license: MIT
compatibility: Requires Git
metadata:
  version: "2.1"
allowed-tools: read_file write_file`,
  );
  const skills = await discoverSkills(project, undefined, home);
  assert.deepEqual(
    skills.map(({ name, description, filePath }: Skill): string[] => [name, description, filePath]),
    [
      ["build", "Personal build", other],
      ["review", "Review code: look for bugs.", review],
    ],
  );
});

test("malformed, mismatched, ignored and linked skills never enter the catalog", async (t: TestContext): Promise<void> => {
  const dir = await temporaryProject(t);
  const root = join(dir, ".agents", "skills");
  for (const name of [
    "bad--name",
    "-lead",
    "trailing-",
    "Upper",
    "x".repeat(65),
    "ignored",
    "hidden",
  ]) {
    await install(dir, name, "description: Invalid");
  }
  await writeFile(join(dir, ".gitignore"), "ignored/\n.agents/skills/hidden/SKILL.md\n");
  await install(dir, "empty", 'description: "  "');
  await install(dir, "invalid", "description: [broken");
  await install(dir, "long", `description: ${"x".repeat(1025)}`);
  await install(dir, "compat", `description: Example\ncompatibility: ${"x".repeat(501)}`);
  await install(dir, "meta", "description: Example\nmetadata: {version: 1}");
  const missing = await install(dir, "missing", "description: Missing name");
  await writeFile(missing, "---\ndescription: Missing name\n---");
  const unclosed = await install(dir, "unclosed", "description: Incomplete");
  await writeFile(unclosed, "---\nname: unclosed\ndescription: Incomplete\n");
  await install(dir, "huge", `description: OK\n# ${"x".repeat(65536)}`);
  const path = await install(dir, "wrong", "description: Example");
  await writeFile(path, "---\nname: mismatch\ndescription: Wrong directory\n---");
  const outside = await temporaryProject(t);
  const link = await install(outside, "link", "description: Outside");
  await symlink(dirname(link), join(root, "link"));
  await mkdir(join(root, "file"));
  await symlink(
    await install(outside, "file", "description: External"),
    join(root, "file", "SKILL.md"),
  );
  const valid = await install(dir, "good-2", "description: OK");
  await writeFile(valid, "\uFEFF---\r\nname: good-2\r\ndescription: OK\r\n---\r\nBody");
  const skills = await discoverSkills(dir, undefined, dir);
  assert.deepEqual(
    skills.map((skill: Skill): string => skill.name),
    ["good-2"],
  );
});

test("agents see escaped skill metadata first, then only the resources they read", async (t: TestContext): Promise<void> => {
  const dir = await temporaryProject(t);
  const path = await install(dir, "code-review", "description: 'Review <code> & tests'");
  const resource = join(dirname(path), "references", "rules.md");
  await mkdir(dirname(resource));
  await writeFile(resource, "Reference material");
  const { models, faux } = fauxModels();
  const chat = await openChat(new SessionStore("skills", dir), models);
  t.after((): Promise<void> => chat.close());
  assert.equal(chat.skills.get("code-review"), "Review <code> & tests");
  const requests: string[] = [];
  faux.setResponses([
    (context: TranscriptContext): AssistantMessage => {
      requests.push(JSON.stringify(context.messages));
      return fauxAssistantMessage(fauxUse("read_file", { path }), { stopReason: "toolUse" });
    },
    (context: TranscriptContext): AssistantMessage => {
      requests.push(JSON.stringify(context.messages));
      return fauxAssistantMessage(fauxUse("read_file", { path: resource }), {
        stopReason: "toolUse",
      });
    },
    (context: TranscriptContext): AssistantMessage => {
      requests.push(JSON.stringify(context.messages));
      return fauxAssistantMessage("Done");
    },
  ]);
  await chat.send("Review my changes");
  const initial = requests[0] ?? "";
  assert.match(initial, /<name>code-review<\/name>/);
  assert.match(initial, /Review &lt;code&gt; &amp; tests/);
  assert.ok(initial.includes(`<location>${path}</location>`));
  assert.doesNotMatch(initial, /Body of code-review|Reference material/);
  assert.match(requests[1] ?? "", /Body of code-review/);
  assert.doesNotMatch(requests[1] ?? "", /Reference material/);
  assert.match(requests[2] ?? "", /Reference material/);
});

test("skill discovery remains automatic and ask mode gates all manifest reads", async (t: TestContext): Promise<void> => {
  const dir = await temporaryProject(t);
  const home = await temporaryProject(t);
  const originalHome = process.env["HOME"];
  Object.assign(process.env, { HOME: home });
  t.after((): void => {
    if (originalHome === undefined) Reflect.deleteProperty(process.env, "HOME");
    else Object.assign(process.env, { HOME: originalHome });
  });
  const path = await install(
    dir,
    "sample",
    "description: Skill example\nallowed-tools: read_file write_file",
  );
  const personal = await install(home, "personal", "description: Personal example");
  const resource = join(dirname(path), "reference.md");
  await writeFile(resource, "Private reference");
  const unknown = join(dir, "SKILL.md");
  await writeFile(unknown, "Unregistered skill");
  const { models, faux } = fauxModels();
  const chat = await openChat(new SessionStore("permissions", dir), models, {
    permissions: { mode: "deny-all" },
  });
  t.after((): Promise<void> => chat.close());
  const requested: ToolHookCall[] = [];
  chat.permissions.prompt = async (call: ToolHookCall): Promise<"deny"> => {
    requested.push(call);
    return "deny";
  };
  const prompts: string[] = [];
  const check = (context: TranscriptContext): AssistantMessage => {
    prompts.push(JSON.stringify(context.messages));
    return fauxAssistantMessage("OK");
  };
  faux.setResponses([
    check,
    fauxAssistantMessage(
      [
        fauxUse("read_file", { path }),
        fauxUse("read_file", { path: personal }),
        fauxUse("read_content", { path, startLine: 1, endLine: 2 }),
        fauxUse("read_file", { path: resource }),
        fauxUse("read_file", { path: unknown }),
        fauxUse("write_file", { path: resource, content: "Overwrite" }),
      ],
      { stopReason: "toolUse" },
    ),
    check,
  ]);
  assert.equal(chat.skills.get("sample"), "Skill example");
  assert.equal(chat.skills.get("personal"), "Personal example");
  await chat.send("Explain");
  assert.match(prompts[0] ?? "", /Skill example/);
  assert.doesNotMatch(prompts[0] ?? "", /Body of sample/);
  chat.permissions.setMode("ask");
  await chat.send("Use sample");
  assert.equal(chat.skills.get("sample"), "Skill example");
  assert.match(prompts[1] ?? "", /Skill example/);
  assert.match(prompts[1] ?? "", /Permission denied for read_file/);
  assert.doesNotMatch(prompts[1] ?? "", /Body of sample/);
  assert.doesNotMatch(prompts[1] ?? "", /Body of personal/);
  assert.doesNotMatch(prompts[1] ?? "", /Private reference|Unregistered skill/);
  assert.deepEqual(
    requested.map((call: ToolHookCall): string => call.name),
    ["read_file", "read_file", "read_content", "read_file", "read_file", "write_file"],
  );
  assert.deepEqual(
    requested.map((call: ToolHookCall): unknown => call.arguments["path"]),
    [path, personal, path, resource, unknown, resource],
  );
});

test("child agents can discover a skill without sharing its body with the parent", async (t: TestContext): Promise<void> => {
  const dir = await temporaryProject(t);
  const path = await install(dir, "inspect", "description: Examine changes");
  const { models, faux } = fauxModels();
  const chat = await openChat(new SessionStore("child", dir), models, {
    permissions: { mode: "allow-all" },
  });
  t.after((): Promise<void> => chat.close());
  const prompts: string[] = [];
  const finish = (context: TranscriptContext): AssistantMessage => {
    prompts.push(JSON.stringify(context.messages));
    return fauxAssistantMessage("Done");
  };
  faux.setResponses([
    fauxAssistantMessage(fauxUse("subagent", { action: "spawn", task: "Inspect" }), {
      stopReason: "toolUse",
    }),
    (context: TranscriptContext): AssistantMessage => {
      prompts.push(JSON.stringify(context.messages));
      return fauxAssistantMessage(fauxUse("read_file", { path }), { stopReason: "toolUse" });
    },
    finish,
    finish,
  ]);
  await chat.send("Delegate");
  assert.match(prompts[0] ?? "", /Examine changes/);
  assert.doesNotMatch(prompts[0] ?? "", /Body of inspect/);
  assert.match(prompts[1] ?? "", /Body of inspect/);
  assert.doesNotMatch(prompts[2] ?? "", /Body of inspect/);
});
