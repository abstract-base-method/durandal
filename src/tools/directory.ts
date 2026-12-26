import type { Stats } from "node:fs";
import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";
import type { Static } from "@earendil-works/pi-schema";
import { Ignore } from "./ignore.ts";
import type { directorySchema } from "./parameters.ts";

export interface DirectoryEntry {
  path: string;
  type: "directory" | "symlink" | "file" | "other";
  permissions: string;
  sizeBytes: number;
}

type Traversal = Static<typeof directorySchema>;

function entryType(stat: Stats): DirectoryEntry["type"] {
  if (stat.isDirectory()) return "directory";
  if (stat.isSymbolicLink()) return "symlink";
  if (stat.isFile()) return "file";
  return "other";
}

export class Directory {
  readonly root: string;
  readonly depth: number;

  constructor({ path, maxDepth, recursive = maxDepth !== undefined }: Traversal) {
    this.root = path;
    this.depth = recursive ? (maxDepth ?? Infinity) : 1;
  }

  async *entries(signal?: AbortSignal, kind: "all" | "files" = "all"): AsyncGenerator<string> {
    const scope = await Ignore.check(this.root, true, signal);
    yield* this.walk(scope, "", this.depth, kind === "files", signal);
  }

  private async *walk(
    scope: Ignore,
    dir: string,
    levels: number,
    filesOnly: boolean,
    signal?: AbortSignal,
  ): AsyncGenerator<string> {
    const full = join(this.root, dir);
    const children = await readdir(full, { withFileTypes: true });
    const ignored = await scope.enter(full, children, signal);
    for (const entry of children) {
      signal?.throwIfAborted();
      if (ignored.has(entry.name)) continue;
      const path = join(dir, entry.name);
      if (!filesOnly || entry.isFile()) yield path;
      if (entry.isDirectory() && levels > 1)
        yield* this.walk(scope.child(), path, levels - 1, filesOnly, signal);
    }
  }

  async describe(path: string): Promise<DirectoryEntry> {
    const stat = await lstat(join(this.root, path));
    return {
      path,
      type: entryType(stat),
      permissions: (stat.mode & 0o7777).toString(8).padStart(4, "0"),
      sizeBytes: stat.size,
    };
  }
}

export function filePaths(path: string, signal: AbortSignal): AsyncGenerator<string> {
  return new Directory({ path, recursive: true }).entries(signal, "files");
}
