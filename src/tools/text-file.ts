import { lstat, readFile, writeFile } from "node:fs/promises";

async function read(path: string, signal?: AbortSignal): Promise<string> {
  signal?.throwIfAborted();
  if (!(await lstat(path)).isFile()) throw new Error("Expected a regular file.");
  const bytes = await readFile(path, { signal });
  if (bytes.includes(0)) throw new Error("Expected a UTF-8 text file.");
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
}

async function write(path: string, content: string): Promise<void> {
  const existing = await lstat(path).catch((error: unknown): undefined => {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
    throw error;
  });
  if (existing && !existing.isFile()) throw new Error("Expected a regular file.");
  await writeFile(path, content, { flag: existing ? "w" : "wx" });
}

export const textFile = { read, write };
