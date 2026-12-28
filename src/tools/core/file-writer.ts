import { lstat } from "node:fs/promises";
import { Ignore } from "./ignore.ts";
import { type TextIdentity, textFile } from "./text-file.ts";
import { MAX_FILE_BYTES } from "./text-file-read.ts";

type Content = string | ((current: string) => string);
export type FileDiff = (before: string, after: string) => string | undefined;

export interface FileWriter {
  write(path: string, content: Content, signal?: AbortSignal): Promise<string | undefined>;
}

// A write may be allowed even when the old contents cannot be read or displayed.
async function snapshot(
  path: string,
  current: string | undefined,
  signal?: AbortSignal,
): Promise<string | undefined> {
  try {
    await Ignore.check(path, false, signal);
    if (current !== undefined) return current;
    const existing = await lstat(path).catch((error: unknown): undefined => {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
      throw error;
    });
    if (!existing) return "";
    if (existing.size > MAX_FILE_BYTES) return undefined;
    return await textFile.read(path, signal);
  } catch {
    return undefined;
  }
}

// Different conversations can edit the same file. Keep each read, transformation,
// and write together, even when a sibling agent is waiting to make another edit.
export class SequentialFileWriter implements FileWriter {
  private tail = Promise.resolve();
  private readonly diff: FileDiff | undefined;

  constructor(diff?: FileDiff) {
    this.diff = diff;
  }

  write(path: string, content: Content, signal?: AbortSignal): Promise<string | undefined> {
    const result = this.tail.then(async (): Promise<string | undefined> => {
      signal?.throwIfAborted();
      let current: string | undefined;
      let expected: TextIdentity | undefined;
      let next: string;
      if (typeof content === "string") next = content;
      else {
        const snapshot = await textFile.snapshot(path, signal);
        current = snapshot.text;
        expected = snapshot.identity;
        next = content(current);
      }
      const before = this.diff ? await snapshot(path, current, signal) : undefined;
      signal?.throwIfAborted();
      await textFile.write(path, next, expected, signal);
      try {
        return before === undefined ? undefined : this.diff?.(before, next);
      } catch {
        // A preview failure must not turn a completed write into a retry.
        return undefined;
      }
    });
    // The caller sees the error. A failed edit must not poison subsequent edits.
    this.tail = result.then(
      (): void => {},
      (): void => {},
    );
    return result;
  }
}
