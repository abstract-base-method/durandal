import { chmod, cp, lstat, mkdir, mkdtemp, readdir, realpath, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, sep } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { regularFile } from "../file-identity.ts";
import { Ignore } from "../ignore.ts";
import { protectedWrite, sensitivePath } from "../protected-path.ts";

type Direction = "upload" | "download";
type AuthorizeTree = (paths: string[]) => Promise<void>;

interface TransferWalk {
  direction: Direction;
  signal: AbortSignal | undefined;
  preparing: boolean;
  protectedPaths: string[];
}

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
  walk: TransferWalk,
  parent?: Ignore,
): Promise<void> {
  const { direction, signal, preparing, protectedPaths } = walk;
  signal?.throwIfAborted();
  const upload = direction === "upload";
  const source = upload && preparing ? host : snapshot;
  const tree = await directory(source);
  if (!upload && !parent && tree) await checkDestination(host, signal, true);
  if ((await realpath(source)) !== source) throw new Error("Transfer path changed.");
  if (upload && !preparing && ((await realpath(host)) !== host || (await directory(host)) !== tree))
    throw new Error("Host path changed.");
  const scope = parent ?? (await Ignore.check(host, tree, signal));
  if (parent && (sensitivePath(host) || (!upload && protectedWrite(host))))
    protectedPaths.push(host);
  if (!tree) {
    if (preparing) {
      if (upload) {
        await cp(host, snapshot, { dereference: false });
        if (
          (await directory(snapshot)) ||
          (await directory(host)) ||
          (await realpath(host)) !== host
        )
          throw new Error("Host path changed.");
      } else await chmod(snapshot, 0o600);
    }
    return;
  }
  if (preparing) {
    if (upload) await mkdir(snapshot, { mode: 0o700 });
    else await chmod(snapshot, 0o700);
  }
  const entries = await readdir(source, { withFileTypes: true });
  const ignored = await scope.enter(host, entries, signal);
  for (const { name } of entries) {
    if (ignored.has(name) || name.toLowerCase() === ".git")
      throw new Error("Path excluded by Git ignore rules.");
    await stage(join(host, name), join(snapshot, name), walk, scope.child());
  }
  if (upload && (await realpath(host)) !== host) throw new Error("Host path changed.");
}

async function prepare(
  host: string,
  snapshot: string,
  direction: Direction,
  signal: AbortSignal | undefined,
  authorizeTree: AuthorizeTree | undefined,
): Promise<void> {
  const protectedPaths: string[] = [];
  await stage(host, snapshot, { direction, signal, preparing: true, protectedPaths });
  if (!protectedPaths.length) return;
  if (!authorizeTree) throw new Error("Permission denied for protected transfer paths.");
  protectedPaths.sort();
  signal?.throwIfAborted();
  await authorizeTree([...protectedPaths]);
  signal?.throwIfAborted();
  // Recheck the staged entries against current host ignore rules and links.
  const checked: string[] = [];
  await stage(host, snapshot, { direction, signal, preparing: false, protectedPaths: checked });
  if (!isDeepStrictEqual(protectedPaths, checked.sort()))
    throw new Error("Protected transfer paths changed during approval.");
}

export async function transferPath(
  path: string,
  direction: Direction,
  signal: AbortSignal | undefined,
  copy: (file: string) => Promise<string>,
  authorizeTree?: AuthorizeTree,
): Promise<string> {
  const parent = dirname(path);
  if ((await realpath(parent)) !== parent) throw new Error("Host path changed.");
  let stagingParent = parent;
  if (direction === "download") await checkDestination(path, signal);
  else {
    await Ignore.check(path, false, signal);
    const temp = await realpath(tmpdir());
    if (path === parent || temp === path || temp.startsWith(path + sep))
      throw new Error("Cannot stage a directory inside itself.");
    stagingParent = temp;
  }
  const staging = await mkdtemp(join(stagingParent, ".durandal-copy-"));
  try {
    const snapshot = join(staging, basename(path));
    if (direction === "upload") {
      await prepare(path, snapshot, direction, signal, authorizeTree);
      await Ignore.check(path, await directory(path), signal);
      if ((await realpath(path)) !== path) throw new Error("Host path changed.");
      signal?.throwIfAborted();
      return await copy(snapshot);
    }
    const result = await copy(snapshot);
    await prepare(path, snapshot, direction, signal, authorizeTree);
    await checkDestination(path, signal);
    if ((await realpath(parent)) !== parent) throw new Error("Host path changed.");
    signal?.throwIfAborted();
    await rename(snapshot, path);
    return result;
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}
