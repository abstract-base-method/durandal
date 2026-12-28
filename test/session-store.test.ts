import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  type AssistantMessage,
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
} from "@earendil-works/pi-ai";
import { SessionStore } from "../src/chat/session-store.ts";
import { openChat } from "../src/chat.ts";
import { openSession } from "../src/cli/open-session.ts";
import { fauxModels, fauxUse } from "./faux-models.ts";
import { temporaryProject } from "./temporary-project.ts";

test("project themes survive restarts independently of chats and model preferences", async (t: TestContext): Promise<void> => {
  const cwd = await temporaryProject(t);
  const { storage } = await openSession("first", cwd);
  assert.equal(SessionStore.themePreference(cwd), undefined);
  assert.equal(existsSync(storage.path), false);
  storage.remember("demo/chat", "high");
  assert.equal(SessionStore.themePreference(cwd), undefined);
  const { models } = fauxModels();
  const chat = await openChat(storage, models);
  chat.rememberTheme("eldritch");
  await chat.close();
  const { storage: next } = await openSession("second", cwd);
  assert.deepEqual(next.names(), []);
  assert.deepEqual(next.preference(), { name: "demo/chat", effort: "high" });
  next.remember("other/model", "low");
  assert.equal(SessionStore.themePreference(cwd), "eldritch");
  assert.equal(SessionStore.themePreference(await temporaryProject(t)), undefined);
});

test("missing session lookups do not create storage and insecure precreated directories are rejected", async (t: TestContext): Promise<void> => {
  const cwd = await temporaryProject(t);
  const store = new SessionStore("safe", cwd);
  assert.equal(store.exists(), false);
  assert.deepEqual(store.names(), []);
  assert.equal(existsSync(join(cwd, ".durandal")), false);
  mkdirSync(join(cwd, ".durandal"), { mode: 0o755 });
  chmodSync(join(cwd, ".durandal"), 0o755);
  await assert.rejects(store.open(), /private 0700/);
  const other = await temporaryProject(t);
  symlinkSync(cwd, join(other, ".durandal"));
  const linked = new SessionStore("safe", other);
  await assert.rejects(linked.open(), /private 0700/);
});

test("session database migrates legacy 0644 mode and rejects links", async (t: TestContext): Promise<void> => {
  const cwd = await temporaryProject(t);
  const store = new SessionStore("safe", cwd);
  const storage = await store.open();
  await storage.close(BACKGROUND_CONTEXT);
  chmodSync(store.path, 0o644);
  assert.equal(store.exists(), false);
  assert.equal(statSync(store.path).mode & 0o777, 0o600);
  const linkedPath = `${store.path}.copy`;
  linkSync(store.path, linkedPath);
  assert.throws(store.exists.bind(store), /one link/);
});

test("session mode migration waits until the existing SQLite connection is closed", async (t: TestContext): Promise<void> => {
  const store = new SessionStore("active", await temporaryProject(t));
  const storage = await store.open();
  try {
    chmodSync(store.path, 0o644);
    assert.throws((): boolean => store.exists(), /mode 0600/);
    assert.equal(statSync(store.path).mode & 0o777, 0o644);
  } finally {
    await storage.close(BACKGROUND_CONTEXT);
  }
  assert.equal(store.exists(), false);
  assert.equal(statSync(store.path).mode & 0o777, 0o600);
});

test("session database symlinks and unsafe sidecars are rejected", async (t: TestContext): Promise<void> => {
  const cwd = await temporaryProject(t);
  const directory = join(cwd, ".durandal");
  mkdirSync(directory, { mode: 0o700 });
  chmodSync(directory, 0o700);
  const path = join(directory, "sessions.db");
  const target = join(cwd, "target.db");
  writeFileSync(target, "database");
  symlinkSync(target, path);
  const linked = new SessionStore("safe", cwd);
  assert.throws((): boolean => linked.exists(), /regular file|symbolic/i);
  const linkStore = new SessionStore("safe", await temporaryProject(t));
  const storage = await linkStore.open();
  await storage.close(BACKGROUND_CONTEXT);
  writeFileSync(`${linkStore.path}-wal`, "wal");
  chmodSync(`${linkStore.path}-wal`, 0o644);
  linkStore.exists();
  if (existsSync(`${linkStore.path}-wal`))
    assert.equal(statSync(`${linkStore.path}-wal`).mode & 0o777, 0o600);
  symlinkSync(target, `${linkStore.path}-journal`);
  assert.throws((): boolean => linkStore.exists(), /regular file|symbolic/i);
  assert.equal(readFileSync(target, "utf8"), "database");
});

