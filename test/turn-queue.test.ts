import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { MemoryStorage } from "@earendil-works/pi-durable";
import { stripTerminalSequences, TuiAltScreen } from "@earendil-works/pi-tui";
import type { Line } from "../src/chat/line.ts";
import { openChat } from "../src/chat.ts";
import { Screen } from "../src/ui/screen.ts";
import { TerminalStatus } from "../src/ui/terminal-status.ts";
import { createTurnQueue } from "../src/ui/turn-queue.ts";
import { fauxModels } from "./faux-models.ts";
import { VirtualTerminal } from "./virtual-terminal.ts";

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
