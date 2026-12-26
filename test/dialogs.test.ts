import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { ROOT_CONVERSATION_ID, type ToolHookCall } from "@earendil-works/pi-durable";
import { stripTerminalSequences, TuiAltScreen } from "@earendil-works/pi-tui";
import { bindDialogs } from "../src/ui/bind-dialogs.ts";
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
  const unbind = bindDialogs(tui, chat);
  const ask = chat.questions.prompt;
  const approve = chat.permissions.prompt;
  const call: ToolHookCall = {
    type: "toolCall",
    id: "read",
    name: "read_file",
    arguments: { path: "notes.txt" },
  };
  const first = ask([{ type: "boolean", question: "Continue?" }], undefined, ROOT_CONVERSATION_ID);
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
  terminal.input("\r");
  assert.deepEqual(await first, [{ answer: true }]);
  assert.equal(await skipped, undefined);
  await t.waitFor((): void => assert.match(frame(), /Allow read_file/));
  assert.doesNotMatch(frame(), /Obsolete|Continue\?/);
  terminal.input("\x1b");
  assert.equal(await last, "deny");
  assert.equal(tui.hasOverlay(), false);
  unbind();
  assert.equal(chat.questions.prompt, previousAsk);
  assert.equal(chat.permissions.prompt, previousApproval);
});
