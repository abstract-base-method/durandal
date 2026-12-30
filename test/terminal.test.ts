import assert from "node:assert/strict";
import { readFile, readlink, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { setImmediate } from "node:timers/promises";
import {
  envApiKeyAuth,
  type FauxResponseFactory,
  fauxAssistantMessage,
  fauxProvider,
  InMemoryCredentialStore,
} from "@earendil-works/pi-ai";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { MemoryStorage } from "@earendil-works/pi-durable";
import {
  backgroundAnsi,
  getTerminalColorMode,
  parseColor,
  stripTerminalSequences,
} from "@earendil-works/pi-tui";
import type { Line } from "../src/chat/line.ts";
import type { Chat } from "../src/chat/session.ts";
import { SessionStore } from "../src/chat/session-store.ts";
import { openChat } from "../src/chat.ts";
import { parseOptions } from "../src/cli/parse-options.ts";
import { runChat } from "../src/ui/terminal.ts";
import { ThemedTui } from "../src/ui/theme/themed-tui.ts";
import { themes } from "../src/ui/theme/themes.ts";
import { fauxUse, withClassifier } from "./faux-models.ts";
import { temporaryProject } from "./temporary-project.ts";
import { VirtualTerminal } from "./virtual-terminal.ts";

interface TerminalSession {
  terminal: VirtualTerminal;
  tui: ThemedTui;
  chat: Chat;
  running: Promise<void>;
  submit(text: string): void;
  frame(): string;
}

async function startTerminal(
  t: TestContext,
  provider: Parameters<ModelRuntime["registerNativeProvider"]>[0],
  model?: string,
  startIntelligent: boolean = false,
  cwd?: string,
  trustProject: boolean = false,
): Promise<TerminalSession> {
  const runtime = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(),
    modelsPath: null,
    refreshOnCreate: false,
  });
  runtime.registerNativeProvider(provider);
  const storage = cwd ? new SessionStore("test", cwd) : new MemoryStorage();
  const options = cwd
    ? parseOptions(trustProject ? ["--trust-project"] : [], { HOME: cwd }, cwd)
    : { theme: undefined, themeName: "system", configuredTheme: undefined, themes };
  const chat = await openChat(storage, runtime, {
    model,
    ...(startIntelligent && { permissions: { mode: "intelligent" } }),
  });
  const terminal = new VirtualTerminal();
  const tui = new ThemedTui(terminal, options.theme);
  tui.start();
  t.after(async (): Promise<void> => {
    tui.stop({ preserveScreen: true });
    await chat.close();
    await runtime.dispose();
  });
  const running = runChat(tui, chat, runtime, options);
  function frame(): string {
    tui.renderNow();
    return tui.getScreenLines().map(stripTerminalSequences).join("\n");
  }
  function submit(text: string): void {
    for (const char of text) terminal.input(char);
    terminal.input("\r");
  }
  // Let the in-memory history load before using the editor.
  await setImmediate();
  await t.waitFor((): void => {
    const view = frame();
    if (startIntelligent) {
      assert.match(view, /Select decision model/);
      return;
    }
    assert.match(view, /Ask anything/);
    if (chat.model) assert.doesNotMatch(view, /No model selected/);
    assert.doesNotMatch(view, /Working/);
  });
  return { terminal, tui, chat, running, frame, submit };
}

test("theme highlights preview without saving and restore on cancellation or save failure", async (t: TestContext): Promise<void> => {
  t.mock.property(process, "env", { ...process.env, NO_COLOR: "" });
  const cwd = await temporaryProject(t);
  const { provider } = fauxProvider();
  const { terminal, tui, chat, running, submit, frame } = await startTerminal(
    t,
    provider,
    undefined,
    false,
    cwd,
  );
  function expectTheme(name: string): void {
    const palette = themes.get(name);
    assert.ok(palette);
    frame();
    const background = backgroundAnsi(parseColor(palette.background), getTerminalColorMode());
    assert.ok(tui.getScreenLines()[0]?.includes(background), name);
    assert.deepEqual(tui.panel, parseColor(palette.panel));
  }

  submit("/theme eldritch");
  submit("/theme");
  terminal.input("\x1b[A");
  assert.match(frame(), /eldritch ✓/);
  assert.equal(tui.panel, undefined);
  assert.equal(SessionStore.themePreference(cwd), "eldritch");
  terminal.input("\x1b");
  expectTheme("eldritch");

  submit("/theme");
  terminal.input("\x1b[B");
  expectTheme("tokyonight");
  assert.equal(SessionStore.themePreference(cwd), "eldritch");
  terminal.input("m");
  expectTheme("marathon");
  terminal.input("x");
  assert.match(frame(), /No matches/);
  expectTheme("eldritch");
  terminal.input("\x7f");
  expectTheme("marathon");
  terminal.input("\r");
  expectTheme("marathon");
  assert.equal(SessionStore.themePreference(cwd), "marathon");

  t.mock.method(chat, "rememberTheme", (): void => {
    throw new Error("Could not save theme");
  });
  submit("/theme");
  for (const char of "eld") terminal.input(char);
  expectTheme("eldritch");
  terminal.input("\r");
  await setImmediate();
  assert.match(frame(), /Could not save theme/);
  expectTheme("marathon");
  submit("/quit");
  await running;
});

