import type { ToolLine } from "../chat/line.ts";
import { style } from "./style.ts";
import type { AppendRow } from "./tool-frame.ts";

export function writeRows({ args, diff, status, text }: ToolLine, append: AppendRow): void {
  if (status === "done" && diff !== undefined) {
    append(text, style.accent);
    if (!diff) append("No changes", style.dim);
    else {
      for (const row of diff.split("\n")) {
        if (row.startsWith("+")) append(row, style.brand);
        else if (row.startsWith("-")) append(row, style.signal);
        else append(row, style.dim);
      }
    }
    return;
  }

  // A pending, failed or historical write has no verified changes. Show its input as such.
  if (args && typeof args === "object" && !Array.isArray(args)) {
    const { path, startLine, endLine, content } = args;
    const range = typeof startLine === "number" && typeof endLine === "number";
    if (typeof path === "string")
      append(range ? `${path}:${startLine}–${endLine}` : path, style.accent);
    if (typeof content === "string") {
      append(status === "done" ? "Input (diff unavailable)" : "Input", style.dim);
      append(content.replace(/\r\n?/g, "\n") || "(empty)");
    }
  }
  append(text || "…", status === "error" ? style.signal : style.dim);
}
