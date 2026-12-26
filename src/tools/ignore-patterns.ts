import { lstat, readFile } from "node:fs/promises";
import { basename, matchesGlob, relative, sep } from "node:path";

export async function rulesFile(path: string): Promise<string> {
  try {
    if (!(await lstat(path)).isFile()) return "";
    return await readFile(path, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return "";
    throw error;
  }
}

export type Rule = (path: string, directory: boolean) => boolean | undefined;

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
    const pattern = line.replace(/(?<!\\) +$/u, "");
    if (!pattern || pattern.startsWith("#")) continue;
    const negated = pattern.startsWith("!");
    const matches = glob(root, negated ? pattern.slice(1) : pattern);
    rules.push((path: string, directory: boolean): boolean | undefined =>
      matches(path, directory) ? !negated : undefined,
    );
  }
  return rules;
}