test("/theme applies picker and direct choices without editing a managed config", async (t: TestContext): Promise<void> => {
  t.mock.property(process, "env", { ...process.env, NO_COLOR: "" });
  const cwd = await temporaryProject(t);
  const managed = join(cwd, "managed.toml");
  const config = join(cwd, "durandal.toml");
  const source = 'theme = "system"\n[themes.dusk]\nbackground = "#112233"\npanel = "#445566"';
  await writeFile(managed, source, { mode: 0o444 });
  await symlink(managed, config);
  const { provider } = fauxProvider();
  const { terminal, tui, running, submit, frame } = await startTerminal(
    t,
    provider,
    undefined,
    false,
    cwd,
    true,
  );
  submit("/theme");
  assert.match(frame(), /Select theme[\s\S]*system ✓/);
  terminal.input("\x1b");
  assert.equal(SessionStore.themePreference(cwd), undefined);
  submit("/theme");
  for (const char of "dusk") terminal.input(char);
  assert.match(frame(), /Select theme/);
  const background = backgroundAnsi(parseColor("#112233"), getTerminalColorMode());
  assert.ok(tui.getScreenLines()[0]?.includes(background));
  assert.equal(SessionStore.themePreference(cwd), undefined);
  terminal.input("\r");
  assert.match(frame(), /Configured theme system/);
  assert.ok(tui.getScreenLines()[0]?.includes(background));
  assert.deepEqual(tui.panel, parseColor("#445566"));
  assert.equal(SessionStore.themePreference(cwd), "dusk");
  assert.equal(parseOptions(["--trust-project"], { HOME: cwd }, cwd).themeName, "system");
  submit("/theme unknown");
  await setImmediate();
  assert.match(frame(), /Unknown theme/);
  assert.equal(SessionStore.themePreference(cwd), "dusk");
  submit("/theme");
  assert.match(frame(), /dusk ✓/);
  terminal.input("\x1b");
  submit("/theme system");
  frame();
  assert.ok(!tui.getScreenLines()[0]?.includes(background));
  assert.equal(tui.panel, undefined);
  assert.equal(SessionStore.themePreference(cwd), "system");
  submit("/quit");
  await running;
  assert.equal(await readlink(config), managed);
  assert.equal(await readFile(managed, "utf8"), source);
});

