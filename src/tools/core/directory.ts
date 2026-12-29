import type { Stats } from "node:fs";
import { lstat, mkdir, opendir, realpath } from "node:fs/promises";
import { dirname, join, parse, relative, resolve, sep } from "node:path";
import type { Static } from "@earendil-works/pi-schema";
import { Ignore } from "./ignore.ts";
import type { directorySchema } from "./parameters.ts";
import { checkRuntimePath } from "./runtime-path.ts";

const MAX_DEPTH = 32;
const MAX_ENTRIES = 20_000;
const MAX_CHILDREN = 4_096;
const MAX_TRAVERSAL_MS = 30_000;

export interface DirectoryEntry {
  path: string;
  type: "directory" | "symlink" | "file" | "other";
  permissions: string;
  sizeBytes: number;
}

type Traversal = Static<typeof directorySchema>;

export interface Directory {
  readonly root: string;
  entries(signal?: AbortSignal, kind?: "all" | "files"): AsyncIterable<string>;
  describe(path: string): Promise<DirectoryEntry>;
}

export interface DirectoryReader {
  open(options: Traversal): Directory;
}

export interface DirectoryWriter {
  create(path: string, recursive: boolean): Promise<void>;
}

function entryType(stat: Stats): DirectoryEntry["type"] {
  if (stat.isDirectory()) return "directory";
  if (stat.isSymbolicLink()) return "symlink";
  if (stat.isFile()) return "file";
  return "other";
}

export function traversalDepth(
  recursive: boolean | undefined,
  maxDepth: number | undefined,
): number {
  if (maxDepth !== undefined && maxDepth > MAX_DEPTH)
    throw new Error(`Directory depth cannot exceed ${MAX_DEPTH}.`);
  return (recursive ?? maxDepth !== undefined) ? (maxDepth ?? MAX_DEPTH) : 1;
}
class LocalDirectory implements Directory {
  readonly root: string;
  readonly depth: number;

  constructor({ path, maxDepth, recursive = maxDepth !== undefined }: Traversal) {
    this.root = path;
    this.depth = traversalDepth(recursive, maxDepth);
  }

  async *entries(signal?: AbortSignal, kind: "all" | "files" = "all"): AsyncGenerator<string> {
    this.visited = 0;
    this.deadline = Date.now() + MAX_TRAVERSAL_MS;
    const root = lstat(this.root);
    const rootStat = await root;
    if (
      !rootStat.isDirectory() ||
      rootStat.isSymbolicLink() ||
      (await realpath(this.root)) !== resolve(this.root)
    )
      throw new Error("Expected a real directory path without symbolic links.");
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
    if (this.visited >= MAX_ENTRIES)
      throw new Error(`Directory traversal exceeds ${MAX_ENTRIES} entries.`);
    if (levels > MAX_DEPTH) throw new Error(`Directory traversal exceeds depth ${MAX_DEPTH}.`);
    if (Date.now() > this.deadline)
      throw new Error(`Directory traversal exceeds ${MAX_TRAVERSAL_MS} ms.`);
    const before = await lstat(full);
    if (
      !before.isDirectory() ||
      before.isSymbolicLink() ||
      (await realpath(full)) !== resolve(full)
    )
      throw new Error("Directory changed or contains a symbolic link.");
    const children: import("node:fs").Dirent[] = [];
    const handle = await opendir(full);
    for await (const child of handle) {
      signal?.throwIfAborted();
      if (Date.now() > this.deadline)
        throw new Error(`Directory traversal exceeds ${MAX_TRAVERSAL_MS} ms.`);
      children.push(child);
      if (children.length > MAX_CHILDREN)
        throw new Error(`Directory contains more than ${MAX_CHILDREN} entries.`);
    }
    if (this.visited + children.length > MAX_ENTRIES)
      throw new Error(`Directory traversal exceeds ${MAX_ENTRIES} entries.`);
    const after = await lstat(full);
    if (
      before.dev !== after.dev ||
      before.ino !== after.ino ||
      !after.isDirectory() ||
      after.isSymbolicLink()
    )
      throw new Error("Directory changed during traversal.");
    this.visited += children.length;
    const ignored = await scope.enter(full, children, signal);
    for (const entry of children) {
      signal?.throwIfAborted();
      if (Date.now() > this.deadline)
        throw new Error(`Directory traversal exceeds ${MAX_TRAVERSAL_MS} ms.`);
      if (ignored.has(entry.name)) continue;
      const path = join(dir, entry.name);
      if (!filesOnly || entry.isFile()) yield path;
      if (entry.isDirectory() && levels > 1)
        yield* this.walk(scope.child(), path, levels - 1, filesOnly, signal);
    }
  }

  private visited = 0;
  private deadline = Date.now() + MAX_TRAVERSAL_MS;

  async describe(path: string): Promise<DirectoryEntry> {
    const full = join(this.root, path);
    if ((await realpath(dirname(full))) !== resolve(dirname(full)))
      throw new Error("Entry path contains a symbolic link.");
    const stat = await lstat(full);
    return {
      path,
      type: entryType(stat),
      permissions: (stat.mode & 0o7777).toString(8).padStart(4, "0"),
      sizeBytes: stat.size,
    };
  }
}

export const localDirectories: DirectoryReader & DirectoryWriter = {
  open(options: Traversal): Directory {
    return new LocalDirectory(options);
  },
  async create(path: string, recursive: boolean): Promise<void> {
    const absolute = resolve(path);
    checkRuntimePath(absolute);
    if (!recursive) {
      await validateDirectory(dirname(absolute));
      await mkdir(absolute);
      return;
    }
    let current = parse(absolute).root;
    const parts = relative(current, absolute).split(sep).filter(Boolean);
    for (const part of parts) {
      current = join(current, part);
      try {
        const stat = await lstat(current);
        if (!stat.isDirectory() || stat.isSymbolicLink() || (await realpath(current)) !== current)
          throw new Error("Directory path contains a symbolic link or non-directory entry.");
      } catch (error) {
        if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
        await validateDirectory(dirname(current));
        await mkdir(current);
      }
    }
  },
};

async function validateDirectory(path: string): Promise<void> {
  const absolute = resolve(path);
  const stat = await lstat(absolute);
  if (!stat.isDirectory() || stat.isSymbolicLink() || (await realpath(absolute)) !== absolute)
    throw new Error("Expected a real directory path without symbolic links.");
}

export function filePaths(path: string, signal: AbortSignal): AsyncGenerator<string> {
  return new LocalDirectory({ path, recursive: true }).entries(signal, "files");
}
