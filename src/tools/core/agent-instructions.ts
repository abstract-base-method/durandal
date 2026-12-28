import { lstat, realpath } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { Ignore } from "./ignore.ts";
import { textFile } from "./text-file.ts";

export type InstructionFile = { path: string; text: string };

export async function agentInstructions(
  directory: string,
  signal?: AbortSignal,
): Promise<InstructionFile> {
  const path = resolve(directory, "AGENTS.md");
  const parent = dirname(path);
  signal?.throwIfAborted();
  try {
    // Instruction discovery must never follow a link to a different file.
    if ((await realpath(parent)) === parent && (await lstat(path)).isFile()) {
      await Ignore.check(path, false, signal);
      const text = await textFile.read(path, signal);
      if (text.trim()) return { path, text };
    }
  } catch {
    signal?.throwIfAborted();
    // Missing, ignored or unreadable guidance is optional.
  }
  return { path, text: "" };
}
