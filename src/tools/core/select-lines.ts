import type { Static } from "@earendil-works/pi-schema";
import type { rangeSchema } from "./parameters.ts";

type LineRange = Pick<Static<typeof rangeSchema>, "startLine" | "endLine">;

export function selectLines(
  text: string,
  { startLine, endLine }: LineRange,
): { text: string; replace(content: string): string } {
  if (
    !Number.isSafeInteger(startLine) ||
    !Number.isSafeInteger(endLine) ||
    startLine < 1 ||
    endLine < startLine
  )
    throw new RangeError("Expected an inclusive line range starting at 1.");
  let line = 1;
  let start = startLine === 1 ? 0 : undefined;
  let end = text.length;
  for (const match of text.matchAll(/\r\n|\r|\n/g)) {
    const next = match.index + match[0].length;
    if (next >= text.length) break;
    line++;
    if (line === startLine) start = next;
    if (line === endLine + 1) {
      end = next;
      break;
    }
  }
  if (start === undefined || endLine > line)
    throw new RangeError(`Expected an inclusive line range within 1–${line}.`);
  const from = start;
  const selected = text.slice(start, end);
  return {
    text: selected,
    replace(content: string): string {
      const newline = text.match(/\r\n|\r|\n/)?.[0] ?? "\n";
      let replacement = content.replace(/\r\n|\r|\n/g, newline);
      if (replacement && !replacement.endsWith(newline) && /[\r\n]$/.test(selected))
        replacement += newline;
      return text.slice(0, from) + replacement + text.slice(end);
    },
  };
}
