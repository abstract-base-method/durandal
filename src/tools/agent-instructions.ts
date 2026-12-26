import { lstat } from "node:fs/promises";
import { join } from "node:path";
import type { ConversationId } from "@earendil-works/pi-durable";
import { Ignore } from "./ignore.ts";
import { textFile } from "./text-file.ts";

export type OnRead = (path: string, id: ConversationId) => Promise<void>;
export type InstructionFile = { path: string; text: string };

export async function agentInstructions(directory: string): Promise<InstructionFile> {
  const path = join(directory, "AGENTS.md");
  try {
    // Instruction discovery must never follow a link to a different file.
    if ((await lstat(path)).isFile()) {
      await Ignore.check(path, false);
      const text = await textFile.read(path);
      if (text.trim()) return { path, text };
    }
  } catch {
    // Missing, ignored or unreadable guidance does not invalidate a successful read.
  }
  return { path, text: "" };
}
