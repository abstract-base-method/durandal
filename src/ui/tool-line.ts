import { isContainerTool } from "@durandal/tools";
import { truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import type { ToolLine } from "../chat/line.ts";
import { containerShell } from "./container-shell.ts";
import { readRows } from "./read-rows.ts";
import { style } from "./style.ts";
import { toolFrame } from "./tool-frame.ts";
import { writeRows } from "./write-rows.ts";

function decode(text: string): unknown {
  try {
    const value: unknown = JSON.parse(text);
    return value;
  } catch {
    return text;
  }
}

function preview(text: string, width: number): string {
  return truncateToWidth(style.clean(text).replace(/\s+/g, " "), Math.max(1, width), "…");
}

export function toolRows(line: ToolLine, width: number, expanded: boolean): string[] {
  const { agent, name, args, text, status, order } = line;
  const index = style.dim(style.clean(` ${expanded ? "▾" : "▸"} #${order} ${agent} · `));
  const color = status === "error" ? style.signal : status === "running" ? style.accent : style.dim;
  const title = `${index + style.heading(style.clean(name))} ${color(status)}`;
  const heading = line.intelligentlyApproved
    ? title + style.dim(" · ") + style.brand("intelligently approved")
    : title;
  if (!expanded) {
    const available = width - visibleWidth(heading) - 4;
    const inputs = preview(JSON.stringify(args), Math.floor(available / 2));
    const output = preview(
      text || (status === "running" ? "…" : "∅"),
      available - visibleWidth(inputs),
    );
    return [truncateToWidth(heading + style.dim(` ${inputs} → ${output}`), width)];
  }
  if (isContainerTool(name))
    return [truncateToWidth(heading, width), ...toolFrame(line, width, containerShell)];
  if (name === "read_file" || name === "read_content")
    return [truncateToWidth(heading, width), ...toolFrame(line, width, readRows)];
  if (name === "write_file" || name === "write_content")
    return [truncateToWidth(heading, width), ...toolFrame(line, width, writeRows)];
  const json = JSON.stringify(
    { arguments: args, result: status === "running" ? null : decode(text) },
    null,
    2,
  );
  return [
    truncateToWidth(heading, width),
    ...wrapTextWithAnsi(style.clean(json), Math.max(1, width - 3)).map((row: string): string =>
      style.dim(`   ${row}`),
    ),
  ];
}
