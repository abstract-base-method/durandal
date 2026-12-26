import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { ROOT_CONVERSATION_ID, type ToolHookCall } from "@earendil-works/pi-durable";
import { stripTerminalSequences, TuiAltScreen } from "@earendil-works/pi-tui";
import { bindDialogs } from "../src/ui/bind-dialogs.ts";
import { TerminalStatus } from "../src/ui/terminal-status.ts";
import { toolFixture } from "./tool-fixture.ts";
import { VirtualTerminal } from "./virtual-terminal.ts";

test("questions and approvals share one overlay and skip requests cancelled in the queue", {
  timeout: 5000,
}, async (t: TestContext): Promise<void> => {
  const { chat } = await toolFixture(t);
  const terminal = new VirtualTerminal();
  const tui = new TuiAltScreen(terminal);
  tui.start();
  t.after((): void => tui.stop({ preserveScreen: true }));
  function frame(): string {
    tui.renderNow();
    return tui.getScreenLines().map(stripTerminalSequences).join("\n");
  }

  const previousAsk = async (): Promise<undefined> => undefined;
  const previousApproval = async (): Promise<"deny"> => "deny";
  chat.questions.prompt = previousAsk;
  chat.permissions.prompt = previousApproval;
  using status = new TerminalStatus(terminal, true);
  status.setTurn("working");
  const unbind = bindDialogs(tui, chat, status);
  const ask = chat.questions.prompt;
  const approve = chat.permissions.prompt;
  const call: ToolHookCall = {
    type: "toolCall",
    id: "read",
    name: "read_file",
    arguments: { path: "notes.txt" },
  };
  const first = ask(
    [
      { type: "boolean", question: "Continue?" },
      { type: "boolean", question: "Confirm?" },
    ],
    undefined,
    ROOT_CONVERSATION_ID,
  );
  const controller = new AbortController();
  const skipped = ask(
    [{ type: "text", question: "Obsolete" }],
    controller.signal,
    ROOT_CONVERSATION_ID,
  );
  const last = approve(call, undefined, ROOT_CONVERSATION_ID);
  controller.abort();
  await t.waitFor((): void => assert.match(frame(), /Continue\?/));
  assert.doesNotMatch(frame(), /Obsolete|Allow read_file/);
  assert.deepEqual(terminal.notifications, ["\x1b]9;Durandal: Question needs an answer\x07"]);
  assert.equal(terminal.statuses.at(-1)?.kind, "question");
  terminal.input("\r");
  assert.match(frame(), /Confirm\?/);
  assert.equal(terminal.notifications.length, 1);
  terminal.input("\r");
  assert.deepEqual(await first, [{ answer: true }, { answer: true }]);
  assert.equal(await skipped, undefined);
  await t.waitFor((): void => assert.match(frame(), /Allow read_file/));
  assert.doesNotMatch(frame(), /Obsolete|Continue\?/);
  assert.equal(terminal.statuses.at(-1)?.kind, "permission");
  terminal.input("\x1b");
  assert.equal(await last, "deny");
  assert.equal(tui.hasOverlay(), false);
  assert.deepEqual(terminal.notifications, [
    "\x1b]9;Durandal: Question needs an answer\x07",
    "\x1b]9;Durandal: Tool approval needed\x07",
  ]);
  assert.deepEqual(terminal.statuses.at(-1), { state: "working", app: "durandal" });
  unbind();
  assert.equal(chat.questions.prompt, previousAsk);
  assert.equal(chat.permissions.prompt, previousApproval);
});

test("muting desktop alerts keeps program status active across a dialog", (): void => {
  const terminal = new VirtualTerminal();
  using status = new TerminalStatus(terminal, false);
  status.setTurn("working");
  status.block("question");
  status.setTurn("done");
  assert.deepEqual(terminal.statuses.at(-1), {
    state: "blocked",
    app: "durandal",
    kind: "question",
    message: "Question needs an answer",
  });
  status.unblock();
  assert.equal(terminal.statuses.at(-1)?.state, "done");
  assert.deepEqual(terminal.notifications, []);
});
