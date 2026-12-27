import {
  type Component,
  ScrollView,
  type TuiMouseEvent,
  type TuiMouseEventResult,
  truncateToWidth,
} from "@earendil-works/pi-tui";
import type { Line, ToolLine } from "../chat/line.ts";
import { formatElapsed } from "./elapsed.ts";
import { markdown, message } from "./message.ts";
import { style } from "./style.ts";
import { toolRows } from "./tool-line.ts";

const { clean, dim } = style;
type Section =
  { render: (width: number) => string[]; boundary?: "start" | "end" } | { tools: ToolLine[] };

interface ToolTurn {
  first: number;
  count: number;
  duration: string;
}

type Target = number | ToolTurn;

export class Transcript implements Component {
  readonly scroll = new ScrollView(this, { primary: true, follow: "end", scrollbar: "auto" });
  private messages: Section[] = [];
  private readonly partial = markdown("");
  private readonly turns = new Map<number, ToolTurn>();
  private readonly expanded = new Set<Target>();
  private readonly targetAtRow = new Map<number, Target>();
  private first = 1;
  private count = 0;
  hasConversation = false;
  selected = 0;
  selectedRow = 0;

  startTurn(): void {
    this.selected = 0;
    this.expanded.clear();
    this.first = this.count + 1;
  }

  finishTurn(milliseconds: number): void {
    const first = this.first;
    if (first > this.count) return;
    const turn = { first, count: this.count - first + 1, duration: formatElapsed(milliseconds) };
    if (this.selected >= first) this.selected = 0;
    for (let order = first; order <= this.count; order++) {
      this.expanded.delete(order);
      this.turns.set(order, turn);
    }
  }

  select(direction: number): void {
    if (!this.count) return;
    this.selected = this.selected
      ? ((this.selected - 1 + direction + this.count) % this.count) + 1
      : this.count;
  }

  setHistory(lines: Line[]): void {
    const previous = this.count;
    this.hasConversation = lines.some((line: Line): boolean => line.role !== "developer");
    this.count = 0;
    this.messages = [];
    const groups = new Map<number, ToolLine[]>();
    for (const line of lines) {
      if (line.role !== "tool") {
        if (line.role === "user" && line.goal !== "steer") {
          this.messages.push({
            render: message(line),
            boundary: line.goal === "start" ? "start" : "end",
          });
        } else this.messages.push({ render: message(line) });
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
    for (let order = this.count + 1; order <= previous; order++) {
      const turn = this.turns.get(order);
      if (turn) this.expanded.delete(turn);
      this.turns.delete(order);
      this.expanded.delete(order);
    }
  }

  private isOpen(target: Target): boolean {
    // Keyboard inspection temporarily reveals the selected tool's entire turn.
    const selected = typeof target === "number" ? this.selected : this.turns.get(this.selected);
    return target === selected || this.expanded.has(target);
  }

  handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    if (event.type !== "click" || event.button !== "left") return;
    const target = this.targetAtRow.get(event.y);
    if (target === undefined) return;
    const open = this.isOpen(target);
    if (typeof target === "number") {
      const turn = this.turns.get(target);
      if (turn) this.expanded.add(turn);
    }
    this.selected = 0;
    if (open) this.expanded.delete(target);
    else this.expanded.add(target);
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
    const rows: string[] = [];
    let inner = Math.max(1, width - 4);
    let frame: number | undefined;
    // Reserve the heading before computing tool hit targets. Adding the sides
    // in place keeps mouse and keyboard positions aligned with expanded rows.
    function finishGoal(): void {
      if (frame === undefined) return;
      const edge = style.accent("│");
      for (let i = frame; i < rows.length; i++) {
        rows[i] = edge + truncateToWidth(rows[i] ?? "", width - 2, "", true) + edge;
      }
      rows.push(style.accent(`╰${"─".repeat(width - 2)}╯`));
      frame = undefined;
      inner = Math.max(1, width - 4);
    }
    this.targetAtRow.clear();
    for (const section of this.messages) {
      if ("render" in section) {
        if (section.boundary) finishGoal();
        if (section.boundary === "start" && width >= 7) {
          const label = width >= 10 ? "─ Goal " : "";
          rows.push(style.accent(`╭${label}${"─".repeat(width - 2 - label.length)}╮`));
          frame = rows.length;
          inner = width - 6;
        }
        for (const row of section.render(inner)) rows.push(row);
      } else {
        const { tools } = section;
        const first = tools[0];
        if (!first) continue;
        const turn = this.turns.get(first.order);
        if (turn) {
          const open = this.isOpen(turn);
          if (turn.first === first.order) {
            const summary = ` ${open ? "▾" : "▸"} Executed ${turn.count} tools - turn duration ${turn.duration}`;
            this.targetAtRow.set(rows.length, turn);
            rows.push(dim(truncateToWidth(summary, inner)), "");
          }
          if (!open) continue;
        }
        if (tools.length > 1)
          rows.push(dim(truncateToWidth(` • ${tools.length} tool calls`, inner)));
        for (const tool of tools) {
          if (this.selected === tool.order) this.selectedRow = rows.length;
          const open = this.isOpen(tool.order);
          for (const row of toolRows(tool, inner, open)) {
            this.targetAtRow.set(rows.length, tool.order);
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
          (s: string, i: number): string => ` ${i === 0 ? style.brand("•") : " "} ${s}`,
        ),
      );
    }
    finishGoal();
    return rows;
  }
}
