import { chmod, cp, lstat, mkdir, mkdtemp, readdir, realpath, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, sep } from "node:path";
import { regularFile } from "../file-identity.ts";
import { Ignore } from "../ignore.ts";

type Direction = "upload" | "download";

async function directory(path: string): Promise<boolean> {
  const stat = await lstat(path);
  if (stat.isDirectory()) return true;
  if (!regularFile(stat)) throw new Error("Expected a regular file or directory without links.");
  return false;
}

async function checkDestination(
  path: string,
  signal?: AbortSignal,
  tree: boolean = false,
): Promise<void> {
  await Ignore.check(path, false, signal);
  try {
    if ((await directory(path)) || tree)
      throw new Error("Use a new path for directory extraction.");
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
  }
}

// Validate every entry against its host location, including descendants of
// a directory that does not yet exist on the host.
async function stage(
  host: string,
  snapshot: string,
  direction: Direction,
  signal: AbortSignal | undefined,
  parent?: Ignore,
): Promise<void> {
  signal?.throwIfAborted();
  const upload = direction === "upload";
  const source = upload ? host : snapshot;
  const tree = await directory(source);
  if (!upload && !parent && tree) await checkDestination(host, signal, true);
  if (upload && (await realpath(host)) !== host) throw new Error("Host path changed.");
  const scope = parent ?? (await Ignore.check(host, tree, signal));
  if (!tree) {
    if (upload) {
      await cp(host, snapshot, { dereference: false });
      if ((await directory(snapshot)) || (await directory(host)) || (await realpath(host)) !== host)
        throw new Error("Host path changed.");
    } else await chmod(snapshot, 0o600);
    return;
  }
  if (upload) await mkdir(snapshot, { mode: 0o700 });
  else await chmod(snapshot, 0o700);
  const entries = await readdir(source, { withFileTypes: true });
  const ignored = await scope.enter(host, entries, signal);
  for (const { name } of entries) {
    if (ignored.has(name) || name.toLowerCase() === ".git")
      throw new Error("Path excluded by Git ignore rules.");
    await stage(join(host, name), join(snapshot, name), direction, signal, scope.child());
  }
  if (upload && (await realpath(host)) !== host) throw new Error("Host path changed.");
}

export async function transferPath(
  path: string,
  direction: Direction,
  signal: AbortSignal | undefined,
  copy: (file: string) => Promise<string>,
): Promise<string> {
  const parent = dirname(path);
  if ((await realpath(parent)) !== parent) throw new Error("Host path changed.");
  if (direction === "download") await checkDestination(path, signal);
  else {
    await Ignore.check(path, false, signal);
    const temp = await realpath(tmpdir());
    if (path === parent || temp === path || temp.startsWith(path + sep))
      throw new Error("Cannot stage a directory inside itself.");
  }
  const staging = await mkdtemp(
    join(direction === "upload" ? tmpdir() : parent, ".durandal-copy-"),
  );
  try {
    const snapshot = join(staging, basename(path));
    if (direction === "upload") {
      await stage(path, snapshot, direction, signal);
      await Ignore.check(path, await directory(path), signal);
      if ((await realpath(path)) !== path) throw new Error("Host path changed.");
      return await copy(snapshot);
    }
    const result = await copy(snapshot);
    await stage(path, snapshot, direction, signal);
    await checkDestination(path, signal);
    if ((await realpath(parent)) !== parent) throw new Error("Host path changed.");
    signal?.throwIfAborted();
    await rename(snapshot, path);
    return result;
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}