test("SQLite persists separate named chats including tools, skipping no-turn launches", async (t: TestContext): Promise<void> => {
  const cwd = await temporaryProject(t);
  const { models, faux } = fauxModels({ models: [{ id: "a" }, { id: "b" }] });
  const { storage } = await openSession("Example", cwd);
  assert.equal(storage.exists(), false);
  const empty = await openChat(storage, models);
  await empty.reset();
  await empty.send("   ");
  await empty.close();
  assert.equal(storage.exists(), false);
  assert.equal(existsSync(storage.path), false);
  const name = `${faux.provider.id}/b`;
  const chat = await openChat(storage, models, { model: name, permissions: { mode: "deny-all" } });
  assert.equal(storage.exists(), false);
  assert.deepEqual(storage.names(), []);
  faux.setResponses([
    fauxAssistantMessage(fauxToolCall("read_file", { path: "test" }), { stopReason: "toolUse" }),
    fauxAssistantMessage("done"),
  ]);
  await chat.send("first");
  const history = await chat.history();
  await chat.close();
  assert.equal(history[1]?.role, "tool");
  assert.match(history[1]?.text ?? "", /read_file is not available/);
  assert.deepEqual(storage.names(), ["Example"]);
  assert.equal(storage.exists(), true);
  const { storage: lowercase } = await openSession("example", cwd);
  assert.equal(lowercase.exists(), false);
  const other = await openChat(lowercase, models);
  assert.deepEqual(await other.history(), []);
  faux.appendResponses([fauxAssistantMessage("other")]);
  await other.send("second");
  await other.close();
  assert.equal(lowercase.exists(), true);
  const again = await openChat(storage, models);
  assert.deepEqual(await again.history(), history);
  assert.equal(again.model, name);
  await again.close();
  assert.deepEqual(storage.names(), ["example", "Example"]);
  await assert.rejects(openSession("../bad", cwd), /session name/);
});

test("new sessions preserve earlier chats and clearing only resets the active session", async (t: TestContext): Promise<void> => {
  const cwd = await temporaryProject(t);
  const { storage } = await openSession("original", cwd);
  const { models, faux } = fauxModels();
  faux.setResponses([
    fauxAssistantMessage("original reply"),
    fauxAssistantMessage("before clear"),
    fauxAssistantMessage("after clear"),
  ]);
  const chat = await openChat(storage, models);
  await chat.send("first");
  const original = await chat.history();
  assert.equal(chat.savedSession, "original");
  await chat.newSession();
  const generated = chat.session;
  assert.match(generated, /^[a-f0-9]{8}-[a-f0-9]{3}$/);
  assert.equal(chat.savedSession, undefined);
  assert.deepEqual(storage.names(), ["original"]);
  assert.deepEqual(await chat.history(), []);
  await chat.send("second");
  assert.equal(chat.savedSession, generated);
  await chat.reset();
  assert.equal(chat.session, generated);
  assert.deepEqual(await chat.history(), []);
  await chat.send("third");
  await chat.newSession();
  assert.notEqual(chat.session, generated);
  assert.equal(chat.savedSession, undefined);
  assert.deepEqual(storage.names().sort(), [generated, "original"]);
  await chat.close();

  const first = await openChat(storage, models);
  assert.deepEqual(await first.history(), original);
  await first.close();
  const second = await openChat((await openSession(generated, cwd)).storage, models);
  assert.deepEqual(await second.history(), [
    { role: "user", text: "third" },
    { role: "assistant", text: "after clear" },
  ]);
  await second.close();
});

