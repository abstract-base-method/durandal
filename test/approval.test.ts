import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { stripTerminalSequences, TuiAltScreen } from "@earendil-works/pi-tui";
import { requestApproval } from "../src/ui/approval.ts";
import { VirtualTerminal } from "./virtual-terminal.ts";

test("approval dialog defaults to denial and lets the user scope a session grant", async (t: TestContext): Promise<void> => {
  const terminal = new VirtualTerminal();
  const tui = new TuiAltScreen(terminal);
  tui.start();
  t.after((): void => tui.stop({ preserveScreen: true }));
  const call = {
    type: "toolCall" as const,
    id: "call",
    name: "write_file",
    arguments: { path: "/tmp/example", content: "example" },
  };
  const first = requestApproval(tui, call);
  tui.renderNow();
  const screen = tui.getScreenLines().map(stripTerminalSequences).join("\n");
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
  tui.renderNow();
  assert.match(tui.getScreenLines().map(stripTerminalSequences).join("\n"), /within \/tmp/);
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
  tui.renderNow();
  assert.doesNotMatch(tui.getScreenLines().map(stripTerminalSequences).join("\n"), /Session scope/);
  terminal.input("\r");
  assert.equal(await pathless, "session-tool");
  const controller = new AbortController();
  const pending = requestApproval(tui, call, controller.signal);
  controller.abort();
  assert.equal(await pending, "deny");
  assert.ok(!tui.hasOverlay());
});
