import { constants, type Dirent } from "node:fs";
import { lstat, open, opendir, realpath } from "node:fs/promises";
import { join } from "node:path";
import {
  fileIdentity,
  fileTarget,
  parentIdentity,
  regularFile,
  sameIdentity,
  sameInode,
  sameParent,
} from "./file-identity.ts";
import { Ignore } from "./ignore.ts";

interface SkillFile {
  directory: string;
  path: string;
  header: string;
}

const MAX_HEADER_BYTES = 64 * 1024;
const MAX_ENTRIES = 4096;
const MAX_SKILLS = 256;

// Bound startup work even for a missing closing delimiter or a very large body.
async function header(path: string, signal: AbortSignal): Promise<string | undefined> {
  const target = fileTarget(path);
  const parent = await parentIdentity(target);
  const before = await lstat(path);
  if (!regularFile(before)) return;
  await using file = await open(
    path,
    constants.O_RDONLY | constants.O_NONBLOCK | (constants.O_NOFOLLOW ?? 0),
  );
  const opened = await file.stat();
  if (!regularFile(opened) || !sameIdentity(fileIdentity(before), fileIdentity(opened))) return;
  if (!(await sameParent(target, parent))) return;
  const buffer = Buffer.alloc(MAX_HEADER_BYTES);
  let offset = 0;
  while (offset < buffer.length) {
    signal.throwIfAborted();
    const { bytesRead } = await file.read(buffer, offset, buffer.length - offset, null);
    if (!bytesRead) break;
    offset += bytesRead;
  }
  const named = await lstat(path);
  const after = await file.stat();
  if (
    !regularFile(named) ||
    !regularFile(after) ||
    !sameIdentity(fileIdentity(opened), fileIdentity(named)) ||
    !sameIdentity(fileIdentity(opened), fileIdentity(after)) ||
    !(await sameParent(target, parent))
  )
    return;
  const prefix = new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, offset), {
    stream: offset === buffer.length,
  });
  return /^---[ \t]*\r?\n[\s\S]*?\n---[ \t]*(?=\r?\n|$)/.exec(prefix)?.[0];
}

export async function* skillFiles(base: string, signal?: AbortSignal): AsyncGenerator<SkillFile> {
  signal?.throwIfAborted();
  const timeout = AbortSignal.timeout(30_000);
  const discovery = signal ? AbortSignal.any([signal, timeout]) : timeout;
  try {
    const canonical = await realpath(base);
    const agents = join(canonical, ".agents");
    const root = join(agents, "skills");
    // Unlike an explicit read, startup discovery must not follow links out of the tree.
    const before = await lstat(root);
    if (
      !(await lstat(agents)).isDirectory() ||
      !before.isDirectory() ||
      (await realpath(root)) !== root
    )
      return;
    const scope = await Ignore.check(root, true, discovery);
    const entries: Dirent[] = [];
    const handle = await opendir(root);
    for await (const entry of handle) {
      discovery.throwIfAborted();
      if (entries.length === MAX_ENTRIES) return;
      entries.push(entry);
    }
    if (!sameInode(before, await lstat(root)) || (await realpath(root)) !== root) return;
    const ignored = await scope.enter(root, entries, discovery);
    entries.sort((first: Dirent, second: Dirent): number => first.name.localeCompare(second.name));
    let count = 0;
    for (const entry of entries) {
      discovery.throwIfAborted();
      if (!entry.isDirectory() || ignored.has(entry.name)) continue;
      if (++count > MAX_SKILLS) return;
      const directory = join(root, entry.name);
      const path = join(directory, "SKILL.md");
      try {
        if ((await realpath(directory)) !== directory || !(await lstat(directory)).isDirectory())
          continue;
        const excluded = await scope
          .child()
          .enter(directory, [{ name: "SKILL.md", isDirectory: (): boolean => false }], discovery);
        if (excluded.has("SKILL.md")) continue;
        const text = await header(path, discovery);
        if (text) yield { directory, path, header: text };
      } catch {
        // A missing or unreadable skill does not hide its siblings.
        discovery.throwIfAborted();
      }
    }
  } catch {
    // Both project and user skill directories are optional.
    signal?.throwIfAborted();
  }
}
