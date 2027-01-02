import type { Stats } from "node:fs";
import { lstat } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { gitIgnored } from "./git-ignored.ts";
import { gitPatterns, type Rule, rulesFile } from "./ignore-patterns.ts";
import { checkRuntimePath, runtimeDirectory } from "./runtime-path.ts";

interface Candidate {
  name: string;
  isDirectory(): boolean;
}

const MAX_RULES = 16_384;
const MAX_RULE_CHECKS = 1_000_000;
const MAX_IGNORE_MS = 30_000;

interface IgnoreBudget {
  rules: number;
  checks: number;
  deadline: number;
  timeout: AbortSignal;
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
  private readonly budget: IgnoreBudget;

  private constructor(
    budget: IgnoreBudget = {
      rules: 0,
      checks: 0,
      deadline: Date.now() + MAX_IGNORE_MS,
      timeout: AbortSignal.timeout(MAX_IGNORE_MS),
    },
  ) {
    this.budget = budget;
  }

  private checkTime(signal?: AbortSignal): void {
    signal?.throwIfAborted();
    if (Date.now() > this.budget.deadline)
      throw new Error(`Ignore processing exceeds ${MAX_IGNORE_MS} ms.`);
  }

  private async readRules(root: string, path: string, signal?: AbortSignal): Promise<Rule[]> {
    this.checkTime(signal);
    const rules = gitPatterns(root, await rulesFile(path));
    this.budget.rules += rules.length;
    if (this.budget.rules > MAX_RULES)
      throw new Error(`Ignore processing exceeds ${MAX_RULES} aggregate rules.`);
    return rules;
  }

  private excluded(path: string, directory: boolean, signal?: AbortSignal): boolean {
    for (let i = this.gitRules.length - 1; i >= 0; i--) {
      this.budget.checks++;
      if (this.budget.checks > MAX_RULE_CHECKS)
        throw new Error(`Ignore processing exceeds ${MAX_RULE_CHECKS} pattern checks.`);
      if (this.budget.checks % 64 === 0) this.checkTime(signal);
      const match = this.gitRules[i]?.(path, directory);
      if (match !== undefined) return match;
    }
    return false;
  }

  // Validate each ancestor before loading its rules so a nested invocation
  // cannot reopen a directory that a parent excluded.
  static async check(path: string, directory: boolean, signal?: AbortSignal): Promise<Ignore> {
    return Ignore.checkPath(path, directory, false, signal);
  }

  // Git metadata is hidden from discovery, but is not itself a Git ignore rule.
  static async checkWrite(path: string, directory: boolean, signal?: AbortSignal): Promise<void> {
    await Ignore.checkPath(path, directory, true, signal);
  }

  private static async checkPath(
    path: string,
    directory: boolean,
    includeGitMetadata: boolean,
    signal?: AbortSignal,
  ): Promise<Ignore> {
    checkRuntimePath(path);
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
        includeGitMetadata,
      );
      if (ignored.has(name)) throw new Error("Path excluded by Git ignore rules.");
    }
    return scope;
  }

  child(): Ignore {
    const scope = new Ignore(this.budget);
    scope.git = this.git;
    scope.gitRules = this.gitRules;
    return scope;
  }

  async enter(
    dir: string,
    entries: Candidate[],
    signal?: AbortSignal,
    includeGitMetadata: boolean = false,
  ): Promise<Set<string>> {
    this.checkTime(signal);
    const gitDir = await marker(join(dir, ".git"));
    if (gitDir) {
      this.git = true;
      this.gitRules = gitDir.isDirectory()
        ? await this.readRules(dir, join(dir, ".git", "info", "exclude"), signal)
        : [];
    }
    // A destination may not exist yet. Git needs the slash for directory-only rules.
    const names = entries.map((entry: Candidate): string =>
      entry.isDirectory() ? entry.name + "/" : entry.name,
    );
    this.gitRules = [
      ...this.gitRules,
      ...(await this.readRules(dir, join(dir, ".gitignore"), signal)),
    ];
    // Bound the parsed rules before invoking Git, which also reads project ignore files.
    const operationSignal = signal
      ? AbortSignal.any([signal, this.budget.timeout])
      : this.budget.timeout;
    const git =
      this.git && names.length ? await gitIgnored(dir, names, operationSignal) : undefined;
    this.checkTime(signal);
    const ignored = git ?? new Set<string>();
    for (const { name } of entries) {
      const lower = name.toLowerCase();
      if (lower === runtimeDirectory || (!includeGitMetadata && lower === ".git"))
        ignored.add(name);
    }
    if (!git) {
      for (const entry of entries) {
        this.checkTime(signal);
        if (this.excluded(join(dir, entry.name), entry.isDirectory(), signal))
          ignored.add(entry.name);
      }
    }
    return ignored;
  }
}
