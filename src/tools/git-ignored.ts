import { type ExecFileException, execFile } from "node:child_process";

// Check siblings together. NUL delimiters preserve names containing spaces or newlines.
export function gitIgnored(
  cwd: string,
  names: string[],
  signal?: AbortSignal,
): Promise<Set<string> | undefined> {
  return new Promise<Set<string> | undefined>(
    (resolve: (names: Set<string> | undefined) => void, reject: (error: unknown) => void): void => {
      const child = execFile(
        "git",
        ["-c", "core.fsmonitor=false", "check-ignore", "--no-index", "--stdin", "-z"],
        { cwd, signal, maxBuffer: 16 * 1024 * 1024 },
        (error: ExecFileException | null, output: string): void => {
          if (!error || error.code === 1) resolve(new Set(output.split("\0")));
          else if (error.code === "ENOENT" || error.code === 128) resolve(undefined);
          else reject(error);
        },
      );
      child.stdin?.on("error", (error: NodeJS.ErrnoException): void => {
        if (error.code !== "EPIPE") reject(error);
      });
      child.stdin?.end(`${names.join("\0")}\0`);
    },
  );
}