test("resuming SQLite restores the agent hierarchy, child chat and direct messages", async (t: TestContext): Promise<void> => {
  const { storage } = await openSession("agents", await temporaryProject(t));
  const { models, faux } = fauxModels();
  const first = await openChat(storage, models, { permissions: { mode: "allow-all" } });
  const tool = (args: Parameters<typeof fauxUse>[1]): AssistantMessage =>
    fauxAssistantMessage(fauxUse("subagent", args), { stopReason: "toolUse" });
  faux.setResponses([
    tool({ action: "spawn", task: "investigate" }),
    tool({ action: "direct", to: "root", message: "an update" }),
    fauxAssistantMessage("child answer"),
    fauxAssistantMessage("parent answer"),
  ]);
  await first.send("go");
  await first.close();
  const chat = await openChat(storage, models);
  const tree = await chat.agents("root");
  const child = tree.nodes[1];
  assert.equal(child?.parent, "root");
  assert.ok(child);
  const view = await chat.agents(child.name);
  await chat.close();
  const launch = {
    role: "agent",
    from: "root",
    mode: "launch",
    recipients: [child.name],
    text: "investigate",
  };
  const direct = {
    role: "agent",
    from: child.name,
    mode: "direct",
    recipients: ["root"],
    text: "an update",
  };
  assert.deepEqual(view.lines[0], launch);
  assert.equal(view.lines.at(-1)?.text, "child answer");
  assert.deepEqual(
    view.lines.filter((line: (typeof view.lines)[number]): boolean => line.role === "agent"),
    [launch, direct],
  );
  assert.deepEqual(
    tree.lines.filter((line: (typeof tree.lines)[number]): boolean => line.role === "agent"),
    [direct],
  );
});

test("last explicit model and effort seed new sessions while old sessions keep their choices", async (t: TestContext): Promise<void> => {
  const cwd = await temporaryProject(t);
  const models = createModels();
  const first = fauxProvider({
    provider: "first",
    models: [{ id: "a", reasoning: false }],
    tokensPerSecond: 100000,
  });
  const second = fauxProvider({
    provider: "second",
    models: [{ id: "b/chat", reasoning: true }],
    tokensPerSecond: 100000,
  });
  models.setProvider(first.provider);
  models.setProvider(second.provider);
  const { storage } = await openSession("original", cwd);
  const a = "first/a";
  const b = "second/b/chat";
  const original = await openChat(storage, models, { model: a });
  first.setResponses([fauxAssistantMessage("original answer")]);
  await original.send("first prompt");
  await original.close();
  await assert.rejects(openChat(storage, models, { model: b }), /Session model mismatch/);

  const settings = await openChat((await openSession("settings", cwd)).storage, models);
  assert.equal(settings.model, a);
  assert.deepEqual(settings.efforts, ["off"]);
  await assert.rejects(settings.setEffort("high"), /Unsupported effort/);
  await settings.selectModel(b);
  await settings.setEffort("high");
  await assert.rejects(settings.setEffort("invalid"), /Unsupported effort/);
  await assert.rejects(settings.selectModel("missing/model"), /unavailable/);
  await settings.close();
  assert.deepEqual(storage.names(), ["original"]);

  const resumed = await openChat(storage, models);
  assert.equal(resumed.model, a);
  assert.equal(resumed.effort, "off");
  await resumed.close();

  const { storage: other } = await openSession("new", cwd);
  const fresh = await openChat(other, models, { defaultModel: a });
  assert.equal(fresh.model, b);
  assert.equal(fresh.effort, "high");
  second.setResponses([fauxAssistantMessage("new answer")]);
  await fresh.send("second prompt");
  await fresh.setEffort("medium");
  await fresh.close();
  const again = await openChat(other, models);
  assert.equal(again.effort, "medium");
  await again.selectModel(a);
  assert.equal(again.effort, "off");
  assert.equal((await again.history()).at(-1)?.text, "new answer");
  await again.close();
  const switched = await openChat(other, models);
  assert.equal(switched.model, a);
  assert.equal(switched.effort, "off");
  await switched.close();
  const override = await openChat((await openSession("override", cwd)).storage, models, {
    model: b,
  });
  assert.equal(override.model, b);
  await override.close();
  const fallback = createModels();
  fallback.setProvider(first.provider);
  const missing = await openChat((await openSession("fallback", cwd)).storage, fallback);
  assert.equal(missing.model, a);
  await missing.close();
});