test("completed tool turns collapse and remain keyboard accessible", {
  timeout: 8000,
}, async (t: TestContext): Promise<void> => {
  const faux = fauxProvider({ models: [{ id: "tools" }], tokensPerSecond: 100000 });
  faux.setResponses([
    fauxAssistantMessage("New coding session"),
    fauxAssistantMessage(fauxUse("read_file", { path: "package.json" }), { stopReason: "toolUse" }),
    fauxAssistantMessage(fauxUse("read_file", { path: "missing-file" }), { stopReason: "toolUse" }),
    fauxAssistantMessage("Finished reading"),
    fauxAssistantMessage("Reading project files"),
    fauxAssistantMessage("No more calls"),
    fauxAssistantMessage("", { stopReason: "error", errorMessage: "Title failed" }),
  ]);
  const { terminal, running, frame, submit } = await startTerminal(
    t,
    faux.provider,
    `${faux.provider.id}/tools`,
  );
  await t.waitFor((): void => assert.match(frame(), /New coding session/));
  submit("read both files");
  await t.waitFor((): void => assert.match(frame(), /Executed 2 tools - turn duration \d+s/));
  await t.waitFor((): void => assert.match(frame(), /Reading project files/));
  assert.doesNotMatch(frame(), /New coding session/);
  assert.match(frame(), /Finished reading/);
  assert.doesNotMatch(frame(), /read_file/);
  terminal.input("\x0f");
  assert.match(frame(), /▾ #2 root .*read_file error/);
  terminal.input("\x1b");
  assert.doesNotMatch(frame(), /read_file/);
  submit("anything else?");
  await t.waitFor((): void => {
    const view = frame();
    assert.match(view, /No more calls/);
    assert.equal(faux.state.callCount, 7);
    assert.match(view, /Reading project files/);
    assert.doesNotMatch(view, /Working|Executed 0 tools|read_file|Title failed/);
  });
  submit("/quit");
  await running;
});

test("queued prompts run in order, preserve drafts and stop on failure", {
  timeout: 8000,
}, async (t: TestContext): Promise<void> => {
  const faux = fauxProvider({ models: [{ id: "queue" }], tokensPerSecond: 100000 });
  faux.setResponses([
    fauxAssistantMessage("Fresh chat"),
    fauxAssistantMessage("one"),
    fauxAssistantMessage("Initial task"),
    fauxAssistantMessage("two"),
    fauxAssistantMessage("Follow up"),
    fauxAssistantMessage("three"),
    fauxAssistantMessage("All tasks complete"),
    fauxAssistantMessage("", { stopReason: "error", errorMessage: "Invalid API key" }),
  ]);
  const { terminal, chat, running, frame, submit } = await startTerminal(
    t,
    faux.provider,
    `${faux.provider.id}/queue`,
  );
  assert.ok(chat.model);
  assert.deepEqual(terminal.notifications, []);
  submit("first");
  submit("second");
  submit("third");
  terminal.input("x");
  assert.match(frame(), /Queued \(2\) · second/);
  await t.waitFor((): void => {
    const view = frame();
    assert.match(view, /• three/);
    assert.match(view, /All tasks complete/);
    assert.doesNotMatch(view, /Working/);
  });
  assert.match(frame(), /› x/);
  const history = await chat.history();
  assert.deepEqual(
    history
      .filter((line: Line): boolean => line.role === "user")
      .map((line: Line): string => line.text),
    ["first", "second", "third"],
  );
  terminal.input("\x1b");
  submit("broken");
  submit("unsent");
  await t.waitFor((): void => assert.match(frame(), /Canceled 1 queued/));
  assert.equal(faux.state.callCount, 8);
  terminal.input("\x1b[A");
  assert.match(frame(), /› unsent/);
  terminal.input("\x1b");
  submit("interrupt");
  submit("held");
  submit("/goal later");
  assert.match(frame(), /Queued \(2\) · held/);
  terminal.input("\x1b");
  await t.waitFor((): void => assert.match(frame(), /Canceled 2 queued prompts/));
  terminal.input("\x1b[A");
  assert.match(frame(), /› \/goal later/);
  terminal.input("\x1b");
  submit("/quit");
  await running;
  assert.deepEqual(terminal.notifications, ["\x1b]9;Durandal: Turn complete\x07"]);
  assert.deepEqual(terminal.statuses, [
    { state: "idle", app: "durandal" },
    { state: "working", app: "durandal" },
    { state: "done", app: "durandal" },
    { state: "working", app: "durandal" },
    { state: "error", app: "durandal" },
    { state: "working", app: "durandal" },
    { state: "idle", app: "durandal" },
    { state: "clear" },
  ]);
  assert.equal(chat.questions.prompt, undefined);
  assert.equal(chat.permissions.prompt, undefined);
});

test("login selects a new model, completes a reviewed goal and resets the chat", {
  timeout: 8000,
}, async (t: TestContext): Promise<void> => {
  t.mock.property(process, "env", { ...process.env, TERM: "xterm-256color" });
  const faux = fauxProvider({
    provider: "durandal-local",
    models: [{ id: "example", reasoning: true }],
    tokensPerSecond: 100000,
  });
  const name = `${faux.provider.id}/example`;
  faux.setResponses([fauxAssistantMessage("Ready to work")]);
  const { terminal, chat, running, frame, submit } = await startTerminal(t, {
    ...faux.provider,
    name: "Durandal Local",
    auth: { apiKey: envApiKeyAuth("Durandal Local API key", []) },
  });
  assert.ok(!chat.catalog.includes(name));
  assert.deepEqual(terminal.titleEvents, []);
  assert.equal(faux.state.callCount, 0);
  submit("/login durandal-local");
  await t.waitFor((): void => assert.match(frame(), /Durandal Local/));
  terminal.input("\r");
  await t.waitFor((): void => assert.match(frame(), /Enter Durandal Local API key/));
  for (const char of "dummy-key") terminal.input(char);
  assert.doesNotMatch(frame(), /dummy-key/);
  terminal.input("\r");
  await t.waitFor((): void => {
    assert.match(frame(), /Select model/);
    assert.match(frame(), /durandal-local\/example/);
  });
  terminal.input("\r");
  await t.waitFor((): void => assert.equal(chat.model, name));
  await t.waitFor((): void => assert.match(frame(), /Ready to work/));
  submit("/permissions deny-all");
  assert.equal(chat.permissions.mode, "deny-all");
  submit("/effort high");
  await t.waitFor((): void => assert.equal(chat.effort, "high"));
  faux.setResponses([
    fauxAssistantMessage("Run the local checks"),
    fauxAssistantMessage("Finished"),
    fauxAssistantMessage('{"status":"complete"}'),
    fauxAssistantMessage("Local execution"),
    fauxAssistantMessage("Clean slate"),
  ]);
  submit("/goal Run locally");
  await t.waitFor((): void => assert.match(frame(), /Goal complete/));
  await t.waitFor((): void => assert.match(frame(), /Local execution/));
  assert.equal(faux.state.callCount, 5);
  assert.match(frame(), /Goal complete · Run the local checks/);
  assert.match(frame(), /Finished/);
  const original = chat.session;
  submit("/clear");
  await t.waitFor((): void => assert.match(frame(), /Clean slate/));
  assert.doesNotMatch(frame(), /Local execution/);
  await t.waitFor((): void => assert.doesNotMatch(frame(), /Working|Finished|Run locally/));
  assert.deepEqual(terminal.notifications, ["\x1b]9;Durandal: Turn complete\x07"]);
  assert.equal(terminal.statuses.at(-1)?.state, "idle");
  assert.equal(chat.session, original);
  assert.equal(chat.model, name);
  assert.equal(chat.permissions.mode, "deny-all");
  faux.appendResponses([
    fauxAssistantMessage("Before switch"),
    fauxAssistantMessage("Previous task"),
    fauxAssistantMessage("New session"),
    fauxAssistantMessage("After switch"),
    fauxAssistantMessage("Current task"),
  ]);
  submit("first");
  await t.waitFor((): void => {
    const view = frame();
    assert.match(view, /Before switch/);
    assert.match(view, /Previous task/);
    assert.doesNotMatch(view, /Working/);
  });
  submit("/new");
  await t.waitFor((): void => {
    const view = frame();
    assert.match(view, /New session/);
    assert.doesNotMatch(view, /Working|Before switch|Previous task/);
    assert.notEqual(chat.session, original);
    assert.ok(view.includes(chat.session), view);
  });
  assert.equal(terminal.statuses.at(-1)?.state, "idle");
  assert.equal(terminal.notifications.length, 2);
  assert.equal(chat.model, name);
  assert.equal(chat.effort, "high");
  assert.equal(chat.permissions.mode, "by-tool");
  submit("second");
  await t.waitFor((): void => {
    const view = frame();
    assert.match(view, /After switch/);
    assert.match(view, /Current task/);
    assert.doesNotMatch(view, /Working/);
  });
  submit("/quit");
  await running;
  assert.deepEqual(terminal.titleEvents, [
    "\x1b[22;0t",
    "Ready to work",
    "Local execution",
    "Durandal",
    "Clean slate",
    "Previous task",
    "Durandal",
    "New session",
    "Current task",
    "",
    "\x1b[23;0t",
  ]);
});

test("intelligent mode shows the decision model, hides it on mode changes and prompts on provider failure", {
  timeout: 5000,
}, async (t: TestContext): Promise<void> => {
  const faux = fauxProvider({
    provider: "local",
    models: [{ id: "chat" }],
    tokensPerSecond: 100000,
  });
  const provider = withClassifier(faux, async (): Promise<never> => {
    throw new Error("unavailable");
  });
  const { frame, submit, terminal } = await startTerminal(t, provider, "local/chat");
  assert.doesNotMatch(frame(), /Decision model/);
  submit("/permissions intelligent");
  assert.match(frame(), /intelligent.*local\/chat.*\n.*Decision model · local\/decision/);
  submit("/permissions ask");
  assert.doesNotMatch(frame(), /Decision model/);
  submit("/permissions intelligent");
  faux.setResponses([
    fauxAssistantMessage(fauxUse("read_file", { path: "note" }), { stopReason: "toolUse" }),
  ]);
  submit("read note");
  await t.waitFor((): void => assert.match(frame(), /allow this time/));
  terminal.input("\x1b");
});

test("enabling intelligent permissions without a classifier keeps manual approval available", {
  timeout: 5000,
}, async (t: TestContext): Promise<void> => {
  const faux = fauxProvider({ provider: "local", models: [{ id: "chat" }] });
  const { submit, chat } = await startTerminal(t, faux.provider, "local/chat");
  submit("/permissions intelligent");
  assert.equal(chat.permissions.mode, "intelligent");
  assert.equal(chat.decisionModel, undefined);
});

test("Copilot decision picker confirms a model even with one option and exits on cancellation", {
  timeout: 5000,
}, async (t: TestContext): Promise<void> => {
  const faux = fauxProvider({ provider: "github-copilot", models: [{ id: "chat" }] });
  const provider = withClassifier(
    faux,
    async (): Promise<never> => assert.fail("Unexpected review"),
  );
  const { frame, submit, running, terminal, chat } = await startTerminal(
    t,
    provider,
    "github-copilot/chat",
  );
  submit("/permissions intelligent");
  await t.waitFor((): void => assert.match(frame(), /Select decision model · GitHub Copilot/));
  assert.match(frame(), /github-copilot\/decision/);
  assert.equal(chat.decisionModel, undefined);
  terminal.input("\r");
  await t.waitFor((): void => assert.match(frame(), /Decision model · github-copilot\/decision/));
  submit("/new");
  await t.waitFor((): void => assert.equal(chat.permissions.mode, "by-tool"));
  submit("/permissions intelligent");
  await t.waitFor((): void => assert.match(frame(), /Select decision model/));
  terminal.input("\x1b");
  await assert.rejects(running, /require a decision model selection/);
});

test("intelligent launch waits for a decision model selection before resuming", {
  timeout: 5000,
}, async (t: TestContext): Promise<void> => {
  const faux = fauxProvider({ provider: "github-copilot", models: [{ id: "chat" }] });
  const provider = withClassifier(
    faux,
    async (): Promise<never> => assert.fail("Unexpected review"),
  );
  const { frame, submit, running, terminal, chat } = await startTerminal(
    t,
    provider,
    "github-copilot/chat",
    true,
  );
  assert.equal(chat.decisionModel, undefined);
  terminal.input("\r");
  await t.waitFor((): void => {
    assert.match(frame(), /Decision model · github-copilot\/decision/);
    assert.doesNotMatch(frame(), /Working/);
  });
  submit("/quit");
  await running;
});

test("a summarized goal stays active through steering and clears on the next normal turn", {
  timeout: 8000,
}, async (t: TestContext): Promise<void> => {
  const faux = fauxProvider({
    models: [{ id: "other" }, { id: "selected" }],
    tokensPerSecond: 100000,
  });
  const review = Promise.withResolvers<void>();
  const summarize: FauxResponseFactory = (context, _options, _state, model) => {
    assert.equal(model.id, "selected");
    assert.match(JSON.stringify(context.messages), /Fix flaky tests/);
    return fauxAssistantMessage("Stabilize\n\u202etests\x1b]52;c;YQ==\x07");
  };
  const reviewing: FauxResponseFactory = async () => {
    await review.promise;
    return fauxAssistantMessage('{"status":"complete"}');
  };
  const revised: FauxResponseFactory = (context) => {
    assert.match(JSON.stringify(context.messages), /Also run lint/);
    return fauxAssistantMessage("Checks passed");
  };
  faux.setResponses([
    fauxAssistantMessage("Fresh chat"),
    summarize,
    fauxAssistantMessage("Fixed"),
    reviewing,
    revised,
    fauxAssistantMessage('{"status":"complete"}'),
    fauxAssistantMessage("Test maintenance"),
    fauxAssistantMessage("Ordinary reply"),
    fauxAssistantMessage("Other work"),
  ]);
  const { frame, submit, running, terminal, chat } = await startTerminal(
    t,
    faux.provider,
    `${faux.provider.id}/selected`,
  );
  await t.waitFor((): void => assert.match(frame(), /Fresh chat/));
  submit("/goal Fix flaky tests");
  assert.match(frame(), /Goal active · Fix flaky tests/);
  await t.waitFor((): void => {
    const view = frame();
    assert.match(view, /Goal active · Stabilize tests/);
    assert.doesNotMatch(view, /\u202e|]52;/);
    assert.match(view, /Reviewing goal/);
    assert.match(view, /╭─ Goal ─+╮/);
    assert.match(view, /│ › Fix flaky tests +│/);
  });
  submit("Also run lint");
  assert.match(frame(), /Steering \(1\) · Also run lint/);
  review.resolve();
  await t.waitFor((): void => assert.match(frame(), /Test maintenance/));
  assert.match(frame(), /Goal complete · Stabilize tests/);
  assert.match(frame(), /│ › Also run lint +│/);
  assert.match(frame(), /│ • Checks passed +│/);
  assert.doesNotMatch(frame(), /Goal active|Steering \(/);
  assert.equal(terminal.notifications.length, 1);
  assert.doesNotMatch(JSON.stringify(await chat.history()), /Stabilize/);
  submit("Next topic");
  assert.doesNotMatch(frame(), /Goal active|Goal complete|Stabilize tests/);
  await t.waitFor((): void => assert.match(frame(), /Other work/));
  assert.match(frame(), /╰─+╯ *\n › Next topic/);
  assert.doesNotMatch(frame(), /│ • Ordinary reply/);
  submit("/quit");
  await running;
});

test("a failed summary is optional and a blocked goal never shows complete", {
  timeout: 8000,
}, async (t: TestContext): Promise<void> => {
  const faux = fauxProvider({ models: [{ id: "goal" }], tokensPerSecond: 100000 });
  faux.setResponses([
    fauxAssistantMessage("Initial session"),
    fauxAssistantMessage("", { stopReason: "error", errorMessage: "summary failed" }),
    fauxAssistantMessage("Ready"),
    fauxAssistantMessage('{"status":"complete"}'),
    fauxAssistantMessage("New title"),
    fauxAssistantMessage("Second summary"),
    fauxAssistantMessage("Need permission"),
    fauxAssistantMessage('{"status":"blocked","reason":"Permission required"}'),
  ]);
  const { frame, submit, running } = await startTerminal(
    t,
    faux.provider,
    `${faux.provider.id}/goal`,
  );
  await t.waitFor((): void => assert.match(frame(), /Initial session/));
  submit("/goal First task");
  await t.waitFor((): void => assert.match(frame(), /New title/));
  assert.match(frame(), /Goal complete · First task/);
  assert.doesNotMatch(frame(), /summary failed/);
  submit("/goal Second task");
  assert.doesNotMatch(frame(), /Goal complete/);
  await t.waitFor((): void => assert.match(frame(), /Goal blocked: Permission required/));
  assert.doesNotMatch(frame(), /Goal active|Goal complete|Second summary/);
  submit("/quit");
  await running;
});

test("interrupting a goal drops pending steering and ignores its late summary", {
  timeout: 8000,
}, async (t: TestContext): Promise<void> => {
  const faux = fauxProvider({ models: [{ id: "goal" }], tokensPerSecond: 100000 });
  const review = Promise.withResolvers<void>();
  const reviewing: FauxResponseFactory = async () => {
    await review.promise;
    return fauxAssistantMessage('{"status":"complete"}');
  };
  faux.setResponses([
    fauxAssistantMessage("Start session"),
    fauxAssistantMessage("Working on it"),
    reviewing,
    fauxAssistantMessage("New work"),
    fauxAssistantMessage("New session title"),
  ]);
  const { frame, submit, terminal, chat, running } = await startTerminal(
    t,
    faux.provider,
    `${faux.provider.id}/goal`,
  );
  const summary = Promise.withResolvers<string>();
  let request: AbortSignal | undefined;
  t.mock.method(
    chat,
    "requestGoalSummary",
    (_text: string, signal: AbortSignal): Promise<string> => {
      request = signal;
      return summary.promise;
    },
  );
  await t.waitFor((): void => assert.match(frame(), /Start session/));
  submit("/goal Do work");
  await t.waitFor((): void => assert.match(frame(), /Reviewing goal/));
  submit("Do not carry over");
  terminal.input("\x1b");
  review.resolve();
  await t.waitFor((): void => assert.match(frame(), /interrupted/));
  assert.ok(request?.aborted);
  submit("Separate task");
  summary.resolve("Old summary");
  await t.waitFor((): void => assert.match(frame(), /New session title/));
  assert.doesNotMatch(frame(), /Goal active|Goal complete|Old summary|Do not carry over/);
  assert.doesNotMatch(JSON.stringify(await chat.history()), /Do not carry over/);
  submit("/quit");
  await running;
});
