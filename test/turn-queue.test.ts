import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { setImmediate } from "node:timers/promises";
import {
  type AssistantMessage,
  type FauxResponseFactory,
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai";
import { MemoryStorage } from "@earendil-works/pi-durable";
import { stripTerminalSequences, TuiAltScreen } from "@earendil-works/pi-tui";
import type { Line } from "../src/chat/line.ts";
import { openChat } from "../src/chat.ts";
import { Screen } from "../src/ui/screen.ts";
import { TerminalStatus } from "../src/ui/terminal-status.ts";
import { ThemedTui } from "../src/ui/theme/themed-tui.ts";
import { createTurnQueue } from "../src/ui/turn-queue.ts";
import { fauxModels } from "./faux-models.ts";
import { VirtualTerminal } from "./virtual-terminal.ts";

test("titles use resumed history and the selected model without blocking or entering chat", {
  timeout: 5000,
}, async (t: TestContext): Promise<void> => {
  const { models, faux } = fauxModels({ models: [{ id: "first" }, { id: "second" }] });
  const chat = await openChat(new MemoryStorage(), models);
  t.after((): Promise<void> => chat.close());
  const release = Promise.withResolvers<void>();
  const requests: string[] = [];
  const signals: (AbortSignal | undefined)[] = [];
  const title: FauxResponseFactory = async (context, options, _state, model) => {
    requests.push(`${model.id} ${JSON.stringify(context.messages)}`);
    signals.push(options?.signal);
    if (requests.length === 1) {
      await release.promise;
      return fauxAssistantMessage("Outdated title");
    }
    return fauxAssistantMessage("Revised title");
  };
  faux.setResponses([
    fauxAssistantMessage("Earlier reply"),
    title,
    fauxAssistantMessage("Latest reply"),
    title,
  ]);
  await chat.send("Original task");
  const initial = await chat.history();
  const tui = new ThemedTui(new VirtualTerminal(), undefined);
  const screen = new Screen(tui, chat.session);
  using status = new TerminalStatus(tui.terminal, false);
  tui.start();
  t.after((): void => tui.stop({ preserveScreen: true }));
  const turns = await createTurnQueue(tui, screen, chat, status, (error: unknown): void =>
    assert.fail(String(error)),
  );
  t.after((): void => {
    release.resolve();
    turns.close();
  });
  await t.waitFor((): void => assert.equal(requests.length, 1));
  assert.match(requests[0] ?? "", /^first .*session title.*Original task.*Earlier reply/);
  assert.doesNotMatch(requests[0] ?? "", /AGENTS.md|toolsAdded/);
  await chat.selectModel(`${faux.provider.id}/second`);
  turns.send({ kind: "message", text: "Follow up" });
  await t.waitFor((): void => {
    tui.renderNow();
    assert.match(stripTerminalSequences(tui.getScreenLines()[1] ?? ""), /Revised title/);
  });
  assert.match(requests[1] ?? "", /^second .*Original task.*Follow up.*Latest reply/);
  assert.equal(signals[0]?.aborted, true);
  release.resolve();
  await setImmediate();
  tui.renderNow();
  assert.doesNotMatch(tui.getScreenLines().join("\n"), /Outdated title/);
  assert.deepEqual(await chat.history(), [
    ...initial,
    { role: "user", text: "Follow up" },
    { role: "assistant", text: "Latest reply" },
  ]);
  turns.close();
  assert.equal(signals[1]?.aborted, true);
});

test("late tool history cannot replace a newer view of the same turn", async (t: TestContext): Promise<void> => {
  const { models } = fauxModels();
  const chat = await openChat(new MemoryStorage(), models);
  const tui = new TuiAltScreen(new VirtualTerminal());
  using status = new TerminalStatus(tui.terminal, false);
  const screen = new Screen(tui, "history");
  const finish = Promise.withResolvers<void>();
  let update: (() => void) | undefined;
  let stream: ((text: string) => void) | undefined;
  const reads: Promise<Line[]>[] = [];
  const turns = await createTurnQueue(
    tui,
    screen,
    {
      ...chat,
      history: async (): Promise<Line[]> => reads.shift() ?? [],
      resume: (): Promise<void> => finish.promise,
      stream(listener: (text: string) => void): () => void {
        stream = listener;
        return (): void => {
          stream = undefined;
        };
      },
      onToolsChanged(listener: () => void): () => void {
        update = listener;
        return (): void => {
          update = undefined;
        };
      },
    },
    status,
    (error: unknown): void => assert.fail(String(error)),
  );
  t.after(async (): Promise<void> => {
    finish.resolve();
    turns.close();
    await chat.close();
  });
  const older = Promise.withResolvers<Line[]>();
  const failed = Promise.withResolvers<Line[]>();
  const latest = Promise.withResolvers<Line[]>();
  reads.push(older.promise, failed.promise, latest.promise);
  assert.ok(update);
  assert.ok(stream);
  update();
  update();
  update();
  stream("in progress");
  latest.resolve([{ role: "assistant", text: "latest" }]);
  await setImmediate();
  older.resolve([{ role: "assistant", text: "outdated" }]);
  failed.reject(new Error("outdated error"));
  await setImmediate();
  const rows = screen.transcript.render(70).map(stripTerminalSequences).join("\n");
  assert.match(rows, /latest/);
  assert.doesNotMatch(rows, /outdated/);
  assert.match(rows, /in progress/);
  assert.equal(screen.notice, "");
  const current = Promise.withResolvers<Line[]>();
  reads.push(current.promise);
  update();
  current.reject(new Error("current error"));
  await setImmediate();
  assert.equal(screen.notice, "current error");
  finish.resolve();
  await t.waitFor((): void => assert.equal(screen.turn, undefined));
  turns.close();
  assert.equal(update, undefined);
  assert.equal(stream, undefined);
  assert.doesNotMatch(screen.transcript.render(70).join("\n"), /in progress/);
});

test("the session panel tracks a foreground worker through its own nested plan and review", {
  timeout: 5000,
}, async (t: TestContext): Promise<void> => {
  const { models, faux } = fauxModels();
  const chat = await openChat(new MemoryStorage(), models);
  t.after((): Promise<void> => chat.close());
  const tui = new TuiAltScreen(new VirtualTerminal());
  const screen = new Screen(tui, chat.session);
  using status = new TerminalStatus(tui.terminal, false);
  tui.start();
  t.after((): void => tui.stop());
  const turns = await createTurnQueue(
    tui,
    screen,
    {
      ...chat,
      requestTitle: async (): Promise<undefined> => undefined,
    },
    status,
    (error: unknown): void => assert.fail(String(error)),
  );
  const release = Promise.withResolvers<void>();
  t.after((): void => {
    release.resolve();
    turns.close();
  });
  await t.waitFor((): void => assert.equal(screen.turn, undefined));
  const assign = (task: string): AssistantMessage =>
    fauxAssistantMessage(
      [
        fauxToolCall("todo", { action: "set", tasks: [{ id: "same", task }] }),
        fauxToolCall("todo", { action: "delegate", id: "same" }),
      ],
      { stopReason: "toolUse" },
    );
  faux.setResponses([
    assign("Publish"),
    assign("Edit"),
    async (): Promise<AssistantMessage> => {
      await release.promise;
      return fauxAssistantMessage("Edited");
    },
    fauxAssistantMessage("Published"),
    fauxAssistantMessage("Review"),
  ]);
  turns.send({ kind: "message", text: "Try it" });
  const frame = (): string => {
    tui.renderNow();
    return tui.getScreenLines().map(stripTerminalSequences).join("\n");
  };
  await t.waitFor((): void => assert.match(frame(), /1 sub 2 live/));
  const [parent, child] = screen.todos.tasks;
  assert.ok(parent && child);
  assert.equal(child.owner, parent.agents[0]?.name);
  assert.equal(child.parent, parent.key);
  assert.notEqual(child.key, parent.key);
  release.resolve();
  await t.waitFor((): void => assert.equal(screen.turn, undefined));
  await t.waitFor((): void => assert.match(frame(), /1 sub 0 live/));
  turns.reset();
  await t.waitFor((): void => assert.deepEqual(screen.todos.tasks, []));
});
