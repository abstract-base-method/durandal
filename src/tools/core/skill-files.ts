import { lstat, open, readdir } from "node:fs/promises";
import { join } from "node:path";
import { Ignore } from "./ignore.ts";

interface SkillFile {
  directory: string;
  path: string;
  header: string;
}

// Bound startup work even for a missing closing delimiter or a very large body.
async function header(path: string): Promise<string | undefined> {
  if (!(await lstat(path)).isFile()) return;
  await using file = await open(path, "r");
  const buffer = Buffer.alloc(64 * 1024);
  const { bytesRead } = await file.read(buffer);
  const prefix = new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, bytesRead), {
    stream: bytesRead === buffer.length,
  });
  return /^---[ \t]*\r?\n[\s\S]*?\n---[ \t]*(?=\r?\n|$)/.exec(prefix)?.[0];
}

export async function* skillFiles(base: string, signal?: AbortSignal): AsyncGenerator<SkillFile> {
  signal?.throwIfAborted();
  const agents = join(base, ".agents");
  const root = join(agents, "skills");
  try {
    // Unlike an explicit read, startup discovery must not follow links out of the tree.
    if (!(await lstat(agents)).isDirectory() || !(await lstat(root)).isDirectory()) return;
    const scope = await Ignore.check(root, true, signal);
    const entries = await readdir(root, { withFileTypes: true });
    const ignored = await scope.enter(root, entries, signal);
    for (const entry of entries) {
      signal?.throwIfAborted();
      if (!entry.isDirectory() || ignored.has(entry.name)) continue;
      const directory = join(root, entry.name);
      const path = join(directory, "SKILL.md");
      try {
        const excluded = await scope
          .child()
          .enter(directory, [{ name: "SKILL.md", isDirectory: (): boolean => false }], signal);
        if (excluded.has("SKILL.md")) continue;
        const text = await header(path);
        if (text) yield { directory, path, header: text };
      } catch {
        // A missing or unreadable skill does not hide its siblings.
        signal?.throwIfAborted();
      }
    }
  } catch {
    // Both project and user skill directories are optional.
    signal?.throwIfAborted();
  }
}
