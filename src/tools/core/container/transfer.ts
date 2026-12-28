import { chmod, cp, lstat, mkdtemp, realpath, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { Ignore } from "../ignore.ts";

type Direction = "upload" | "download";

async function checkRegularFile(path: string): Promise<void> {
  const stat = await lstat(path);
  if (!stat.isFile() || stat.nlink !== 1)
    throw new Error("Expected a single regular file, not a directory or link.");
}

async function checkHostFile(
  path: string,
  direction: Direction,
  signal: AbortSignal | undefined,
): Promise<void> {
  await Ignore.check(path, false, signal);
  if ((await realpath(dirname(path))) !== dirname(path)) throw new Error("Host path changed.");
  try {
    await checkRegularFile(path);
  } catch (error) {
    if (
      direction === "download" &&
      error instanceof Error &&
      "code" in error &&
      error.code === "ENOENT"
    )
      return;
    throw error;
  }
}

// The runtime's cp is recursive and interprets directory destinations specially.
// Give it only a private snapshot or an empty staging area, never the live host path.
export async function transferFile(
  path: string,
  direction: Direction,
  signal: AbortSignal | undefined,
  copy: (file: string) => Promise<string>,
): Promise<string> {
  await checkHostFile(path, direction, signal);
  const parent = direction === "upload" ? tmpdir() : dirname(path);
  const staging = await mkdtemp(join(parent, ".durandal-copy-"));
  try {
    if (direction === "upload") {
      const file = join(staging, basename(path));
      await cp(path, file, { recursive: false, dereference: false });
      await checkRegularFile(file);
      await checkHostFile(path, direction, signal);
      return await copy(file);
    }

    const file = join(staging, "file");
    const result = await copy(file);
    await checkRegularFile(file);
    await chmod(file, 0o600);
    await checkHostFile(path, direction, signal);
    signal?.throwIfAborted();
    await rename(file, path);
    return result;
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}
