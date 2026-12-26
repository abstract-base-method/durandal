import { lstat, realpath } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";

// Resolve symlinked parents even for a file or directory that has not been created yet.
export async function canonicalPath(path: string): Promise<string> {
  const absolute = resolve(path);
  try {
    await lstat(absolute);
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
    return join(await canonicalPath(dirname(absolute)), basename(absolute));
  }
  return realpath(absolute);
}
