import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { stripTerminalSequences, TuiAltScreen } from "@earendil-works/pi-tui";
import type { AgentView, Prompt, TodoNode } from "../src/chat/session.ts";
import { bindInput } from "../src/ui/bind-input.ts";
import { Screen } from "../src/ui/screen.ts";
import { VirtualTerminal } from "./virtual-terminal.ts";

interface InputWindow {
  terminal: VirtualTerminal;
  screen: Screen;
  events: string[];
  catalog: string[];
  submit(text: string): void;
  rendered(): string;
  unbind(): void;
}

function inputWindow(t: TestContext): InputWindow {
  const terminal = new VirtualTerminal();
  const tui = new TuiAltScreen(terminal);
  const screen = new Screen(tui, "commands");
  const events: string[] = [];
  const catalog: string[] = [];
  const unbind = bindInput(tui, screen, {
    catalog,
    skills: new Map([
      ["review", "Review changes"],
      ["docs", "Write docs"],
    ]),
    efforts: ["off", "low", "high"],
    themes: ["marathon", "system"],
    modes: ["ask", "deny-all"],
    previewTheme(name: string | undefined): void {
      events.push(`preview ${name ?? "off"}`);
    },
    choose(kind: string, value: string): void {
      events.push(`${kind} ${value}`);
    },
    async agents(selected: string): Promise<AgentView> {
      return {
        nodes: [
          { name: "root", parent: undefined },
          { name: "one", parent: "root" },
          { name: "two", parent: "root" },
          { name: "three", parent: "two" },
        ],
        model: "demo/chat",
        selected,
        lines: [{ role: "assistant", text: `Chat for ${selected}` }],
        partial: "",
        running: false,
      };
    },
    send({ text, kind }: Prompt): void {
      events.push(kind === "goal" ? `goal ${text}` : text);
    },
    newSession(): void {
      events.push("new");
    },
    reset(): void {
      events.push("clear");
    },
    login(query: string): void {
      events.push(query);
    },
    quit(): void {
      events.push("quit");
    },
    abort(): void {
      events.push("abort");
    },
    warn(error: unknown): void {
      events.push(String(error));
    },
  });
  tui.start();
  t.after((): void => {
    unbind();
    tui.stop({ preserveScreen: true });
  });
  function submit(text: string): void {
    screen.composer.editor.setText(text);
    terminal.input("\r");
  }
  function rendered(): string {
    tui.renderNow();
    return tui.getScreenLines().map(stripTerminalSequences).join("\n");
  }
  return { terminal, screen, events, catalog, submit, rendered, unbind };
}

test("commands filter models, complete prefixes and dispatch the selected action", (t: TestContext): void => {
  const { terminal, screen, events, catalog, submit, rendered } = inputWindow(t);
  terminal.input("/");
  assert.match(rendered(), /\/new/);
  assert.match(rendered(), /\/clear/);
  terminal.input("\x1b[B");
  terminal.input("\t");
  assert.equal(screen.composer.editor.getText(), "/model");
  assert.doesNotMatch(rendered(), /\/new/);
  terminal.input("\x1b");
  submit("/ne");
  assert.equal(events.shift(), "new");
  submit("/cl");
  assert.equal(events.shift(), "clear");
  submit("/ex");
  assert.equal(events.shift(), "quit");
  submit("/model");
  assert.match(events.shift() ?? "", /No chat models/);
  catalog.push("one/demo", "two/test", "two/demo", "two/demo-plus");
  submit("/model TWO demo");
  terminal.input("\x1b[B");
  terminal.input("\r");
  submit("hello");
  submit("/login copilot");
  submit("/new");
  submit("/quit");
  assert.deepEqual(events.splice(0), ["model two/demo-plus", "hello", "copilot", "new", "quit"]);
});

test("/help shows usage while completion inserts only the selected name", (t: TestContext): void => {
  const { screen, terminal, submit, rendered } = inputWindow(t);
  submit("/help");
  const menu = rendered();
  assert.match(menu, /\/model \[query\].*Ctrl\+M/);
  assert.match(menu, /\/goal <request>/);
  assert.match(menu, /\/quit, \/exit +Exit/);
  screen.composer.editor.setText("/mo");
  terminal.input("\t");
  assert.equal(screen.composer.editor.getText(), "/model");
  screen.composer.editor.setText("/ex");
  assert.match(rendered(), /\/exit +Alias for \/quit/);
  terminal.input("\t");
  assert.equal(screen.composer.editor.getText(), "/exit");
});

