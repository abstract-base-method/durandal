import { lstat, readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import type { Hit, SearchEngine } from "./engine.ts";

export const nativeSearch: SearchEngine = async (directory, args, signal) => {
  const regex = new RegExp(args.pattern, "u");
  const hits: Hit[] = [];
  const kind = args.target === "name" ? "all" : "files";
  for await (const path of directory.entries(signal, kind)) {
    if (args.target === "name") {
      if (regex.test(basename(path))) hits.push({ path });
      continue;
    }
    const full = join(directory.root, path);
    if (!(await lstat(full)).isFile()) continue;
    const text = await readFile(full, { encoding: "utf8", signal });
    if (text.includes("\0")) continue;
    const lines = text.split(/\r?\n/);
    if (lines.at(-1) === "") lines.pop();
    lines.forEach((text: string, index: number): void => {
      if (regex.test(text)) hits.push({ path, line: index + 1, text });
    });
  }
  return hits;
};
