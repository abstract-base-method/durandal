import type { ToolLine } from "../chat/line.ts";
import { style } from "./style.ts";
import type { AppendRow } from "./tool-frame.ts";

export function readRows({ args, status, text }: ToolLine, append: AppendRow): void {
  if (args && typeof args === "object" && !Array.isArray(args)) {
    const { path, startLine, endLine } = args;
    const range = typeof startLine === "number" && typeof endLine === "number";
    if (typeof path === "string")
      append(range ? `${path}:${startLine}–${endLine}` : path, style.accent);
  }

  if (status === "running" || !text) {
    append(status === "running" ? "…" : "(empty)", style.dim);
    return;
  }

  // Match pi-tui's tab width before the frame sanitizes control characters.
  const content = text.replace(/\r\n?/g, "\n").replace(/\n$/, "").replaceAll("\t", "   ");
  append(content, status === "error" ? style.signal : undefined);
}