test("settings shortcuts preserve the draft and goal submission requires a request", (t: TestContext): void => {
  const { terminal, screen, events, catalog, submit, rendered } = inputWindow(t);
  catalog.push("one/demo", "two/test", "two/demo", "two/demo-plus");
  screen.model = "one/demo";
  screen.effort = "low";
  assert.match(rendered(), /one\/demo · effort low/);
  submit("/permissions");
  assert.match(rendered(), /Select permissions/);
  terminal.input("\x1b[B");
  terminal.input("\r");
  submit("/permissions ask");
  submit("/effort high");
  submit("/goal");
  assert.equal(screen.composer.editor.getText(), "/goal ");
  submit("/goal finish this");
  screen.composer.editor.setText("draft");
  terminal.input("\x14");
  assert.match(rendered(), /Select effort/);
  assert.match(rendered(), /More reasoning/);
  terminal.input("\x1b[B");
  terminal.input("\r");
  assert.equal(screen.composer.editor.getText(), "draft");
  terminal.input("\x1b[109;5u");
  assert.match(rendered(), /Select model/);
  terminal.input("\x1b");
  assert.equal(screen.composer.editor.getText(), "draft");
  terminal.input("\x1b");
  assert.deepEqual(events.splice(0), [
    "permissions deny-all",
    "permissions ask",
    "effort high",
    "goal finish this",
    "effort high",
  ]);
});

test("editing in an external editor preserves the draft on failure", async (t: TestContext): Promise<void> => {
  const { screen, terminal, events } = inputWindow(t);
  const key = "EDITOR";
  const original = process.env[key];
  t.after((): void => {
    if (original === undefined) delete process.env[key];
    else process.env[key] = original;
  });
  const { editor } = screen.composer;
  editor.setText("draft '$HOME'");
  process.env[key] =
    `"${process.execPath}" -e 'require("node:fs").appendFileSync(process.argv[1], "\\nsecond line\\n")'`;
  terminal.input("\x07");
  await t.waitFor((): void => assert.equal(editor.getText(), "draft '$HOME'\nsecond line"));
  assert.equal(events.length, 0);
  process.env[key] = "false";
  terminal.input("\x07");
  await t.waitFor((): void => assert.match(events[0] ?? "", /Draft unchanged/));
  assert.equal(editor.getText(), "draft '$HOME'\nsecond line");
  events.shift();
  delete process.env[key];
  terminal.input("\x07");
  await t.waitFor((): void => assert.match(events[0] ?? "", /Set \$EDITOR/));
  events.shift();
  terminal.input("\x1b");
});

