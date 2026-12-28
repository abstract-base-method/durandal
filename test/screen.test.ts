import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { stripTerminalSequences, TuiAltScreen, visibleWidth } from "@earendil-works/pi-tui";
import type { Line } from "../src/chat/line.ts";
import { formatElapsed } from "../src/ui/elapsed.ts";
import { Screen } from "../src/ui/screen.ts";
import { statusRows } from "../src/ui/status.ts";
import { style } from "../src/ui/style.ts";
import { VirtualTerminal } from "./virtual-terminal.ts";

class TestScreen extends TuiAltScreen {
  frame(): string[] {
    this.requestRender();
    this.doRender();
    return this.getScreenLines().map(stripTerminalSequences);
  }
}

test("the working pulse moves a bold green highlight across four slashes and back", (t: TestContext): void => {
  t.mock.property(process, "env", { ...process.env, FORCE_COLOR: "1" });
  using screen = new Screen(new TuiAltScreen(new VirtualTerminal()), "test");
  t.mock.method(Date, "now", (): number => 1000);
  const highlight = style.brand(style.bold("╱"));
  for (const [step, offset] of [0, 1, 2, 3, 2, 1, 0].entries()) {
    screen.turn = { started: 1000 - step * 120, reviewing: false, pending: [] };
    const row = statusRows(screen, 80, 4)[0] ?? "";
    assert.match(stripTerminalSequences(row), /^ ╱╱╱╱ Working/);
    assert.equal(stripTerminalSequences(row.split(highlight)[0] ?? ""), ` ${"╱".repeat(offset)}`);
  }
});

test("workspace shortcuts reflect the active model and give way to drafts, menus and history", (t: TestContext): void => {
  const tui = new TestScreen(new VirtualTerminal());
  const screen = new Screen(tui, "notes", "ask", "/tmp/\u202eproject\n\x1b]52;c;YQ==\x07");
  tui.start();
  t.after((): void => tui.stop());
  const frame = (): string => tui.frame().join("\n");
  const setup = frame();
  assert.match(setup, /WORKSPACE {2}project/);
  assert.match(setup, /\/login +Connect a provider/);
  assert.doesNotMatch(tui.getScreenLines().join(""), /\u202e|]52;/);
  screen.model = "provider/model";
  screen.transcript.setHistory([{ role: "developer", agent: "root", path: "AGENTS.md", text: "" }]);
  const connected = frame();
  assert.match(connected, /durandal informed by AGENTS.md/);
  assert.match(connected, /\/goal +Set a goal/);
  assert.doesNotMatch(connected, /\/login/);
  screen.showPicker("effort", ["off", "low"]);
  assert.doesNotMatch(frame(), /WORKSPACE/);
  screen.clearInput();
  screen.composer.editor.setText("Draft");
  assert.doesNotMatch(frame(), /WORKSPACE/);
  screen.composer.editor.setText("");
  screen.transcript.setHistory([{ role: "user", text: "Sent" }]);
  assert.doesNotMatch(frame(), /WORKSPACE/);
  screen.transcript.setHistory([]);
  assert.match(frame(), /WORKSPACE/);
});

test("a narrow monochrome screen keeps permissions, selection and complete shortcut labels visible", (t: TestContext): void => {
  class NarrowTerminal extends VirtualTerminal {
    override get columns(): number {
      return 36;
    }
  }
  const env = { ...process.env, NO_COLOR: "1" };
  Reflect.deleteProperty(env, "FORCE_COLOR");
  t.mock.property(process, "env", env);
  const tui = new TestScreen(new NarrowTerminal());
  const screen = new Screen(tui, "long-session-name", "allow-all");
  screen.model = "provider/long-model-name";
  tui.start();
  t.after((): void => tui.stop());
  const rows = tui.frame();
  assert.match(rows[0] ?? "", /allow-all.*provider/);
  assert.doesNotMatch(rows.join("\n"), /WORKSPACE/);
  assert.match(rows.at(-1)?.trimEnd() ?? "", /Ctrl\+M model$/);
  screen.showPicker("effort", ["off", "low"]);
  assert.match(tui.frame().join("\n"), /› off ✓/);
  assert.ok(tui.getScreenLines().every((line: string): boolean => visibleWidth(line) <= 36));
});

test("only the transcript scrolls and incoming text preserves a manual scroll position", (t: TestContext): void => {
  const tui = new TestScreen(new VirtualTerminal());
  const screen = new Screen(tui, "test");
  screen.model = "provider/test";
  screen.transcript.setHistory(
    Array.from(
      { length: 40 },
      (_: unknown, i: number): Line => ({ role: "user", text: `Question ${i}` }),
    ),
  );
  tui.start();
  t.after((): void => tui.stop({ preserveScreen: true }));
  const bottom = tui.frame();
  assert.equal(bottom.length, 18);
  assert.match(bottom.join("\n"), /Question 39/);
  tui.scrollToTop();
  const top = tui.frame();
  assert.match(top.join("\n"), /Question 0/);
  assert.equal(top[0], bottom[0]);
  assert.match(top[0] ?? "", /Durandal/);
  assert.deepEqual(top.slice(-4), bottom.slice(-4));
  assert.match(top.join("\n"), /Ask anything/);
  assert.match(top.at(-1) ?? "", /\/quit/);
  screen.transcript.setPartial("Streaming response");
  assert.deepEqual(tui.frame(), top);
  tui.scrollToBottom();
  assert.match(tui.frame().join("\n"), /Streaming response/);
});

