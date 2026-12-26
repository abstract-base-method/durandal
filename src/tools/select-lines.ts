import type { Static } from "@earendil-works/pi-schema";
import type { rangeSchema } from "./parameters.ts";

type LineRange = Pick<Static<typeof rangeSchema>, "startLine" | "endLine">;

export function selectLines(
  text: string,
  { startLine, endLine }: LineRange,
): { text: string; replace(content: string): string } {
  const starts = [0];
  for (const match of text.matchAll(/\r\n|\r|\n/g)) {
    const next = match.index + match[0].length;
    if (next < text.length) starts.push(next);
  }
  const start = starts[startLine - 1];
  if (start === undefined || endLine < startLine || endLine > starts.length)
    throw new RangeError(`Expected an inclusive line range within 1–${starts.length}.`);
  const end = starts[endLine] ?? text.length;
  const selected = text.slice(start, end);
  return {
    text: selected,
    replace(content: string): string {
      const newline = text.match(/\r\n|\r|\n/)?.[0] ?? "\n";
      let replacement = content.replace(/\r\n|\r|\n/g, newline);
      if (replacement && !replacement.endsWith(newline) && /[\r\n]$/.test(selected))
        replacement += newline;
      return text.slice(0, start) + replacement + text.slice(end);
    },
  };
}
