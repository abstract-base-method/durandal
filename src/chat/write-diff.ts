import { generateUnifiedPatch } from "@earendil-works/pi-coding-agent";

// Line matching can be quadratic on a rewrite. Don't count unchanged file ends
// against the budget for a small range edit in a long file.
function withinBudget(before: string, after: string): boolean {
  const left = before.split("\n", 50001);
  const right = after.split("\n", 50001);
  if (left.length > 50000 || right.length > 50000) return false;
  const limit = Math.min(left.length, right.length);
  let start = 0;
  while (start < limit && left[start] === right[start]) start++;
  let end = 0;
  while (end < limit - start && left.at(-1 - end) === right.at(-1 - end)) end++;
  return left.length + right.length - 2 * (start + end) <= 4096;
}

export function writeDiff(before: string, after: string): string | undefined {
  if (before === after) return "";
  if (before.length + after.length > 1024 * 1024) return undefined;
  const oldText = before.replace(/\r\n?/g, "\n");
  const newText = after.replace(/\r\n?/g, "\n");
  if (oldText === newText) return "Line endings changed";
  if (!withinBudget(oldText, newText)) return undefined;
  // The tool already shows the path. Keep just the unified hunks, without the two file headers.
  const patch = generateUnifiedPatch("", oldText, newText, 1).split("\n").slice(2, -1).join("\n");
  return patch.length > 50000 ? `${patch.slice(0, 50000)}\n… Diff truncated` : patch;
}