test("the session title stays on one safe header row alongside the decision model", (t: TestContext): void => {
  t.mock.property(process, "env", { ...process.env, TERM: "xterm-256color" });
  const terminal = new VirtualTerminal();
  const tui = new TestScreen(terminal);
  using screen = new Screen(tui, "resume-id");
  screen.model = "provider/chat";
  screen.decisionModel = "provider/review";
  screen.setTitle(`Audit\n\x1b]52;c;SGVsbG8=\x07 \u202efiles ${"日本語".repeat(30)}`);
  screen.setTitle(`Audit files ${"日本語".repeat(30)}`);
  assert.deepEqual(terminal.titleEvents, ["\x1b[22;0t", `Audit files ${"日本語".repeat(30)}`]);
  tui.start();
  t.after((): void => tui.stop({ preserveScreen: true }));
  const rows = tui.frame();
  assert.match(rows[0] ?? "", /resume-id/);
  assert.match(rows[1] ?? "", /Decision model · provider\/review/);
  assert.match(rows[2] ?? "", /Audit files 日本語/);
  assert.ok(visibleWidth(rows[2] ?? "") <= tui.terminal.columns);
  assert.match(rows[3] ?? "", /^─+$/);
  assert.doesNotMatch(tui.getScreenLines().join(""), /]52;/);
});

test("a dumb terminal keeps the title in the header only", (t: TestContext): void => {
  t.mock.property(process, "env", { ...process.env, TERM: "dumb" });
  const terminal = new VirtualTerminal();
  const tui = new TestScreen(terminal);
  tui.start();
  t.after((): void => tui.stop({ preserveScreen: true }));
  {
    using screen = new Screen(tui, "example");
    screen.setTitle("Session title");
    assert.match(tui.frame()[1] ?? "", /Session title/);
  }
  assert.deepEqual(terminal.titleEvents, []);
});

test("multiline prompts and Markdown fit narrow and wide terminals", (): void => {
  const screen = new Screen(new TuiAltScreen(new VirtualTerminal()), "test");
  screen.model = "provider/long-model-id";
  screen.transcript.setHistory([
    { role: "user", text: "A long question about 日本語 and emoji 🎈" },
    { role: "assistant", text: "**Hello**\n\n`code` \u001b]52;c;SGVsbG8=\u0007" },
  ]);
  screen.composer.editor.setText("line one\nline two");
  for (const width of [18, 42, 80, 140]) {
    const rows = [...screen.transcript.render(width), ...screen.renderComposer(width, 24)];
    assert.ok(rows.every((row: string): boolean => visibleWidth(row) <= width));
    assert.ok(!rows.join("").includes("]52;"));
    const text = rows.map(stripTerminalSequences).join("\n");
    assert.match(text, /Hello/);
    assert.match(text, /line one/);
    assert.match(text, /line two/);
  }
});

test("turn time includes all smaller units at each boundary", (): void => {
  assert.equal(formatElapsed(59_999), "59s");
  assert.equal(formatElapsed(60_000), "1m 0s");
  assert.equal(formatElapsed(3_599_999), "59m 59s");
  assert.equal(formatElapsed(3_600_000), "1h 0m 0s");
  assert.equal(formatElapsed(86_399_999), "23h 59m 59s");
  assert.equal(formatElapsed(86_400_000), "1d 0h 0m 0s");
  assert.equal(formatElapsed(183_845_000), "2d 3h 4m 5s");
});