test("tool inspection follows the selection and closes with Escape", (t: TestContext): void => {
  const { screen, terminal, rendered } = inputWindow(t);
  const tool = {
    role: "tool" as const,
    name: "echo",
    agent: "root",
    args: { word: "green" },
    text: JSON.stringify({ reply: "blue" }),
    status: "done" as const,
  };
  screen.transcript.setHistory([
    { ...tool, order: 1 },
    { ...tool, order: 2 },
  ]);
  assert.match(rendered(), /#1 root .*echo done/);
  assert.doesNotMatch(rendered(), /"arguments"/);
  terminal.input("\x0f");
  assert.match(rendered(), /▾ #2/);
  assert.match(rendered(), /"arguments"/);
  assert.match(rendered(), /"reply": "blue"/);
  terminal.input("\x1b[A");
  assert.match(rendered(), /▾ #1/);
  terminal.input("\x1b");
  assert.doesNotMatch(rendered(), /"arguments"/);
});

test("a busy chat accepts multiline prompts and queues settings but refuses reset", (t: TestContext): void => {
  const { terminal, screen, events, catalog, submit, rendered } = inputWindow(t);
  catalog.push("one/demo", "two/test", "two/demo", "two/demo-plus");
  screen.model = "one/demo";
  screen.effort = "low";
  const { editor } = screen.composer;
  screen.turn = { started: Date.now(), reviewing: false, pending: [] };
  for (const command of ["/new", "/clear"]) {
    submit(command);
    assert.match(events.shift() ?? "", /unavailable during a turn/);
    assert.equal(editor.getText(), command);
  }
  editor.setText("");
  terminal.input("a");
  terminal.input("\x1b[13;3u");
  terminal.input("b");
  terminal.input("\x1b\r");
  terminal.input("c");
  assert.equal(screen.composer.editor.getText(), "a\nb\nc");
  terminal.input("\r");
  assert.deepEqual(events.splice(0), ["a\nb\nc"]);
  assert.equal(screen.composer.editor.getText(), "");
  terminal.input("\x1b[109;5u");
  assert.match(rendered(), /next turn/);
  terminal.input("\x1b[B");
  terminal.input("\r");
  submit("/effort");
  terminal.input("\x1b");
  submit("/permissions deny-all");
  assert.deepEqual(events.splice(0), ["model two/test", "permissions deny-all"]);
  screen.queued = { name: "two/test", effort: "high" };
  screen.turn.reviewing = true;
  assert.match(rendered(), /Next turn · two\/test · effort high/);
  assert.match(rendered(), /Reviewing goal/);
});

test("the agent browser navigates parents, children and peers and returns to the transcript", async (t: TestContext): Promise<void> => {
  const { screen, terminal, submit, rendered } = inputWindow(t);
  const tool = {
    role: "tool" as const,
    name: "echo",
    agent: "root",
    args: { word: "green" },
    text: JSON.stringify({ reply: "blue" }),
    status: "done" as const,
  };
  screen.transcript.setHistory([
    { ...tool, order: 1 },
    { ...tool, order: 2 },
  ]);
  screen.turn = { started: Date.now(), reviewing: false, pending: [] };
  submit("/agents");
  await setImmediate();
  assert.match(rendered(), /Chat for root/);
  for (const [key, name] of [
    ["B", "one"],
    ["C", "two"],
    ["B", "three"],
    ["A", "two"],
    ["C", "one"],
  ]) {
    terminal.input(`\x1b[${key}`);
    await setImmediate();
    assert.ok(rendered().includes(`Chat for ${name}`), rendered());
  }
  terminal.input("\x1b[D");
  assert.match(rendered(), /#1 root .*echo done/);
  screen.transcript.setHistory([
    {
      role: "agent",
      mode: "broadcast",
      from: "agent-2",
      recipients: ["agent-3"],
      text: "full message on the timeline",
    },
  ]);
  assert.match(rendered(), /broadcast · agent-2 → agent-3/);
  assert.match(rendered(), /full message on the timeline/);
});

test("command arguments and availability are checked before dispatch", (t: TestContext): void => {
  const { screen, submit, events, rendered } = inputWindow(t);
  screen.turn = { started: Date.now(), reviewing: false, pending: [] };
  screen.composer.editor.setText("/");
  assert.match(rendered(), /\/goal/);
  assert.doesNotMatch(rendered(), /\/new|\/clear|\/quit|\/exit/);
  submit("/goal\nfix this\nthen test");
  submit("/permissions\task");
  submit("/quit");
  assert.deepEqual(events.splice(0), [
    "goal fix this\nthen test",
    "permissions ask",
    "That command is unavailable during a turn.",
  ]);
  assert.equal(screen.composer.editor.getText(), "/quit");
  screen.turn = undefined;
  submit("/new accidental");
  submit("/clear accidental");
  submit("/nonexistent");
  assert.deepEqual(events, [
    "/new takes no arguments.",
    "/clear takes no arguments.",
    "Unknown command. Use /help for shortcuts.",
  ]);
});

test("unbinding input stops the old command handlers", (t: TestContext): void => {
  const { terminal, unbind, submit, events } = inputWindow(t);
  unbind();
  terminal.input("\x03");
  submit("/new");
  assert.deepEqual(events, []);
});

test("/skills filters skills and prepares an editable prompt without sending it", (t: TestContext): void => {
  const { terminal, screen, events, submit, rendered } = inputWindow(t);
  submit("/skills");
  assert.match(rendered(), /Select skill/);
  assert.match(rendered(), /Review changes/);
  terminal.input("doc");
  assert.doesNotMatch(rendered(), /Review changes/);
  terminal.input("\r");
  assert.equal(screen.composer.editor.getText(), "/skill docs ");
  assert.deepEqual(events, []);
  submit("/skill docs  Update\nthe README");
  submit("/skill review");
  submit("/skill missing");
  assert.deepEqual(events, [
    "Use the docs skill.\n\nUpdate\nthe README",
    "Use the review skill.",
    "Unknown skill. Use /skills to browse available skills.",
  ]);
});

test("both skill aliases suggest names immediately and Tab completes the arrow selection", (t: TestContext): void => {
  const { screen, terminal, events, rendered } = inputWindow(t);
  const { editor } = screen.composer;
  for (const command of ["/skill", "/skills"]) {
    editor.setText("");
    for (const key of command) terminal.input(key);
    assert.match(rendered(), /Tab to complete/);
    assert.match(rendered(), /› review +Review changes/);
    assert.match(rendered(), /docs +Write docs/);
    terminal.input("\x1b[B");
    assert.match(rendered(), /› docs +Write docs/);
    terminal.input("\x1b[A");
    terminal.input("\x1b[A");
    terminal.input("\t");
    assert.equal(editor.getText(), `${command} docs `);
    assert.doesNotMatch(rendered(), /Select skill/);
  }
  assert.deepEqual(events, []);
  terminal.input("\r");
  assert.deepEqual(events, ["Use the docs skill."]);
});

test("inline skill suggestions filter at the caret and preserve surrounding text", (t: TestContext): void => {
  const { screen, terminal, events, rendered } = inputWindow(t);
  const { editor } = screen.composer;
  editor.setText("Keep this line\nPlease use /skills reZZ today");
  for (let i = 0; i < "ZZ today".length; i++) terminal.input("\x1b[D");
  assert.match(rendered(), /› review/);
  assert.doesNotMatch(rendered(), /Write docs/);
  terminal.input("\t");
  assert.equal(editor.getText(), "Keep this line\nPlease use /skills review today");
  assert.doesNotMatch(rendered(), /Select skill/);
  terminal.input("!");
  terminal.input("\r");
  assert.deepEqual(events, ["Keep this line\nPlease use /skills review! today"]);
});

test("skill completion dismisses without clearing a draft and ignores unrelated tokens", (t: TestContext): void => {
  const { screen, terminal, events, rendered } = inputWindow(t);
  const { editor } = screen.composer;
  for (const draft of ["src/skills", "/skills-extra", "/skill docs request", "See /skill/notes"]) {
    editor.setText(draft);
    assert.doesNotMatch(rendered(), /Select skill/);
  }
  editor.setText("Use /skill missing");
  assert.match(rendered(), /No matches/);
  terminal.input("\t");
  assert.equal(editor.getText(), "Use /skill missing");
  editor.setText("Use /skill ");
  assert.match(rendered(), /Select skill/);
  terminal.input("\x1b");
  assert.doesNotMatch(rendered(), /Select skill/);
  assert.equal(editor.getText(), "Use /skill ");
  terminal.input("d");
  terminal.input("\t");
  assert.equal(editor.getText(), "Use /skill docs ");
  assert.deepEqual(events, []);
});

test("command completion hands off to skill names and the standalone picker also accepts Tab", (t: TestContext): void => {
  const { screen, terminal, submit, events, rendered } = inputWindow(t);
  const { editor } = screen.composer;
  editor.setText("/sk");
  terminal.input("\t");
  assert.equal(editor.getText(), "/skill");
  assert.match(rendered(), /Select skill/);
  terminal.input(" ");
  terminal.input("r");
  terminal.input("\t");
  assert.equal(editor.getText(), "/skill review ");
  submit("/skills");
  terminal.input("\x1b[B");
  terminal.input("\t");
  assert.equal(editor.getText(), "/skill docs ");
  assert.deepEqual(events, []);
});

function task(key: string, parent?: string): TodoNode {
  return {
    key,
    id: key,
    parent,
    owner: "root",
    task: key,
    status: "pending",
    agents: [],
    blockedBy: [],
  };
}

test("/todo opens a live modal with parent, child and peer navigation; /subagents follows task groups", async (t: TestContext): Promise<void> => {
  const { screen, terminal, submit, rendered, events } = inputWindow(t);
  screen.turn = { started: Date.now(), reviewing: false, pending: [] };
  submit("/todo");
  assert.match(rendered(), /No tasks yet/);
  const group = task("Publish");
  const write = task("Write", "Publish");
  const review = task("Review", "Publish");
  write.agents.push({ name: "one", working: true });
  review.blockedBy.push("Write");
  screen.todos.update([group, write, review, task("Other")]);
  assert.match(rendered(), /› ○ Publish/);
  terminal.input("\x1b[B");
  assert.match(rendered(), /one working/);
  terminal.input("\x1b[C");
  assert.match(rendered(), /Review · blocked by Write/);
  terminal.input("\x1b[A");
  assert.match(rendered(), /› ○ Publish/);
  terminal.input("\x1b[C");
  assert.match(rendered(), /› ○ Other/);
  terminal.input("\x1b[D");
  assert.doesNotMatch(rendered(), /next peer/);
  submit("/subagents");
  await setImmediate();
  assert.match(rendered(), /one · Write/);
  terminal.input("\x1b[B");
  await setImmediate();
  assert.match(rendered(), /› .*Publish/);
  terminal.input("\x1b[B");
  await setImmediate();
  assert.match(rendered(), /Chat for one/);
  terminal.input("\x1b[A");
  terminal.input("\x1b[C");
  await setImmediate();
  assert.match(rendered(), /Chat for two/);
  terminal.input("\x1b[D");
  assert.deepEqual(events, []);
});

test("the right fifth tracks root tasks and live descendants, not review status", (t: TestContext): void => {
  const { screen, rendered } = inputWindow(t);
  const group = task("Publish");
  const item = task("Worker", group.key);
  item.agents.push({ name: "one", working: true });
  screen.todos.update([group, item]);
  const lines = rendered().split("\n");
  assert.equal(lines[0]?.indexOf("│"), 58, lines.join("\n"));
  assert.match(rendered(), /Publish/);
  assert.match(rendered(), /1 sub 1 live/);
  assert.doesNotMatch(rendered(), /Worker/);
  item.agents = [{ name: "one", working: false }];
  item.status = "in_progress";
  screen.todos.update([group, item]);
  assert.match(rendered(), /1 sub 0 live/);
  screen.todos.update([{ ...group, status: "done" }, item]);
  assert.doesNotMatch(rendered(), /Publish|Todo/);
});
