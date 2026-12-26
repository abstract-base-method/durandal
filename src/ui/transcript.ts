import {
  type Component,
  ScrollView,
  type TuiMouseEvent,
  type TuiMouseEventResult,
  truncateToWidth,
} from "@earendil-works/pi-tui";
import type { Line, ToolLine } from "../chat/line.ts";
import { markdown, message } from "./message.ts";
import { style } from "./style.ts";
import { toolRows } from "./tool-line.ts";

const { clean, dim } = style;
type Section = { render: (width: number) => string[] } | { tools: ToolLine[] };

export class Transcript implements Component {
  readonly scroll = new ScrollView(this, { primary: true, follow: "end", scrollbar: "auto" });
  private messages: Section[] = [];
  private readonly partial = markdown("");
  private readonly expanded = new Set<number>();
  private readonly toolAtRow = new Map<number, number>();
  private count = 0;
  selected = 0;
  selectedRow = 0;

  select(direction: number): void {
    if (!this.count) return;
    this.selected = this.selected
      ? ((this.selected - 1 + direction + this.count) % this.count) + 1
      : this.count;
  }

  setHistory(lines: Line[]): void {
    this.count = 0;
    this.messages = [];
    const groups = new Map<number, ToolLine[]>();
    for (const line of lines) {
      if (line.role !== "tool") {
        this.messages.push({ render: message(line) });
        continue;
      }
      this.count++;
      const group = line.group === undefined ? undefined : groups.get(line.group);
      if (group) group.push(line);
      else {
        const tools = [line];
        if (line.group !== undefined) groups.set(line.group, tools);
        this.messages.push({ tools });
      }
    }
    if (this.selected > this.count) this.selected = 0;
    for (const order of this.expanded) {
      if (order > this.count) this.expanded.delete(order);
    }
  }

  handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    if (event.type !== "click" || event.button !== "left") return;
    const order = this.toolAtRow.get(event.y);
    if (order === undefined) return;
    const open = this.selected === order || this.expanded.has(order);
    this.selected = 0;
    if (open) this.expanded.delete(order);
    else this.expanded.add(order);
    // Keep the heading visible on expansion and resume following if collapse reaches the end.
    this.scroll.scrollTo(this.scroll.scrollTop, { disableFollow: !open });
    return { handled: true };
  }

  setPartial(text: string): void {
    this.partial.setText(clean(text));
  }

  invalidate(): void {
    this.partial.invalidate();
  }

  render(width: number): string[] {
    const inner = Math.max(1, width - 4);
    const rows: string[] = [];
    this.toolAtRow.clear();
    for (const section of this.messages) {
      if ("render" in section) {
        for (const row of section.render(inner)) rows.push(row);
      } else {
        const { tools } = section;
        if (tools.length > 1)
          rows.push(dim(truncateToWidth(` • ${tools.length} tool calls`, inner)));
        for (const tool of tools) {
          const selected = this.selected === tool.order;
          if (selected) this.selectedRow = rows.length;
          const open = selected || this.expanded.has(tool.order);
          for (const row of toolRows(tool, inner, open)) {
            this.toolAtRow.set(rows.length, tool.order);
            rows.push(row);
          }
        }
      }
      rows.push("");
    }
    const partial = this.partial.render(inner);
    if (partial.some((row: string): boolean => row.trim().length > 0)) {
      rows.push(
        ...partial.map(
          (s: string, i: number): string => ` ${i === 0 ? style.success("•") : " "} ${s}`,
        ),
      );
    }
    return rows;
  }
}
