import { lstat, realpath } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { compile, int, lit, obj, str } from "@earendil-works/pi-schema";
import { regularFile } from "../core/file-identity.ts";
import { runMatcher } from "../core/index.ts";
import { sensitivePath } from "../core/protected-path.ts";
import type { Hit, SearchEngine } from "./engine.ts";

async function run(
  root: string,
  args: string[],
  signal?: AbortSignal,
  input?: string,
): Promise<string> {
  const result = await runMatcher(
    "rg",
    ["--no-config", "--color=never", ...args],
    root,
    signal,
    input,
  );
  if (result.ok) return result.stdout;
  if (result.stderr) throw new Error(result.stderr.trim());
  throw result.error;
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

const MAX_FILES = 20_000;
const MAX_SCAN_BYTES = 16 * 1024 * 1024;
const MAX_RESULTS = 1_000;
const MAX_RESULT_BYTES = 4 * 1024 * 1024;

export const ripgrep: SearchEngine = async (directory, { target, pattern }, signal) => {
  const timeout = AbortSignal.timeout(30_000);
  const searchSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const { root: path } = directory;
  if (target === "name") {
    // rg's file walker omits directories. Match NUL-separated basenames instead.
    const paths: string[] = [];
    let bytes = 0;
    for await (const name of directory.entries(searchSignal)) {
      paths.push(name);
      bytes += Buffer.byteLength(name);
      if (paths.length > MAX_FILES || bytes > MAX_SCAN_BYTES)
        throw new Error("Name search exceeds the traversal input limit.");
    }
    const input = paths.map((p: string): string => basename(p)).join("\0");
    const output = await run(path, ["--null-data", "-e", pattern, "-"], searchSignal, input);
    const names = new Set(output.split("\0"));
    const hits: Hit[] = [];
    let resultBytes = 0;
    for (const path of paths) {
      if (!names.has(basename(path))) continue;
      resultBytes += Buffer.byteLength(path);
      if (hits.length === MAX_RESULTS || resultBytes > MAX_RESULT_BYTES)
        throw new Error("Search results exceed the configured limit.");
      hits.push({ path });
    }
    return hits;
  }
  // Pass only approved regular files. Keep each argument list well under OS limits.
  const hits: Hit[] = [];
  let batch: string[] = [];
  let bytes = 0;
  let inputBytes = 0;
  let scannedBytes = 0;
  let resultBytes = 0;
  async function searchBatch(): Promise<void> {
    for (const file of batch) {
      const full = join(path, file.replace(/^\.\//, ""));
      const stat = await lstat(full);
      if (!regularFile(stat))
        throw new Error(`Search target is not a singly linked regular file: ${file}`);
      if (stat.size > 1024 * 1024) throw new Error(`Search file exceeds 1048576 bytes: ${file}`);
      if ((await realpath(full)) !== resolve(full)) throw new Error(`Search path changed: ${file}`);
      scannedBytes += stat.size;
      if (scannedBytes > MAX_SCAN_BYTES) throw new Error("Search scan exceeds 16777216 bytes.");
    }
    const output = await run(path, ["--json", "-e", pattern, "--", ...batch], searchSignal);
    if (Buffer.byteLength(output) > MAX_RESULT_BYTES)
      throw new Error("Search output exceeds 4194304 bytes.");
    for (const line of output.split("\n")) {
      if (!line) continue;
      const record: unknown = JSON.parse(line);
      if (!matchRecord.check(record)) continue;
      const data = record.data;
      if (hits.length === MAX_RESULTS) throw new Error("Search results exceed 1000 matches.");
      resultBytes += Buffer.byteLength(data.path.text) + Buffer.byteLength(data.lines.text);
      if (resultBytes > MAX_RESULT_BYTES) throw new Error("Search results exceed 4194304 bytes.");
      hits.push({
        path: data.path.text.replace(/^\.\//, ""),
        line: data.line_number,
        text: data.lines.text.replace(/\r?\n$/, ""),
      });
    }
    batch = [];
    bytes = 0;
  }
  for await (const file of directory.entries(searchSignal, "files")) {
    if (sensitivePath(join(path, file))) continue;
    batch.push(`./${file}`);
    const fileBytes = Buffer.byteLength(file) + 3;
    bytes += fileBytes;
    inputBytes += fileBytes;
    if (inputBytes > MAX_SCAN_BYTES) throw new Error("Search input exceeds 16777216 bytes.");
    if (bytes >= 64000 || batch.length >= 512) await searchBatch();
  }
  if (batch.length) await searchBatch();
  return hits;
};
