import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import {
  backgroundAnsi,
  foregroundAnsi,
  getTerminalColorMode,
  parseColor,
  stripTerminalSequences,
  visibleWidth,
} from "@earendil-works/pi-tui";
import type { ToolLine } from "../src/chat/line.ts";
import { launchFrame } from "../src/ui/launch/frame.ts";
import { playLaunch } from "../src/ui/launch/play.ts";
import { Screen } from "../src/ui/screen.ts";
import { ThemedTui } from "../src/ui/theme/themed-tui.ts";
import { themes } from "../src/ui/theme/themes.ts";
import { toolRows } from "../src/ui/tool-line.ts";
import { VirtualTerminal } from "./virtual-terminal.ts";

test("palette covers the viewport, restores foreground and leaves system colors alone", (t: TestContext): void => {
  const env = process.env;
  t.after((): void => {
    process.env = env;
  });
  process.env = { ...env, NO_COLOR: "" };
  for (const [name, palette] of themes) {
    const terminal = new VirtualTerminal();
    const tui = new ThemedTui(terminal, palette);
    tui.setLayoutRoot({
      render: (): string[] => ["\x1b[36mtest\x1b[39m tail"],
      invalidate(): void {},
    });
    tui.start();
    try {
      tui.renderNow();
      const lines = tui.getScreenLines();
      const first = lines[0] ?? "";
      assert.match(stripTerminalSequences(first), /test tail/);
      if (palette) {
        const mode = getTerminalColorMode();
        const bg = backgroundAnsi(parseColor(palette.background), mode);
        const fg = foregroundAnsi(parseColor(palette.foreground), mode);
        const cyan = foregroundAnsi(parseColor(palette.cyan), mode);
        assert.ok(first.includes(`${cyan}test${fg} tail`), name);
        assert.ok(
          lines.every(
            (line: string): boolean => line.includes(bg) && visibleWidth(line) === terminal.columns,
          ),
          name,
        );
      } else {
        assert.ok(first.includes("\x1b[36mtest"));
        assert.ok(!first.includes("\x1b[48;"));
      }
    } finally {
      tui.stop();
    }
  }
});

test("only intelligent approvals use theme green in collapsed and expanded tool headings", (t: TestContext): void => {
  const env = process.env;
  t.after((): void => {
    process.env = env;
  });
  process.env = { ...env, FORCE_COLOR: "1" };
  Reflect.deleteProperty(process.env, "NO_COLOR");
  const tool: ToolLine = {
    role: "tool",
    order: 1,
    agent: "root",
    name: "read",
    args: {},
    text: "ok",
    status: "done",
  };
  const approved: ToolLine = { ...tool, intelligentlyApproved: true };
  for (const [name, palette] of themes) {
    const terminal = new VirtualTerminal();
    const tui = new ThemedTui(terminal, palette);
    tui.setLayoutRoot({
      render: (width: number): string[] => [
        ...toolRows(tool, width, false),
        ...toolRows(approved, width, false),
        ...toolRows(approved, width, true),
      ],
      invalidate(): void {},
    });
    tui.start();
    try {
      tui.renderNow();
      const [manual = "", collapsed = "", expanded = ""] = tui.getScreenLines();
      const mode = getTerminalColorMode();
      const green = palette ? foregroundAnsi(parseColor(palette.green), mode) : "\x1b[32m";
      const muted = palette ? foregroundAnsi(parseColor(palette.muted), mode) : "\x1b[90m";
      assert.ok(!manual.includes(green), name);
      for (const row of [collapsed, expanded])
        assert.ok(row.includes(`${green}intelligently approved`), name);
      assert.ok(collapsed.includes(`${muted} {} → ok`), name);
    } finally {
      tui.stop();
    }
  }
});

test("launch art animates within the viewport from tiny to large terminals", (): void => {
  for (const [width, height] of [
    [6, 2],
    [25, 8],
    [52, 18],
    [80, 24],
    [150, 50],
  ] as const) {
    for (const progress of [0, 0.42, 1]) {
      const lines = launchFrame(width, height, progress);
      assert.equal(lines.length, height);
      assert.ok(lines.every((line: string): boolean => visibleWidth(line) <= width));
    }
  }
  const display = (p: number): string =>
    launchFrame(80, 24, p).map(stripTerminalSequences).join("\n");
  assert.match(display(0), /BOOT/);
  assert.match(display(0.55), /SYNC/);
  assert.match(display(1), /READY.*100%/);
  assert.notEqual(display(0.25), display(0.75));
});

test("launch hands control back to chat on skip and handles quitting", async (t: TestContext): Promise<void> => {
  const terminal = new VirtualTerminal();
  const tui = new ThemedTui(terminal, themes.get("eldritch"));
  tui.start();
  t.after((): void => tui.stop());
  const registration = Promise.withResolvers<void>();
  const splash = playLaunch(tui, (): Promise<void> => registration.promise);
  tui.renderNow();
  assert.match(tui.getScreenLines().map(stripTerminalSequences).join("\n"), /D U R A N D A L/);
  assert.match(tui.getScreenLines().map(stripTerminalSequences).join("\n"), /TOOLS/);
  terminal.input("\x1b");
  assert.equal(await Promise.race([splash, Promise.resolve("pending")]), "pending");
  registration.resolve();
  assert.equal(await splash, "continue");
  let aborted = false;
  const quit = playLaunch(tui, async (signal: AbortSignal): Promise<void> => {
    await Promise.resolve();
    aborted = signal.aborted;
    signal.throwIfAborted();
  });
  terminal.input("\x03");
  assert.equal(await quit, "quit");
  assert.equal(aborted, true);
  let checks = 0;
  assert.equal(
    await playLaunch(
      tui,
      async (): Promise<void> => {
        checks++;
      },
      false,
    ),
    "continue",
  );
  assert.equal(checks, 1);
  await assert.rejects(
    playLaunch(tui, async (): Promise<void> => {
      throw new Error("startup failed");
    }),
    /startup failed/,
  );
  const screen = new Screen(tui, "demo");
  tui.renderNow();
  terminal.input("a");
  assert.equal(screen.composer.editor.getText(), "a");
  assert.ok(!tui.getScreenLines().join("\n").includes("BOOT"));
});
