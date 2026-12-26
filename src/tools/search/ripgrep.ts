import { type ExecFileException, execFile } from "node:child_process";
import { basename } from "node:path";
import { compile, int, lit, obj, str } from "@earendil-works/pi-schema";
import type { Hit, SearchEngine } from "./engine.ts";

function run(root: string, args: string[], signal?: AbortSignal, input?: string): Promise<string> {
  return new Promise<string>(
    (resolve: (value: string) => void, reject: (reason: unknown) => void): void => {
      const child = execFile(
        "rg",
        ["--no-config", "--color=never", ...args],
        { cwd: root, signal, maxBuffer: 16 * 1024 * 1024 },
        (error: ExecFileException | null, stdout: string, stderr: string): void => {
          if (!error || error.code === 1) resolve(stdout);
          else if (stderr) reject(new Error(stderr.trim()));
          else reject(error);
        },
      );
      child.stdin?.on("error", (error: NodeJS.ErrnoException): void => {
        if (error.code !== "EPIPE") reject(error);
      });
      child.stdin?.end(input);
    },
  );
}

const matchRecord = compile(
  obj(
    {
      type: lit("match"),
      data: obj(
        { path: obj({ text: str() }), line_number: int(), lines: obj({ text: str() }) },
        { open: true },
      ),
    },
    { open: true },
  ),
);

export const ripgrep: SearchEngine = async (directory, { target, pattern }, signal) => {
  const { root: path } = directory;
  if (target === "name") {
    // rg's file walker omits directories. Match NUL-separated basenames instead.
    const paths: string[] = [];
    for await (const name of directory.entries(signal)) paths.push(name);
    const input = paths.map((p: string): string => basename(p)).join("\0");
    const output = await run(path, ["--null-data", "-e", pattern, "-"], signal, input);
    const names = new Set(output.split("\0"));
    return paths
      .filter((p: string): boolean => names.has(basename(p)))
      .map((path: string): Hit => ({ path }));
  }
  // Pass only approved regular files. Keep each argument list well under OS limits.
  const hits: Hit[] = [];
  let batch: string[] = [];
  let bytes = 0;
  async function searchBatch(): Promise<void> {
    const output = await run(path, ["--json", "-e", pattern, "--", ...batch], signal);
    for (const line of output.split("\n")) {
      if (!line) continue;
      const record: unknown = JSON.parse(line);
      if (!matchRecord.check(record)) continue;
      const data = record.data;
      hits.push({
        path: data.path.text.replace(/^\.\//, ""),
        line: data.line_number,
        text: data.lines.text.replace(/\r?\n$/, ""),
      });
    }
    batch = [];
    bytes = 0;
  }
  for await (const file of directory.entries(signal, "files")) {
    batch.push(`./${file}`);
    bytes += Buffer.byteLength(file) + 3;
    if (bytes >= 64000 || batch.length >= 512) await searchBatch();
  }
  if (batch.length) await searchBatch();
  return hits;
};
