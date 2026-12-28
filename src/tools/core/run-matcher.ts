import { type ExecFileException, execFile } from "node:child_process";

type MatchResult =
  { ok: true; stdout: string } | { ok: false; error: ExecFileException; stderr: string };

// Git check-ignore and ripgrep both exit with status 1 for no matches.
export function runMatcher(
  command: string,
  args: string[],
  cwd: string,
  signal?: AbortSignal,
  input?: string,
): Promise<MatchResult> {
  return new Promise<MatchResult>(
    (resolve: (result: MatchResult) => void, reject: (error: unknown) => void): void => {
      const child = execFile(
        command,
        args,
        { cwd, signal, maxBuffer: 8 * 1024 * 1024, timeout: 30_000 },
        (error: ExecFileException | null, stdout: string, stderr: string): void => {
          if (!error || error.code === 1) resolve({ ok: true, stdout });
          else resolve({ ok: false, error, stderr });
        },
      );
      child.stdin?.on("error", (error: NodeJS.ErrnoException): void => {
        if (error.code !== "EPIPE") reject(error);
      });
      child.stdin?.end(input);
    },
  );
}
