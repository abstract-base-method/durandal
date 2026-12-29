import { constants } from "node:fs";
import { lstat, open } from "node:fs/promises";
import { basename, matchesGlob, relative, sep } from "node:path";

export async function rulesFile(path: string): Promise<string> {
  try {
    const stat = await lstat(path);
    if (!stat.isFile()) return "";
    if (stat.nlink !== 1) throw new Error("Ignore file must not have hard links.");
    if (stat.size > 256 * 1024) throw new Error("Ignore file exceeds the 262144 byte limit.");
    const handle = await open(
      path,
      constants.O_RDONLY | constants.O_NONBLOCK | (constants.O_NOFOLLOW ?? 0),
    );
    let source: string;
    try {
      const opened = await handle.stat();
      if (
        !opened.isFile() ||
        opened.nlink !== 1 ||
        opened.dev !== stat.dev ||
        opened.ino !== stat.ino
      )
        throw new Error("Ignore file changed while opening.");
      const bytes = Buffer.allocUnsafe(256 * 1024 + 1);
      let offset = 0;
      while (offset < bytes.length) {
        const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, null);
        if (bytesRead === 0) break;
        offset += bytesRead;
      }
      if (offset > 256 * 1024) throw new Error("Ignore file exceeds the 262144 byte limit.");
      source = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
        bytes.subarray(0, offset),
      );
    } finally {
      await handle.close();
    }
    if (source.split(/\r?\n/).length > 4096)
      throw new Error("Ignore file exceeds the 4096 rule limit.");
    return source;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return "";
    throw error;
  }
}

export type Rule = (path: string, directory: boolean) => boolean | undefined;
const MAX_PATTERN_CHARACTERS = 4096;

function trimTrailingSpaces(line: string): string {
  let end = line.length;
  while (end > 0 && line[end - 1] === " " && line[end - 2] !== "\\") end--;
  return line.slice(0, end);
}

// Ignore patterns match dotfiles. matchesGlob normally skips them, so use
// a character that cannot occur in a path for literal dots on both sides.
function glob(root: string, source: string): Rule {
  const directoryOnly = source.endsWith("/");
  const pattern = source
    .replace(/\/$/, "")
    .replace(/^\//, "")
    .replace(/^\\([#!])/, "$1")
    .replaceAll("\\ ", " ")
    .replaceAll(".", "\0");
  const full = source.startsWith("/") || pattern.includes("/");
  return (path: string, directory: boolean): boolean => {
    if (directoryOnly && !directory) return false;
    const name = full ? relative(root, path).split(sep).join("/") : basename(path);
    return matchesGlob(name.replaceAll(".", "\0"), pattern);
  };
}

// Also handles standalone .gitignore files and worktrees without Git on PATH.
export function gitPatterns(root: string, source: string): Rule[] {
  const rules: Rule[] = [];
  for (const line of source.split(/\r?\n/)) {
    const pattern = trimTrailingSpaces(line);
    if (!pattern || pattern.startsWith("#")) continue;
    if (pattern.length > MAX_PATTERN_CHARACTERS)
      throw new Error(`Ignore pattern exceeds ${MAX_PATTERN_CHARACTERS} characters.`);
    const negated = pattern.startsWith("!");
    const matches = glob(root, negated ? pattern.slice(1) : pattern);
    rules.push((path: string, directory: boolean): boolean | undefined =>
      matches(path, directory) ? !negated : undefined,
    );
  }
  return rules;
}