test("clicks toggle individual tools and completed turns across refreshes", (t: TestContext): void => {
  const terminal = new VirtualTerminal();
  const tui = new TestScreen(terminal);
  const screen = new Screen(tui, "tools");
  screen.model = "demo";
  const tool = {
    role: "tool" as const,
    name: "echo",
    agent: "root",
    args: { value: "sample" },
    text: "ok",
    status: "done" as const,
  };
  const lines: Line[] = [
    { role: "user", text: "long message\n".repeat(25) },
    { ...tool, order: 1, group: 10 },
    { role: "agent", from: "worker", recipients: ["root"], mode: "direct", text: "update" },
    { ...tool, order: 2, group: 10, status: "running" },
    { ...tool, order: 3 },
  ];
  screen.transcript.startTurn();
  screen.transcript.setHistory(lines);
  tui.start();
  t.after((): void => tui.stop({ preserveScreen: true }));
  function click(label: string): void {
    const frame = tui.frame();
    const y = frame.findIndex((row: string): boolean => row.includes(label)) + 1;
    assert.ok(y, frame.join("\n"));
    terminal.input(`\x1b[<0;3;${y}M`);
    terminal.input(`\x1b[<0;3;${y}m`);
  }
  const frame = tui.frame();
  const index = frame.findIndex((row: string): boolean => row.includes("2 tool calls"));
  assert.ok(index >= 0, frame.join("\n"));
  assert.match(frame[index + 1] ?? "", /▸ #1/);
  assert.match(frame[index + 2] ?? "", /▸ #2/);
  assert.ok(screen.scroll.scrollTop > 0);
  click("#2");
  assert.match(tui.frame().join("\n"), /▸ #1.*\n.*▾ #2.*\n.*\{\n.*"arguments"/);
  lines[3] = { ...tool, order: 2, group: 10 };
  screen.transcript.setHistory(lines);
  assert.match(tui.frame().join("\n"), /▾ #2 root .*echo done/);
  click("#2");
  assert.doesNotMatch(tui.frame().join("\n"), /"arguments"/);
  click("update");
  assert.doesNotMatch(tui.frame().join("\n"), /▾/);
  screen.transcript.finishTurn(3_723_456);
  const summary = "Executed 3 tools - turn duration 1h 2m 3s";
  const collapsed = tui.frame().join("\n");
  assert.ok(collapsed.includes(summary), collapsed);
  assert.match(collapsed, /update/);
  assert.doesNotMatch(collapsed, /tool calls|echo/);
  click(summary);
  screen.transcript.setHistory(lines);
  tui.frame();
  tui.scrollToBottom();
  assert.match(tui.frame().join("\n"), /2 tool calls.*#1.*#2.*update.*#3/s);
  click(summary);
  assert.doesNotMatch(tui.frame().join("\n"), /echo/);
  click(summary);
  screen.transcript.startTurn();
  assert.doesNotMatch(tui.frame().join("\n"), /echo/);
  tui.scrollToBottom();
  screen.transcript.setHistory([...lines, { ...tool, order: 4 }]);
  assert.match(tui.frame().join("\n"), /#4/);
  screen.transcript.finishTurn(65_000);
  const both = tui.frame().join("\n");
  assert.ok(both.includes(summary), both);
  assert.match(both, /Executed 1 tools - turn duration 1m 5s/);
  screen.transcript.setHistory([]);
  screen.transcript.setHistory([{ ...tool, order: 1 }]);
  assert.match(tui.frame().join("\n"), /#1/);
  terminal.input("z");
  assert.equal(screen.composer.editor.getText(), "z");
});

test("each goal has one outline around its messages, steering, tools and streamed text", (): void => {
  const { transcript } = new Screen(new TuiAltScreen(new VirtualTerminal()), "notes");
  const lines: Line[] = [
    { role: "user", text: "Ordinary" },
    { role: "user", goal: "start", text: "First" },
    { role: "assistant", text: "Progress" },
    { role: "user", goal: "steer", text: "Steer" },
    { role: "agent", mode: "review", from: "reviewer", recipients: ["root"], text: "Test this" },
    { role: "tool", order: 1, agent: "root", name: "echo", args: {}, status: "done", text: "ok" },
    { role: "assistant", text: "Done" },
    { role: "user", goal: "start", text: "Second" },
  ];
  transcript.setHistory(lines);
  transcript.setPartial("Streaming 日本語 🎈");
  for (const width of [18, 40, 72]) {
    const rows = transcript.render(width).map(stripTerminalSequences);
    assert.ok(rows.every((row: string): boolean => visibleWidth(row) <= width));
    assert.equal(rows.filter((row: string): boolean => row.startsWith("╭─ Goal")).length, 2);
    assert.equal(rows.filter((row: string): boolean => row.startsWith("╰")).length, 2);
    assert.match(rows.join("\n"), /^ › Ordinary\n\n╭.*\n│ › First +│/);
    assert.match(rows.join("\n"), /│ › Steer +│[\s\S]*│ • Done +│\n│ +│\n╰─+╯\n╭─ Goal/);
    assert.match(rows.join("\n"), /│ • Streaming/);
    for (const row of rows.slice(2)) assert.equal(visibleWidth(row), width);
  }
  transcript.finishTurn(1200);
  transcript.setPartial("");
  transcript.setHistory([...lines, { role: "user", text: "Outside" }]);
  const render = (): string[] => transcript.render(72).map(stripTerminalSequences);
  assert.match(render().join("\n"), /╰─+╯\n › Outside/);
  assert.match(render().join("\n"), /│ ▸ Executed 1 tools/);
  transcript.select(1);
  const expanded = render();
  assert.match(expanded[transcript.selectedRow] ?? "", /│ ▾ #1 root · echo/);
  assert.match(expanded.join("\n"), /│ +"arguments": \{\}, +│/);
});
