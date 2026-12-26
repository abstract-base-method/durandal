import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Editor, TuiAltScreen } from "@earendil-works/pi-tui";

export async function editPrompt(tui: TuiAltScreen, editor: Editor): Promise<void> {
  const { EDITOR } = process.env;
  const command = EDITOR?.trim();
  if (!command) throw new Error("Set $EDITOR to edit the prompt with Ctrl+G.");
  const draft = editor.getExpandedText();
  // While the editor owns the terminal, Ctrl+C belongs to the child.
  const ignoreInterrupt = (): void => {};
  process.on("SIGINT", ignoreInterrupt);
  tui.stop({ preserveScreen: true });
  try {
    const edited = await editFile(command, draft);
    if (edited !== draft) editor.setText(edited.replace(/\r?\n$/, ""));
  } finally {
    process.off("SIGINT", ignoreInterrupt);
    tui.start();
    tui.requestRender(true);
  }
}

async function editFile(command: string, draft: string): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "durandal-"));
  try {
    const path = join(directory, "prompt.md");
    await writeFile(path, draft, { mode: 0o600 });
    // $EDITOR can include quoted arguments. Keep the path and prompt out of shell syntax.
    const child = spawn("/bin/sh", ["-c", `exec ${command} "$1"`, "editor", path], {
      stdio: "inherit",
    });
    await once(child, "close");
    if (child.exitCode !== 0)
      throw new Error(
        `$EDITOR exited with ${child.signalCode ?? child.exitCode}. Draft unchanged.`,
      );
    return await readFile(path, "utf8");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
