import type { Stats } from "node:fs";
import { lstat } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { gitIgnored } from "./git-ignored.ts";
import { gitPatterns, type Rule, rulesFile } from "./ignore-patterns.ts";

interface Candidate {
  name: string;
  isDirectory(): boolean;
}

function excluded(rules: readonly Rule[], path: string, directory: boolean): boolean {
  for (let i = rules.length - 1; i >= 0; i--) {
    const match = rules[i]?.(path, directory);
    if (match !== undefined) return match;
  }
  return false;
}

async function marker(path: string): Promise<Stats | undefined> {
  try {
    return await lstat(path);
  } catch (error) {
    if (
      error instanceof Error &&
      "code" in error &&
      (error.code === "ENOENT" || error.code === "ENOTDIR")
    )
      return undefined;
    throw error;
  }
}

export class Ignore {
  private git = false;
  private gitRules: Rule[] = [];

  // Validate each ancestor before loading its rules so a nested invocation
  // cannot reopen a directory that a parent excluded.
  static async check(path: string, directory: boolean, signal?: AbortSignal): Promise<Ignore> {
    const scope = new Ignore();
    const parts: string[] = [];
    const target = resolve(path);
    let root = target;
    while (dirname(root) !== root) {
      parts.push(root);
      root = dirname(root);
    }
    for (const part of parts.reverse()) {
      const name = basename(part);
      const ignored = await scope.enter(
        dirname(part),
        [{ name, isDirectory: (): boolean => part !== target || directory }],
        signal,
      );
      if (ignored.has(name)) throw new Error("Path excluded by Git ignore rules.");
    }
    return scope;
  }

  child(): Ignore {
    const scope = new Ignore();
    scope.git = this.git;
    scope.gitRules = this.gitRules;
    return scope;
  }

  async enter(dir: string, entries: Candidate[], signal?: AbortSignal): Promise<Set<string>> {
    signal?.throwIfAborted();
    const gitDir = await marker(join(dir, ".git"));
    if (gitDir) {
      this.git = true;
      this.gitRules = gitDir.isDirectory()
        ? gitPatterns(dir, await rulesFile(join(dir, ".git", "info", "exclude")))
        : [];
    }
    const names = entries.map((entry: Candidate): string => entry.name);
    const git = this.git && names.length ? await gitIgnored(dir, names, signal) : undefined;
    this.gitRules = [
      ...this.gitRules,
      ...gitPatterns(dir, await rulesFile(join(dir, ".gitignore"))),
    ];
    const ignored = git ?? new Set<string>();
    ignored.add(".git");
    if (!git) {
      for (const entry of entries) {
        if (excluded(this.gitRules, join(dir, entry.name), entry.isDirectory()))
          ignored.add(entry.name);
      }
    }
    return ignored;
  }
}
