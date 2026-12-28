import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { access, link, lstat, open, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import {
  existingFile,
  fileIdentity,
  fileTarget,
  parentIdentity,
  regularFile,
  sameIdentity,
  sameInode,
  sameParent,
  type TextIdentity,
} from "./file-identity.ts";
import { MAX_FILE_BYTES } from "./text-file-read.ts";

/** Replace a file through a private, exclusive stage in its verified parent. */
export async function writeText(
  path: string,
  content: string,
  expected?: TextIdentity,
  signal?: AbortSignal,
): Promise<void> {
  signal?.throwIfAborted();
  if (Buffer.byteLength(content, "utf8") > MAX_FILE_BYTES)
    throw new Error(`File exceeds the ${MAX_FILE_BYTES} byte write limit.`);
  const target = fileTarget(path);
  const parent = await parentIdentity(target);
  const previous = await existingFile(target.path);
  if (previous && !regularFile(previous)) throw new Error("Expected a singly linked regular file.");
  if (previous) await access(target.path, constants.W_OK);
  const prior = previous && fileIdentity(previous);
  if (expected && (!prior || !sameIdentity(expected, prior)))
    throw new Error("File changed while the write was queued.");
  const mode = previous ? previous.mode & 0o777 : 0o666 & ~process.umask();
  const stage = join(target.parent, `.durandal-${process.pid}-${randomUUID()}.tmp`);
  let staged: TextIdentity | undefined;

  async function checkStage(): Promise<void> {
    const named = await lstat(stage);
    if (!staged || !regularFile(named) || !sameIdentity(staged, fileIdentity(named)))
      throw new Error("Staged file changed before install.");
    if (!(await sameParent(target, parent))) throw new Error("File parent changed before install.");
    signal?.throwIfAborted();
  }

  try {
    const handle = await open(
      stage,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0),
      0o600,
    );
    try {
      staged = fileIdentity(await handle.stat());
      await checkStage();
      await handle.writeFile(content, { encoding: "utf8", signal });
      if (previous && (staged.uid !== previous.uid || staged.gid !== previous.gid))
        await handle.chown(previous.uid, previous.gid);
      await handle.chmod(mode);
      await handle.sync();
      staged = fileIdentity(await handle.stat());
    } finally {
      await handle.close();
    }
    const current = await existingFile(target.path);
    if (prior) {
      if (!current || !regularFile(current) || !sameIdentity(prior, fileIdentity(current)))
        throw new Error("File changed while the write was queued.");
      await access(target.path, constants.W_OK);
      await checkStage();
      // The last pathname check and rename cannot be made atomic with portable Node APIs.
      await rename(stage, target.path);
    } else {
      if (current) throw new Error("File appeared while the write was queued.");
      await checkStage();
      // link() installs the new name atomically and fails if that name now exists.
      await link(stage, target.path);
    }
  } finally {
    if (staged) {
      try {
        const named = await existingFile(stage);
        if (named && sameInode(staged, named)) await unlink(stage);
      } catch {
        // Cleanup must not report a committed write as a failure.
      }
    }
  }
}
