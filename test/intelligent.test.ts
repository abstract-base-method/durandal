import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { defaultPolicy } from "@durandal/hooks";
import {
  type ClassifierContext,
  type ClassifierResult,
  type FauxProviderHandle,
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
} from "@earendil-works/pi-ai";
import { type JsonObject, MemoryStorage, type ToolHookCall } from "@earendil-works/pi-durable";
import type { Line, ToolLine } from "../src/chat/line.ts";
import type { ChatOptions } from "../src/chat/options.ts";
import type { Chat } from "../src/chat/session.ts";
import { SessionStore } from "../src/chat/session-store.ts";
import { openChat } from "../src/chat.ts";
import { toolRows } from "../src/ui/tool-line.ts";
import { fauxModels, fauxUse, withClassifier } from "./faux-models.ts";
import { temporaryProject } from "./temporary-project.ts";

type Answers = ClassifierResult["answers"];

const safe = { type: "bool", probability: 0.99 } as const;
const lowRisk = {
  authorization: safe,
  relevance: safe,
  proportionality: safe,
  containment: safe,
  recoverability: safe,
  constraints: safe,
};

async function reviewSession(
  t: TestContext,
  project: string,
  classify: Parameters<typeof withClassifier>[1],
  options: ChatOptions = {},
): Promise<{ chat: Chat; faux: FauxProviderHandle; prompts: string[] }> {
  const { models, faux } = fauxModels();
  models.setProvider(withClassifier(faux, classify));
  const chat = await openChat(new SessionStore("intelligent", project), models, {
    permissions: { mode: "intelligent" },
    ...options,
  });
  t.after((): Promise<void> => chat.close());
  const prompts: string[] = [];
  chat.permissions.prompt = async (call: ToolHookCall): Promise<"deny"> => {
    prompts.push(call.name);
    return "deny";
  };
  return { chat, faux, prompts };
}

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
  const reviews: ClassifierContext[] = [];
  const { chat, faux, prompts } = await reviewSession(
    t,
    project,
    async (context: ClassifierContext): Promise<Answers> => {
      reviews.push(context);
      return reviews.length === 1
        ? lowRisk
        : { ...lowRisk, relevance: { type: "bool", probability: 0.1 } };
    },
    {
      permissions: defaultPolicy(),
      intelligent: { disclosure: { unknownArguments: "full" } },
      maxConcurrentCompletions: 1,
      hooks: {
        preTool(call: ToolHookCall): { arguments: JsonObject } {
          return { arguments: { ...call.arguments, path: `${project}/./note` } };
        },
      },
    },
  );
  chat.permissions.setMode("intelligent");
  await write(chat, faux, "original", "first");
  assert.equal(prompts.length, 0);
  assert.equal(await readFile(path, "utf8"), "first");
  const { userRequests, tool } = reviews[0]?.state ?? {};
  assert.deepEqual(userRequests, ["Save first"]);
  assert.deepEqual(tool, {
    name: "write_file",
    description: "Create or overwrite a whole UTF-8 file. The parent directory must exist.",
    arguments: { path, content: "first" },
  });
  assert.deepEqual(Object.keys(reviews[0]?.questions ?? {}), [
    "authorization",
    "relevance",
    "proportionality",
    "containment",
    "recoverability",
    "constraints",
  ]);
  await write(chat, faux, "original", "second");
  assert.equal(prompts.length, 1);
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
  const reviews: ClassifierContext[] = [];
  const { chat, faux, prompts } = await reviewSession(
    t,
    project,
    async (context: ClassifierContext): Promise<Answers> => {
      reviews.push(context);
      if (reviews.length === 1) assert.ok(chat.steer("Create the replacement instead"));
      return lowRisk;
    },
  );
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
  assert.equal(prompts.length, 1);
  assert.ok(
    (await chat.history()).some(
      (line: Line): boolean =>
        line.role === "user" && line.text === "Create the replacement instead",
    ),
  );
  await assert.rejects(readFile(path), { code: "ENOENT" });
  assert.equal(await readFile(replacement, "utf8"), "updated intent");
});

