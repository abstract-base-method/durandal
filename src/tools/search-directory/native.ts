import { lstat } from "node:fs/promises";
import { basename, join } from "node:path";
import { TextFileFormatError, textFile } from "../core/text-file.ts";
import type { Hit, SearchEngine } from "./engine.ts";
import { createRegexMatcher } from "./safe-regex.ts";

const MAX_FILE_BYTES = 1024 * 1024;
const MAX_SEARCH_BYTES = 16 * 1024 * 1024;
const MAX_RESULTS = 1_000;
const MAX_RESULT_BYTES = 4 * 1024 * 1024;
const MAX_SEARCH_MS = 30_000;

export const nativeSearch: SearchEngine = async (directory, args, signal) => {
  const timeout = AbortSignal.timeout(MAX_SEARCH_MS);
  const searchSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const matcher = await createRegexMatcher(args.pattern, searchSignal);
  const hits: Hit[] = [];
  const kind = args.target === "name" ? "all" : "files";
  let scanned = 0;
  let resultBytes = 0;
  const deadline = Date.now() + MAX_SEARCH_MS;
  try {
    for await (const path of directory.entries(searchSignal, kind)) {
      searchSignal.throwIfAborted();
      if (Date.now() > deadline) throw new Error(`Fallback search exceeds ${MAX_SEARCH_MS} ms.`);
      if (args.target === "name") {
        if (await matcher.test(basename(path))) {
          resultBytes += Buffer.byteLength(path);
          if (resultBytes > MAX_RESULT_BYTES)
            throw new Error(`Search results exceed ${MAX_RESULT_BYTES} bytes.`);
          if (hits.length === MAX_RESULTS)
            throw new Error(`Search results exceed ${MAX_RESULTS} matches.`);
          hits.push({ path });
        }
      } else {
        const full = join(directory.root, path);
        const stat = await lstat(full);
        if (!stat.isFile() || stat.isSymbolicLink()) continue;
        if (stat.size > MAX_FILE_BYTES)
          throw new Error(`Search file exceeds the ${MAX_FILE_BYTES} byte limit: ${path}`);
        scanned += stat.size;
        if (scanned > MAX_SEARCH_BYTES)
          throw new Error(`Fallback search exceeds the ${MAX_SEARCH_BYTES} byte scan limit.`);
        let text: string;
        try {
          text = await textFile.read(full, searchSignal);
        } catch (error) {
          if (error instanceof TextFileFormatError) continue;
          throw error;
        }
        const lines = text.split(/\r?\n/);
        if (lines.at(-1) === "") lines.pop();
        for (let index = 0; index < lines.length; index++) {
          const line = lines[index];
          if (line !== undefined && (await matcher.test(line))) {
            resultBytes += Buffer.byteLength(path) + Buffer.byteLength(line);
            if (resultBytes > MAX_RESULT_BYTES)
              throw new Error(`Search results exceed ${MAX_RESULT_BYTES} bytes.`);
            if (hits.length === MAX_RESULTS)
              throw new Error(`Search results exceed ${MAX_RESULTS} matches.`);
            hits.push({ path, line: index + 1, text: line });
          }
        }
      }
    }
    return hits;
  } finally {
    await matcher.close();
  }
};
