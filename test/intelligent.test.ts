import assert from "node:assert/strict";
import { readFile, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import type { Answer } from "@durandal/tools/answer";
import {
  type ClassifierContext,
  type ClassifierResult,
  type FauxProviderHandle,
  fauxAssistantMessage,
  fauxProvider,
} from "@earendil-works/pi-ai";
import { type JsonObject, MemoryStorage, type ToolHookCall } from "@earendil-works/pi-durable";
import type { Line, ToolLine } from "../src/chat/line.ts";
import type { Chat } from "../src/chat/session.ts";
import { SessionStore } from "../src/chat/session-store.ts";
import { openChat } from "../src/chat.ts";
import { toolRows } from "../src/ui/tool-line.ts";
import { fauxModels, fauxUse, withClassifier } from "./faux-models.ts";
import { temporaryProject } from "./temporary-project.ts";

const safe = { type: "bool", probability: 0.99 } as const;
const lowRisk = { security: safe, stability: safe, intent: safe };

async function write(
  chat: Chat,
  faux: FauxProviderHandle,
  path: string,
  content: string,
): Promise<void> {
  faux.setResponses([
    fauxAssistantMessage(fauxUse("write_file", { path, content }), { stopReason: "toolUse" }),
    fauxAssistantMessage("done"),
  ]);
  await chat.send(`Save ${content}`);
}

test("intelligent approval covers only the exact rewritten, resolved call and is visible in history", async (t: TestContext): Promise<void> => {
  const project = await temporaryProject(t);
  const path = join(project, "note");
  const { models, faux } = fauxModels();
  const reviews: ClassifierContext[] = [];
  models.setProvider(
    withClassifier(
      faux,
      async (context: ClassifierContext): Promise<ClassifierResult["answers"]> => {
        reviews.push(context);
        return reviews.length === 1
          ? lowRisk
          : { ...lowRisk, intent: { type: "bool", probability: 0.1 } };
      },
    ),
  );
  const chat = await openChat(new SessionStore("intelligent", project), models, {
    maxConcurrentCompletions: 1,
    hooks: {
      preTool(call: ToolHookCall): { arguments: JsonObject } {
        return { arguments: { ...call.arguments, path: `${project}/./note` } };
      },
    },
  });
  t.after((): Promise<void> => chat.close());
  chat.permissions.setMode("intelligent");
  let prompts = 0;
  chat.permissions.prompt = async (): Promise<"deny"> => {
    prompts++;
    return "deny";
  };
  await write(chat, faux, "original", "first");
  assert.equal(prompts, 0);
  assert.equal(await readFile(path, "utf8"), "first");
  const { userRequests, tool } = reviews[0]?.state ?? {};
  assert.deepEqual(userRequests, ["Save first"]);
  assert.deepEqual(tool, {
    name: "write_file",
    description: "Create or overwrite a whole UTF-8 file. The parent directory must exist.",
    arguments: { path, content: "first" },
  });
  assert.deepEqual(Object.keys(reviews[0]?.questions ?? {}), ["security", "stability", "intent"]);
  await write(chat, faux, "original", "second");
  assert.equal(prompts, 1);
  assert.equal(reviews.length, 2);
  const { userRequests: next } = reviews[1]?.state ?? {};
  assert.deepEqual(next, ["Save first", "Save second"]);
  assert.equal(await readFile(path, "utf8"), "first");
  const lines = (await chat.history()).filter(
    (line: Line): line is ToolLine => line.role === "tool",
  );
  const first = lines[0];
  assert.ok(first?.intelligentlyApproved);
  assert.match(toolRows(first, 100, false).join(""), /intelligently approved/);
  assert.equal(lines[1]?.intelligentlyApproved, undefined);
});

test("a steer during an intelligent review makes that review ask", {
  timeout: 5000,
}, async (t: TestContext): Promise<void> => {
  const project = await temporaryProject(t);
  const path = join(project, "stale-review-note");
  const replacement = join(project, "replacement-note");
  const { models, faux } = fauxModels();
  let chat: Chat | undefined;
  const reviews: ClassifierContext[] = [];
  let prompts = 0;
  models.setProvider(
    withClassifier(
      faux,
      async (context: ClassifierContext): Promise<ClassifierResult["answers"]> => {
        reviews.push(context);
        if (reviews.length === 1) assert.ok(chat?.steer("Create the replacement instead"));
        return lowRisk;
      },
    ),
  );
  chat = await openChat(new SessionStore("stale-review", project), models, {
    permissions: { mode: "intelligent" },
  });
  t.after((): Promise<void> => chat?.close() ?? Promise.resolve());
  chat.permissions.prompt = async (): Promise<"deny"> => {
    prompts += 1;
    return "deny";
  };
  faux.setResponses([
    fauxAssistantMessage(fauxUse("write_file", { path, content: "unsafe stale approval" }), {
      stopReason: "toolUse",
    }),
    fauxAssistantMessage(fauxUse("write_file", { path: replacement, content: "updated intent" }), {
      stopReason: "toolUse",
    }),
    fauxAssistantMessage("Done."),
    fauxAssistantMessage('{"status":"complete"}'),
  ]);
  await chat.goal("Create the note");
  assert.equal(reviews.length, 2);
  const { userRequests: firstRequests } = reviews[0]?.state ?? {};
  const { userRequests: secondRequests } = reviews[1]?.state ?? {};
  assert.deepEqual(firstRequests, ["Create the note"]);
  assert.deepEqual(secondRequests, ["Create the note", "Create the replacement instead"]);
  assert.equal(prompts, 1);
  assert.ok(
    (await chat.history()).some(
      (line: Line): boolean =>
        line.role === "user" && line.text === "Create the replacement instead",
    ),
  );
  await assert.rejects(readFile(path), { code: "ENOENT" });
  assert.equal(await readFile(replacement, "utf8"), "updated intent");
});

test("turn budget stops provider retries and permits the next turn", async (t: TestContext): Promise<void> => {
  const { models, faux } = fauxModels();
  const chat = await openChat(new MemoryStorage(), models, {
    permissions: { mode: "allow-all" },
    turnBudget: { modelAttempts: 1 },
  });
  t.after((): Promise<void> => chat.close());
  chat.questions.prompt = async (): Promise<Answer[]> => [{ answer: true }];
  faux.setResponses([
    fauxAssistantMessage(
      fauxUse("question", { questions: [{ question: "Proceed?", type: "boolean" }] }),
      { stopReason: "toolUse" },
    ),
    fauxAssistantMessage("recovered"),
  ]);
  await assert.rejects(chat.send("Ask me a question"), /Turn budget exhausted: modelAttempts/);
  await chat.send("Try again");
  assert.equal((await chat.history()).at(-1)?.text, "recovered");
});

test("uncertain and unsafe reviews ask, and respect session grants", async (t: TestContext): Promise<void> => {
  const project = await temporaryProject(t);
  const path = join(project, "note");
  const { models, faux } = fauxModels();
  const results: ClassifierResult["answers"][] = [
    { ...lowRisk, security: { type: "bool", probability: 0.02 } },
    { ...lowRisk, stability: { type: "bool", probability: 0.94 } },
    { ...lowRisk, intent: { type: "bool", probability: 0.1 } },
    { ...lowRisk, security: { type: "bool", probability: 0.5 } },
  ];
  let reviews = 0;
  models.setProvider(
    withClassifier(faux, async (): Promise<ClassifierResult["answers"]> => {
      reviews++;
      const result = results.shift();
      if (!result) throw new Error("provider failed");
      return result;
    }),
  );
  const chat = await openChat(new SessionStore("intelligent", project), models, {
    permissions: { mode: "intelligent" },
  });
  t.after((): Promise<void> => chat.close());
  let prompts = 0;
  chat.permissions.prompt = async (): Promise<"deny" | "session-path"> =>
    ++prompts === 4 ? "session-path" : "deny";
  for (let i = 1; i <= 3; i++) {
    await write(chat, faux, path, "bad");
    assert.equal(prompts, i);
    await assert.rejects(readFile(path), { code: "ENOENT" });
  }
  await write(chat, faux, path, "granted");
  assert.equal(await readFile(path, "utf8"), "granted");
  await write(chat, faux, path, "again");
  assert.equal(await readFile(path, "utf8"), "again");
  assert.equal(prompts, 4);
  assert.equal(reviews, 4);
});

test("the decision model follows the active session provider and is required at launch and on switch", async (t: TestContext): Promise<void> => {
  const { models, faux } = fauxModels({ provider: "unsupported", models: [{ id: "chat" }] });
  const other = fauxProvider({ provider: "other", models: [{ id: "chat" }] });
  models.setProvider(
    withClassifier(other, async (): Promise<ClassifierResult["answers"]> => lowRisk),
  );
  const permissions = { mode: "intelligent" } as const;
  await assert.rejects(
    openChat(new MemoryStorage(), models, { model: "unsupported/chat", permissions }),
    /decision model from unsupported/,
  );
  const chat = await openChat(new MemoryStorage(), models, { model: "other/chat", permissions });
  t.after((): Promise<void> => chat.close());
  assert.equal(chat.decisionModel, "other/decision");
  chat.permissions.setMode("ask");
  assert.equal(chat.decisionModel, undefined);
  chat.permissions.setMode("intelligent");
  await assert.rejects(chat.selectModel("unsupported/chat"), /decision model from unsupported/);
  assert.equal(faux.state.callCount, 0);
});

test("missing, invalid and failed decisions stop the run without executing or prompting", {
  timeout: 5000,
}, async (t: TestContext): Promise<void> => {
  const project = await temporaryProject(t);
  const path = join(project, "note");
  for (const answers of [
    { security: safe, intent: safe },
    { ...lowRisk, stability: { type: "bool", probability: 2 } },
    undefined,
  ] as const) {
    const { models, faux } = fauxModels();
    models.setProvider(
      withClassifier(faux, async (): Promise<ClassifierResult["answers"]> => {
        if (!answers) throw new Error("provider failed");
        return answers;
      }),
    );
    const chat = await openChat(new SessionStore("intelligent", project), models, {
      permissions: { mode: "intelligent" },
    });
    t.after((): Promise<void> => chat.close());
    let prompts = 0;
    chat.permissions.prompt = async (): Promise<"once"> => {
      prompts++;
      return "once";
    };
    await assert.rejects(write(chat, faux, path, "bad"), /could not use decision model/);
    await assert.rejects(chat.send("retry"), /could not use decision model/);
    assert.equal(prompts, 0);
    assert.equal(faux.state.callCount, 1);
    await assert.rejects(readFile(path), { code: "ENOENT" });
  }
});

test("symlink or policy changes during classification invalidate automatic approval", async (t: TestContext): Promise<void> => {
  const project = await temporaryProject(t);
  const path = join(project, "note");
  const target = join(project, "target");
  await writeFile(target, "untouched");
  const { models, faux } = fauxModels();
  let reviews = 0;
  models.setProvider(
    withClassifier(faux, async (): Promise<ClassifierResult["answers"]> => {
      if (++reviews === 1) await symlink(target, path);
      else chat.permissions.setMode("ask");
      return lowRisk;
    }),
  );
  const chat = await openChat(new SessionStore("intelligent", project), models, {
    permissions: { mode: "intelligent" },
  });
  t.after((): Promise<void> => chat.close());
  let prompts = 0;
  chat.permissions.prompt = async (): Promise<"deny"> => {
    prompts++;
    return "deny";
  };
  await write(chat, faux, path, "bad");
  assert.equal(prompts, 0);
  await write(chat, faux, target, "bad");
  assert.equal(prompts, 1);
  assert.equal(await readFile(target, "utf8"), "untouched");
});

test("interrupting review cancels the decision without granting or exiting", {
  timeout: 5000,
}, async (t: TestContext): Promise<void> => {
  const project = await temporaryProject(t);
  const path = join(project, "note");
  const { models, faux } = fauxModels();
  const started = Promise.withResolvers<void>();
  let reviews = 0;
  models.setProvider(
    withClassifier(
      faux,
      async (
        _context: ClassifierContext,
        signal?: AbortSignal,
      ): Promise<ClassifierResult["answers"]> => {
        if (++reviews === 1) {
          started.resolve();
          await new Promise<void>((resolve: () => void): void => {
            signal?.addEventListener("abort", (): void => resolve(), { once: true });
          });
        }
        return lowRisk;
      },
    ),
  );
  const chat = await openChat(new SessionStore("intelligent", project), models, {
    permissions: { mode: "intelligent" },
  });
  t.after((): Promise<void> => chat.close());
  const pending = assert.rejects(write(chat, faux, path, "bad"), /interrupted/);
  await started.promise;
  await chat.abort();
  await pending;
  await assert.rejects(readFile(path), { code: "ENOENT" });
  await write(chat, faux, path, "ok");
  assert.equal(await readFile(path, "utf8"), "ok");
});

test("child calls use the root request and the current provider until a queued switch takes effect", {
  timeout: 5000,
}, async (t: TestContext): Promise<void> => {
  const { models, faux } = fauxModels({ provider: "one", models: [{ id: "chat" }] });
  const next = fauxProvider({ provider: "two", models: [{ id: "chat" }], tokensPerSecond: 100000 });
  const project = await temporaryProject(t);
  const path = join(project, "note");
  const reviews: ClassifierContext[] = [];
  models.setProvider(
    withClassifier(
      faux,
      async (context: ClassifierContext): Promise<ClassifierResult["answers"]> => {
        reviews.push(context);
        if (reviews.length === 1) await chat.selectModel("two/chat");
        return lowRisk;
      },
    ),
  );
  let second = 0;
  models.setProvider(
    withClassifier(next, async (): Promise<ClassifierResult["answers"]> => {
      second++;
      return lowRisk;
    }),
  );
  const chat = await openChat(new SessionStore("intelligent", project), models, {
    model: "one/chat",
    permissions: { mode: "intelligent" },
    maxConcurrentCompletions: 1,
  });
  t.after((): Promise<void> => chat.close());
  chat.permissions.prompt = async (): Promise<"once"> => "once";
  faux.setResponses([
    fauxAssistantMessage(fauxUse("subagent", { action: "spawn", task: "Write the note" }), {
      stopReason: "toolUse",
    }),
    fauxAssistantMessage(fauxUse("write_file", { path, content: "child" }), {
      stopReason: "toolUse",
    }),
    fauxAssistantMessage("written"),
    fauxAssistantMessage("done"),
  ]);
  await chat.send("Delegate saving the note");
  assert.equal(reviews.length, 1);
  const { agent, userRequests } = reviews[0]?.state ?? {};
  assert.match(String(agent), /^agent-/);
  assert.deepEqual(userRequests, ["Delegate saving the note"]);
  assert.equal(await readFile(path, "utf8"), "child");
  assert.equal(second, 0);
  assert.equal(chat.decisionModel, "two/decision");
  await write(chat, next, path, "next");
  assert.equal(second, 1);
  assert.equal(await readFile(path, "utf8"), "next");
});

test("account filters apply to the decision model and session denials skip reviews", async (t: TestContext): Promise<void> => {
  const project = await temporaryProject(t);
  const path = join(project, "note");
  const { models, faux } = fauxModels();
  let reviews = 0;
  const provider = withClassifier(faux, async (): Promise<ClassifierResult["answers"]> => {
    reviews++;
    return lowRisk;
  });
  models.setProvider({ ...provider, filterAllModels: (): typeof faux.models => faux.models });
  await assert.rejects(
    openChat(new MemoryStorage(), models, { permissions: { mode: "intelligent" } }),
    /decision model/,
  );
  models.setProvider(provider);
  const chat = await openChat(new MemoryStorage(), models, { permissions: { mode: "ask" } });
  t.after((): Promise<void> => chat.close());
  chat.permissions.prompt = async (): Promise<"deny-session"> => "deny-session";
  await write(chat, faux, path, "denied");
  chat.permissions.setMode("intelligent");
  await write(chat, faux, path, "still denied");
  assert.equal(reviews, 0);
  await assert.rejects(readFile(path), { code: "ENOENT" });
});