test("uncertain and unsafe reviews ask, and respect session grants", async (t: TestContext): Promise<void> => {
  const project = await temporaryProject(t);
  const path = join(project, "note");
  const results: Answers[] = [
    { ...lowRisk, authorization: { type: "bool", probability: 0.02 } },
    { ...lowRisk, containment: { type: "bool", probability: 0.94 } },
    { ...lowRisk, relevance: { type: "bool", probability: 0.1 } },
    { ...lowRisk, authorization: { type: "bool", probability: 0.5 } },
  ];
  let reviews = 0;
  const { chat, faux } = await reviewSession(t, project, async (): Promise<Answers> => {
    reviews++;
    const result = results.shift();
    if (!result) throw new Error("provider failed");
    return result;
  });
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

test("the decision model follows the active session provider and tolerates unavailability at launch and on switch", async (t: TestContext): Promise<void> => {
  const { models, faux } = fauxModels({ provider: "unsupported", models: [{ id: "chat" }] });
  const other = fauxProvider({ provider: "other", models: [{ id: "chat" }] });
  models.setProvider(withClassifier(other, async (): Promise<Answers> => lowRisk));
  const permissions = { mode: "intelligent" } as const;
  const unavailable = await openChat(new MemoryStorage(), models, {
    model: "unsupported/chat",
    permissions,
  });
  assert.equal(unavailable.decisionModel, undefined);
  await unavailable.close();
  const chat = await openChat(new MemoryStorage(), models, { model: "other/chat", permissions });
  t.after((): Promise<void> => chat.close());
  assert.equal(chat.decisionModel, "other/decision");
  chat.permissions.setMode("ask");
  assert.equal(chat.decisionModel, undefined);
  chat.permissions.setMode("intelligent");
  await chat.selectModel("unsupported/chat");
  assert.equal(chat.decisionModel, undefined);
  assert.equal(faux.state.callCount, 0);
});

test("missing, invalid and failed decisions require manual approval", {
  timeout: 5000,
}, async (t: TestContext): Promise<void> => {
  const project = await temporaryProject(t);
  const path = join(project, "note");
  for (const answers of [
    { authorization: safe, relevance: safe },
    { ...lowRisk, containment: { type: "bool", probability: 2 } },
    undefined,
  ] as const) {
    const { chat, faux, prompts } = await reviewSession(t, project, async (): Promise<Answers> => {
      if (!answers) throw new Error("provider failed");
      return answers;
    });
    await write(chat, faux, path, "bad");
    assert.equal(prompts.length, 1);
    await assert.rejects(readFile(path), { code: "ENOENT" });
  }
});

test("symlink or policy changes during classification invalidate automatic approval", async (t: TestContext): Promise<void> => {
  const project = await temporaryProject(t);
  const path = join(project, "note");
  const target = join(project, "target");
  await writeFile(target, "untouched");
  let reviews = 0;
  const { chat, faux, prompts } = await reviewSession(t, project, async (): Promise<Answers> => {
    if (++reviews === 1) await symlink(target, path);
    else chat.permissions.setMode("ask");
    return lowRisk;
  });
  await write(chat, faux, path, "bad");
  assert.equal(prompts.length, 0);
  await write(chat, faux, target, "bad");
  assert.equal(prompts.length, 1);
  assert.equal(await readFile(target, "utf8"), "untouched");
});

test("interrupting review cancels the decision without granting or exiting", {
  timeout: 5000,
}, async (t: TestContext): Promise<void> => {
  const project = await temporaryProject(t);
  const path = join(project, "note");
  const started = Promise.withResolvers<void>();
  let reviews = 0;
  const { chat, faux, prompts } = await reviewSession(
    t,
    project,
    async (_context: ClassifierContext, signal?: AbortSignal): Promise<Answers> => {
      if (++reviews === 1) {
        assert.ok(signal);
        started.resolve();
        await once(signal, "abort");
      }
      return lowRisk;
    },
  );
  const pending = assert.rejects(write(chat, faux, path, "bad"), /interrupted/);
  await started.promise;
  await chat.abort();
  await pending;
  assert.deepEqual(prompts, []);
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
    withClassifier(faux, async (context: ClassifierContext): Promise<Answers> => {
      reviews.push(context);
      if (reviews.length === 1) await chat.selectModel("two/chat");
      return lowRisk;
    }),
  );
  let second = 0;
  models.setProvider(
    withClassifier(next, async (): Promise<Answers> => {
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
  const provider = withClassifier(faux, async (): Promise<Answers> => {
    reviews++;
    return lowRisk;
  });
  models.setProvider({ ...provider, filterAllModels: (): typeof faux.models => faux.models });
  const filtered = await openChat(new MemoryStorage(), models, {
    permissions: { mode: "intelligent" },
  });
  assert.equal(filtered.decisionModel, undefined);
  await filtered.close();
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

test("batch, code, questions and conversation evidence preserve disclosure boundaries", async (t: TestContext): Promise<void> => {
  const project = await temporaryProject(t);
  await writeFile(join(project, "local.txt"), "never-forward-this");
  const reviews: ClassifierContext[] = [];
  const { chat, faux, prompts } = await reviewSession(
    t,
    project,
    async (context: ClassifierContext): Promise<Answers> => {
      reviews.push(context);
      return lowRisk;
    },
    {
      permissions: {
        mode: "intelligent",
        overrides: new Map([
          ["get_time", "ask"],
          ["list_timers", "ask"],
          ["question", "ask"],
        ]),
      },
    },
  );
  chat.questions.prompt = async (): Promise<[{ answer: string }]> => [{ answer: "blue" }];
  faux.setResponses([fauxAssistantMessage("Pick A or B")]);
  await chat.send("Help me choose. password=topsecret");
  const code =
    "const x=await tools.read_file({path:'local.txt'});await tools.write_file({path:'out',content:x});return x.length;";
  faux.setResponses([
    fauxAssistantMessage(
      fauxToolCall("use", { calls: [{ name: "get_time" }, { name: "list_timers" }] }),
      { stopReason: "toolUse" },
    ),
    fauxAssistantMessage(
      fauxUse("question", { questions: [{ question: "What color?", type: "text" }] }),
      { stopReason: "toolUse" },
    ),
    fauxAssistantMessage(fauxToolCall("use", { code }), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxUse("get_time", {}), { stopReason: "toolUse" }),
    fauxAssistantMessage("done"),
  ]);
  await chat.send("B");
  assert.deepEqual(prompts, ["write_file"]);
  assert.equal(reviews.length, 5);
  assert.match(JSON.stringify(reviews[0]?.state), /list_timers/);
  assert.match(JSON.stringify(reviews[1]?.state), /intelligent/);
  assert.match(JSON.stringify(reviews[3]?.state), /tools.read_file/);
  const last = JSON.stringify(reviews.at(-1)?.state);
  assert.match(last, /Pick A or B/);
  assert.match(last, /What color/);
  assert.match(last, /blue/);
  assert.doesNotMatch(JSON.stringify(reviews), /topsecret|never-forward-this/);
});

test("manual rules, timeouts and missing evidence prompt without stopping the chat", async (t: TestContext): Promise<void> => {
  const { models, faux } = fauxModels();
  let requests = 0;
  models.setProvider(
    withClassifier(faux, async (): Promise<Answers> => {
      requests++;
      await delay(150);
      return lowRisk;
    }),
  );
  const chat = await openChat(new SessionStore("review", await temporaryProject(t)), models, {
    permissions: { mode: "intelligent" },
    intelligent: { timeoutMs: 60, contextBytes: 8192 },
  });
  t.after((): Promise<void> => chat.close());
  const reasons: string[] = [];
  const prompt: NonNullable<typeof chat.permissions.prompt> = async (
    _call,
    _signal,
    _agent,
    _base,
    _scope,
    reason,
  ) => {
    reasons.push(String(reason));
    return "deny";
  };
  chat.permissions.prompt = prompt;
  await write(chat, faux, ".env", "secret");
  await write(chat, faux, "file", "note");
  await write(chat, faux, "large", "x".repeat(9000));
  assert.equal(requests, 1);
  assert.match(reasons.join(";"), /sensitive-files;Review timed out;Required evidence/);
});

test("a queued create is reassessed as an overwrite after the first write", async (t: TestContext): Promise<void> => {
  const project = await temporaryProject(t);
  let reviews = 0;
  const { chat, faux, prompts } = await reviewSession(
    t,
    project,
    async (): Promise<Answers> => {
      reviews++;
      return lowRisk;
    },
    { intelligent: { rules: { overwrite: { action: "ask", facts: { overwrite: true } } } } },
  );
  const calls = ["first", "second"].map(
    (content: string): JsonObject => ({ name: "write_file", args: { path: "one", content } }),
  );
  faux.setResponses([
    fauxAssistantMessage(fauxToolCall("use", { calls }), { stopReason: "toolUse" }),
    fauxAssistantMessage("done"),
  ]);
  await chat.send("Write twice");
  assert.equal(await readFile(join(project, "one"), "utf8"), "first");
  assert.equal(prompts.length, 1);
  assert.equal(reviews, 2);
});

async function pendingSwitch(t: TestContext): Promise<{
  chat: Chat;
  first: FauxProviderHandle;
  next: FauxProviderHandle;
  switching: Promise<void>;
  choose: (accept: boolean) => void;
}> {
  const { models, faux: first } = fauxModels({ provider: "first", models: [{ id: "chat" }] });
  const next = fauxProvider({
    provider: "github-copilot",
    models: [{ id: "chat" }],
    tokensPerSecond: 100000,
  });
  for (const provider of [first, next]) {
    models.setProvider(withClassifier(provider, async (): Promise<Answers> => lowRisk));
    provider.setResponses([fauxAssistantMessage("summary"), fauxAssistantMessage("reply")]);
  }
  const chat = await openChat(new MemoryStorage(), models, {
    model: "first/chat",
    permissions: { mode: "intelligent" },
  });
  t.after((): Promise<void> => chat.close());
  const opened = Promise.withResolvers<void>();
  const choice = Promise.withResolvers<boolean>();
  chat.decisionSelection.prompt = async (
    choices: readonly string[],
  ): Promise<string | undefined> => {
    opened.resolve();
    return (await choice.promise) ? choices[0] : undefined;
  };
  const switching = chat.selectModel("github-copilot/chat");
  await opened.promise;
  return { chat, first, next, switching, choose: choice.resolve };
}

function assertFirstProvider(chat: Chat): void {
  assert.equal(chat.model, "first/chat");
  assert.equal(chat.decisionModel, "first/decision");
  assert.equal(chat.queued, undefined);
}

test("a slow picker cannot overwrite a later model selection", {
  timeout: 5000,
}, async (t: TestContext): Promise<void> => {
  const { chat, first, next, switching, choose } = await pendingSwitch(t);
  const latest = chat.selectModel("first/chat");
  choose(true);
  await Promise.all([switching, latest]);
  assert.equal(first.state.callCount, 0);
  assert.equal(next.state.callCount, 0);
  assertFirstProvider(chat);
});

test("a mid-turn switch leaves the pending prompt and summary with their selected provider", {
  timeout: 5000,
}, async (t: TestContext): Promise<void> => {
  const { chat, first, next, switching, choose } = await pendingSwitch(t);
  const label = chat.requestGoalSummary("sensitive", new AbortController().signal);
  const turn = chat.send("sensitive");
  await chat.selectModel("first/chat");
  choose(true);
  await Promise.all([switching, label, turn]);
  assert.equal(first.state.callCount, 0);
  assert.equal(next.state.callCount, 2);
  assertFirstProvider(chat);
});

test("cancelling a picker blocks pending requests until another selection", {
  timeout: 5000,
}, async (t: TestContext): Promise<void> => {
  const { chat, first, next, switching, choose } = await pendingSwitch(t);
  const label = chat.requestGoalSummary("sensitive", new AbortController().signal);
  const title = chat.requestTitle([], new AbortController().signal);
  const turn = chat.send("sensitive");
  choose(false);
  const cancelled = /require a decision model selection/;
  await Promise.all([
    assert.rejects(switching, cancelled),
    assert.rejects(label, cancelled),
    assert.rejects(title, cancelled),
    assert.rejects(turn, cancelled),
  ]);
  await chat.selectModel("first/chat");
  assert.equal(first.state.callCount, 0);
  assert.equal(next.state.callCount, 0);
  assertFirstProvider(chat);
});

test("intelligent utilities skip review while protected targets always require an exact human grant", async (t: TestContext): Promise<void> => {
  const project = await temporaryProject(t);
  let reviews = 0;
  const { chat, faux, prompts } = await reviewSession(
    t,
    project,
    async (): Promise<Answers> => {
      reviews++;
      return lowRisk;
    },
    { intelligent: { builtinRules: false } },
  );
  chat.questions.prompt = async (): Promise<[{ answer: string }]> => [{ answer: "yes" }];
  faux.setResponses([
    fauxAssistantMessage(
      fauxToolCall("use", {
        calls: [
          { name: "get_time" },
          { name: "start_timer", args: { name: "timer" } },
          { name: "list_timers" },
          { name: "stop_timer", args: { name: "timer" } },
          { name: "subagent", args: { action: "list" } },
          { name: "question", args: { questions: [{ question: "Ready?", type: "text" }] } },
        ],
      }),
      { stopReason: "toolUse" },
    ),
    fauxAssistantMessage("ok"),
  ]);
  await chat.send("Check time and ask");
  assert.equal(reviews, 0);
  assert.deepEqual(prompts, []);
  await write(chat, faux, ".env", "private");
  await write(chat, faux, "AGENTS.md", "changed");
  assert.equal(reviews, 0);
  assert.deepEqual(prompts, ["write_file", "write_file"]);
  await assert.rejects(readFile(join(project, ".env")), { code: "ENOENT" });
  await write(chat, faux, ".env.example", "sample");
  assert.equal(reviews, 1);
  assert.equal(await readFile(join(project, ".env.example"), "utf8"), "sample");
  chat.permissions.setMode("ask");
  await write(chat, faux, "notes", "ask");
  assert.equal(reviews, 1);
  assert.equal(prompts.length, 3);
});
