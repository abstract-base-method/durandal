import { sep } from "node:path";
import { filePaths } from "@durandal/tools";

interface Match {
  path: string;
  score: number;
}

function score(text: string, query: string): number {
  if (text === query) return 0;
  if (text.startsWith(query)) return 1;
  if (text.includes(query)) return 2;
  let end = 0;
  let gaps = 0;
  for (const letter of query) {
    const next = text.indexOf(letter, end);
    if (next === -1) return Infinity;
    gaps += next - end;
    end = next + letter.length;
  }
  return 3 + gaps / (gaps + 1);
}

export function rank(paths: string[], query: string): string[] {
  if (!query) return paths;
  const term = query.toLowerCase();
  const matches: Match[] = [];
  for (const path of paths) {
    const key = path.toLowerCase();
    const name = key.slice(key.lastIndexOf("/") + 1);
    const weight = Math.min(score(name, term), score(key, term) + 0.5);
    if (Number.isFinite(weight)) matches.push({ path, score: weight });
  }
  matches.sort((a: Match, b: Match): number => a.score - b.score);
  return matches.map(({ path }: Match): string => path);
}

export async function scanFiles(root: string, signal: AbortSignal): Promise<string[]> {
  const paths: string[] = [];
  for await (const path of filePaths(root, signal)) {
    // Only offer filenames that the editor can insert and display unambiguously.
    if (!/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]/u.test(path))
      paths.push(path.split(sep).join("/"));
  }
  return paths.sort((a: string, b: string): number => a.localeCompare(b));
}
