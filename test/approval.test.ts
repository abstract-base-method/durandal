import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { stripTerminalSequences, TuiAltScreen } from "@earendil-works/pi-tui";
import { requestApproval } from "../src/ui/approval.ts";
import { escapeTerminalText } from "../src/ui/terminal-text.ts";
import { VirtualTerminal } from "./virtual-terminal.ts";

function setup(t: TestContext): { terminal: VirtualTerminal; tui: TuiAltScreen; frame(): string } {
  const terminal = new VirtualTerminal();
  const tui = new TuiAltScreen(terminal);
  tui.start();
  t.after((): void => tui.stop({ preserveScreen: true }));
  function frame(): string {
    tui.renderNow();
    return tui.getScreenLines().map(stripTerminalSequences).join("\n");
  }
  return { terminal, tui, frame };
}

test("approval dialog defaults to denial and lets the user scope a session grant", async (t: TestContext): Promise<void> => {
  const { terminal, tui, frame } = setup(t);
  const call = {
    type: "toolCall" as const,
    id: "call",
    name: "write_file",
    arguments: { path: "/tmp/example", content: "example" },
  };
  const first = requestApproval(tui, call);
  const screen = frame();
  assert.match(screen, /Allow write_file/);
  assert.match(screen, /\/tmp\/example/);
  assert.match(screen, /allow this time/);
  assert.match(screen, /allow for this session/);
  assert.match(screen, /deny/);
  terminal.input("\r");
  assert.equal(await first, "deny");
  const scoped = requestApproval(tui, call);
  terminal.input("\x1b[A");
  terminal.input("\r");
  assert.equal(await scoped, "session-path");
  const all = requestApproval(tui, call);
  terminal.input("\x1b[A");
  terminal.input("\t");
  terminal.input("\r");
  assert.equal(await all, "session-tool");
  const local = requestApproval(tui, call, undefined, "root", "/tmp");
  terminal.input("\x1b[A");
  terminal.input("\t");
  assert.match(frame(), /within \/tmp/);
  terminal.input("\r");
  assert.equal(await local, "allow-from-base");
  const once = requestApproval(tui, call);
  terminal.input("\x1b[A");
  terminal.input("\x1b[A");
  terminal.input("\r");
  assert.equal(await once, "once");
  const denied = requestApproval(tui, call);
  terminal.input("\x1b[B");
  terminal.input("\r");
  assert.equal(await denied, "deny-session");
  const pathless = requestApproval(tui, { ...call, name: "question", arguments: {} });
  terminal.input("\x1b[A");
  terminal.input("\t");
  assert.match(frame(), /Session scope.*all calls/);
  assert.doesNotMatch(frame(), /Tab to change/);
  terminal.input("\r");
  assert.equal(await pathless, "session-tool");
  const transfer = requestApproval(tui, {
    ...call,
    name: "copy_to_container",
    arguments: { path: "/tmp/note", container: "sandbox", target: "/note" },
  });
  assert.match(frame(), /Session scope.*this container and both paths/);
  terminal.input("\u001b");
  assert.equal(await transfer, "deny");
  const controller = new AbortController();
  const pending = requestApproval(tui, call, controller.signal);
  controller.abort();
  assert.equal(await pending, "deny");
  assert.ok(!tui.hasOverlay());
});

test("approval labels and error text show controls, bidi and default-ignorable characters", async (t: TestContext): Promise<void> => {
  assert.equal(
    escapeTerminalText("a\u0000\u0085\u202e\u2066\u00ad\ud800"),
    "a\\u0000\\u0085\\u202e\\u2066\\u00ad\\ud800",
  );
  assert.equal(escapeTerminalText("first\nsecond", true), "first\nsecond");
  assert.equal(escapeTerminalText("a\u00a0\u0301\u2800"), "a\\u00a0\\u0301\\u2800");
  const { terminal, tui, frame } = setup(t);
  const call = {
    type: "toolCall" as const,
    id: "call",
    name: "write_file\u202Eevil",
    arguments: { path: "/tmp\u2066fake", content: "\u001b[2J" },
  };
  const pending = requestApproval(tui, call, undefined, "agent\u200Bname", "/safe\u202Ebase");
  terminal.input("\t");
  const screen = frame();
  assert.match(screen, /write_file\\u202eevil/);
  assert.match(screen, /agent\\u200bname/);
  assert.match(screen, /fake/);
  assert.match(screen, /within \/safe\\u202ebase/);
  terminal.input("\u001b");
  assert.equal(await pending, "deny");
});

test("one-time approval scope excludes reusable grants", async (t: TestContext): Promise<void> => {
  const { terminal, tui, frame } = setup(t);
  const call = {
    type: "toolCall" as const,
    id: "call",
    name: "exec_container",
    arguments: { container: "external", command: "true" },
  };
  const pending = requestApproval(tui, call, undefined, "root", undefined, undefined, "once");
  const screen = frame();
  assert.doesNotMatch(screen, /session/i);
  assert.match(screen, /allow this time/);
  terminal.input("\x1b[A");
  terminal.input("\r");
  assert.equal(await pending, "once");
});

test("custom tool approval displays structured path arguments", async (t: TestContext): Promise<void> => {
  const { terminal, tui, frame } = setup(t);
  const call = {
    type: "toolCall" as const,
    id: "call",
    name: "custom_tool",
    arguments: { path: ["/tmp/private"], force: true },
  };
  const pending = requestApproval(tui, call);
  const screen = frame();
  assert.match(screen, /"path": \[/);
  assert.match(screen, /"\/tmp\/private"/);
  assert.match(screen, /"force": true/);
  terminal.input("\r");
  assert.equal(await pending, "deny");
});

test("protected path and web approval dialogs describe only the permitted scope", async (t: TestContext): Promise<void> => {
  const { terminal, tui, frame } = setup(t);
  const call = {
    type: "toolCall" as const,
    id: "call",
    name: "read_file",
    arguments: { path: "/project/.env" },
  };
  const restricted = requestApproval(tui, call, undefined, "root", "/project", undefined, "path");
  terminal.input("\t");
  assert.match(frame(), /only this path/);
  assert.doesNotMatch(frame(), /Tab to change|all paths/);
  terminal.input("\x1b[A");
  terminal.input("\r");
  assert.equal(await restricted, "session-path");
  const query = requestApproval(
    tui,
    { ...call, name: "web_get", arguments: { url: "https://example.org", query: "Summary" } },
    undefined,
    "root",
    undefined,
    undefined,
    "origin-query",
  );
  assert.match(frame(), /this origin, page queries only/);
  assert.doesNotMatch(frame(), /all calls/);
  terminal.input("\x1b[A");
  terminal.input("\r");
  assert.equal(await query, "session-tool");
});
