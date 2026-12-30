import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { setTimeout } from "node:timers/promises";
import { stripTerminalSequences, TuiAltScreen } from "@earendil-works/pi-tui";
import type { Prompt } from "../src/chat/session.ts";
import { bindInput } from "../src/ui/bind-input.ts";
import { scanFiles } from "../src/ui/file-matches.ts";
import { Screen } from "../src/ui/screen.ts";
import { temporaryProject } from "./temporary-project.ts";
import { VirtualTerminal } from "./virtual-terminal.ts";

interface ChatWindow {
  terminal: VirtualTerminal;
  screen: Screen;
  sent: string[];
  render(): string;
}

function chatWindow(
  root: string,
  t: TestContext,
  terminal: VirtualTerminal = new VirtualTerminal(),
): ChatWindow {
  const tui = new TuiAltScreen(terminal);
  const screen = new Screen(tui, "file completion", "ask", root);
  const sent: string[] = [];
  const noop = (): void => {};
  bindInput(tui, screen, {
    catalog: [],
    skills: new Map(),
    efforts: [],
    themes: ["marathon", "system"],
    modes: [],
    previewTheme: noop,
    choose: noop,
    send({ text }: Prompt): void {
      sent.push(text);
    },
    login: noop,
    newSession: noop,
    reset: noop,
    async agents(): Promise<never> {
      throw new Error("Unexpected agent browser request");
    },
    abort: noop,
    quit: noop,
    warn(error: unknown): void {
      assert.fail(String(error));
    },
  });
  tui.start();
  t.after((): void => {
    screen.files.clear();
    tui.stop({ preserveScreen: true });
  });
  return {
    terminal,
    screen,
    sent,
    render(): string {
      tui.renderNow();
      return tui.getScreenLines().map(stripTerminalSequences).join("\n");
    },
  };
}

async function waitForRender(window: ChatWindow, expected: RegExp): Promise<void> {
  const deadline = Date.now() + 4000;
  let text = window.render();
  while (!expected.test(text) && Date.now() < deadline) {
    await setTimeout(10);
    text = window.render();
  }
  assert.match(text, expected);
}

test("$ fuzzily searches nested files and Tab completes a match beyond the visible list", async (t: TestContext): Promise<void> => {
  const root = await temporaryProject(t);
  const dir = join(root, "src", "deep");
  await mkdir(dir, { recursive: true });
  for (let i = 0; i < 10; i++) await writeFile(join(dir, `nested-file-${i}.ts`), "");
  await writeFile(join(root, ".gitignore"), "ignored-nested-file.ts\n");
  await writeFile(join(dir, "ignored-nested-file.ts"), "");
  await writeFile(join(root, "unrelated.txt"), "");
  const window = chatWindow(root, t);
  const { screen, sent, terminal } = window;

  terminal.input("$");
  assert.match(window.render(), /Searching files…/);
  for (const key of "NDFL") terminal.input(key);
  await waitForRender(window, /Files · 1\/10/);
  assert.match(window.render(), /› src\/deep\/nested-file-0\.ts/);
  assert.doesNotMatch(window.render(), /nested-file-9/);
  terminal.input("\x1b[B");
  assert.match(window.render(), /› src\/deep\/nested-file-1\.ts/);
  terminal.input("\x1b[A");
  terminal.input("\x1b[A");
  assert.match(window.render(), /› src\/deep\/nested-file-9\.ts/);
  terminal.input("\t");
  assert.equal(screen.composer.editor.getText(), "src/deep/nested-file-9.ts");
  assert.deepEqual(sent, []);
  assert.doesNotMatch(window.render(), /Files ·/);
});

test("Enter replaces the reference at the caret and preserves the rest of a multiline draft", async (t: TestContext): Promise<void> => {
  const root = await temporaryProject(t);
  await mkdir(join(root, "dir"));
  await writeFile(join(root, "dir", "new file.txt"), "");
  const window = chatWindow(root, t);
  const { screen, sent, terminal } = window;
  const { editor } = screen.composer;

  editor.setText("Keep this line\nReview $nwflzz please");
  for (let i = 0; i < "zz please".length; i++) terminal.input("\x1b[D");
  await waitForRender(window, /› dir\/new file\.txt/);
  terminal.input("\r");
  assert.equal(editor.getText(), "Keep this line\nReview dir/new file.txt please");
  assert.deepEqual(sent, []);
  terminal.input("!");
  terminal.input("\r");
  assert.deepEqual(sent, ["Keep this line\nReview dir/new file.txt! please"]);
});

test("Esc dismisses file suggestions without changing or submitting the draft", async (t: TestContext): Promise<void> => {
  const root = await temporaryProject(t);
  await writeFile(join(root, "price.txt"), "");
  const window = chatWindow(root, t);
  const { screen, sent, terminal } = window;
  screen.composer.editor.setText("Explain $price");
  await waitForRender(window, /› price\.txt/);
  terminal.input("\x1b");
  assert.equal(screen.composer.editor.getText(), "Explain $price");
  assert.doesNotMatch(window.render(), /Files ·/);
  terminal.input("\r");
  assert.deepEqual(sent, ["Explain $price"]);
});

test("an unavailable search root does not prevent sending a literal dollar sign", async (t: TestContext): Promise<void> => {
  const root = await temporaryProject(t);
  const window = chatWindow(join(root, "missing"), t);
  window.screen.composer.editor.setText("Costs $100");
  await waitForRender(window, /Could not search files/);
  window.terminal.input("\t");
  assert.equal(window.screen.composer.editor.getText(), "Costs $100");
  window.terminal.input("\r");
  assert.deepEqual(window.sent, ["Costs $100"]);
});

test("Enter does not accept a file match that is hidden by a short terminal", async (t: TestContext): Promise<void> => {
  class ResizableTerminal extends VirtualTerminal {
    height = 18;
    override get rows(): number {
      return this.height;
    }
  }
  const root = await temporaryProject(t);
  await writeFile(join(root, "price.txt"), "");
  const terminal = new ResizableTerminal();
  const window = chatWindow(root, t, terminal);
  window.screen.composer.editor.setText("Explain $price");
  await waitForRender(window, /› price\.txt/);
  terminal.height = 5;
  assert.doesNotMatch(window.render(), /› price\.txt/);
  terminal.input("\r");
  assert.deepEqual(window.sent, ["Explain $price"]);
});

test("file suggestions omit filenames with misleading invisible characters", async (t: TestContext): Promise<void> => {
  const root = await temporaryProject(t);
  await writeFile(join(root, "price.txt"), "");
  await writeFile(join(root, "cafe\u0301.txt"), "");
  await writeFile(join(root, "price\u200b.txt"), "");
  await writeFile(join(root, "price\u202e.txt"), "");
  await writeFile(join(root, "price\u001b.txt"), "");
  const paths = await scanFiles(root, new AbortController().signal);
  assert.deepEqual(paths, ["cafe\u0301.txt", "price.txt"]);
});
