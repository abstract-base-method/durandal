import { runMatcher } from "./run-matcher.ts";

// Check siblings together. NUL delimiters preserve names containing spaces or newlines.
export async function gitIgnored(
  cwd: string,
  names: string[],
  signal?: AbortSignal,
): Promise<Set<string> | undefined> {
  const result = await runMatcher(
    "git",
    ["-c", "core.fsmonitor=false", "check-ignore", "--no-index", "--stdin", "-z"],
    cwd,
    signal,
    `${names.join("\0")}\0`,
  );
  if (result.ok)
    return new Set(
      result.stdout.split("\0").map((name: string): string => name.replace(/\/$/, "")),
    );
  if (result.error.code === "ENOENT" || result.error.code === 128) return undefined;
  throw result.error;
}
