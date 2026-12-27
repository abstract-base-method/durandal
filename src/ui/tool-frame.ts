import { truncateToWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import type { ToolLine } from "../chat/line.ts";
import { style } from "./style.ts";

export type AppendRow = (text: string, paint?: (row: string) => string) => void;

export function toolFrame(
  line: ToolLine,
  width: number,
  render: (line: ToolLine, append: AppendRow) => void,
): string[] {
  const indent = width >= 12 ? "   " : "";
  const framed = width >= 6;
  const inner = Math.max(1, width - indent.length - (framed ? 4 : 0));
  const rows: string[] = [];
  const append: AppendRow = (text, paint) => {
    for (const row of wrapTextWithAnsi(style.clean(text), inner))
      rows.push(paint ? paint(row) : row);
  };
  render(line, append);
  if (!framed) return rows.map((row: string): string => truncateToWidth(row, width, ""));
  const rule = "─".repeat(inner + 2);
  const left = style.dim(`${indent}│ `);
  const right = style.dim(" │");
  return [
    style.dim(`${indent}╭${rule}╮`),
    ...rows.map((row: string): string => left + truncateToWidth(row, inner, "", true) + right),
    style.dim(`${indent}╰${rule}╯`),
  ];
}
