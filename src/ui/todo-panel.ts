import {
  matchesKey,
  type OverlayHandle,
  type TuiAltScreen,
  truncateToWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import type { TodoNode } from "../chat/session.ts";
import { style } from "./style.ts";
import { Tree, type TreeNode } from "./tree.ts";

function mark(item: TodoNode): string {
  if (item.status === "done") return "✓";
  if (item.blockedBy.length) return "×";
  return item.status === "in_progress" ? "◐" : "○";
}

export class TodoPanel {
  private readonly tui: TuiAltScreen;
  private readonly items = new Map<string, TodoNode>();
  private readonly workers = new Map<string, number>();
  private tree = new Tree([]);
  private selected = "";
  private modal: OverlayHandle | undefined;
  private active = false;
  tasks: readonly TodoNode[] = [];

  constructor(tui: TuiAltScreen) {
    this.tui = tui;
  }

  update(todos: readonly TodoNode[]): void {
    this.tasks = todos;
    this.items.clear();
    this.workers.clear();
    this.active = false;
    this.tree = new Tree(
      todos.map((item: TodoNode): TreeNode => {
        this.items.set(item.key, item);
        let count = 0;
        for (const agent of item.agents) if (agent.working) count++;
        this.workers.set(item.key, count);
        if (count || (item.parent === undefined && item.status !== "done")) this.active = true;
        return {
          name: item.key,
          parent: item.parent,
          label: `${mark(item)} ${style.singleLine(item.task)}`,
        };
      }),
    );
    // Roll up actual live workers separately from progress awaiting review.
    for (const { name, parent } of this.tree.rows.toReversed()) {
      if (parent)
        this.workers.set(parent, (this.workers.get(parent) ?? 0) + (this.workers.get(name) ?? 0));
    }
    if (!this.items.has(this.selected)) this.selected = this.tree.rows[0]?.name ?? "";
    this.tui.requestRender();
  }

  readonly visible = ({ width }: { width: number }): boolean => this.active && width >= 60;

  invalidate(): void {}

  private summary(name: string, room: number): string {
    const count = this.tree.children.get(name)?.length ?? 0;
    const live = this.workers.get(name) ?? 0;
    const full = `${count} ${count === 1 ? "child" : "children"} · ${live} live ${live === 1 ? "agent" : "agents"}`;
    const short = `${count} sub ${live} live`;
    const compact = `${count} sub · ${live} ${live === 1 ? "agent" : "agents"}`;
    if (room >= full.length) return full;
    if (room >= compact.length) return compact;
    if (room >= short.length) return short;
    return `${count}↳ · ${live}@`;
  }

  render(available: number): string[] {
    const width = Math.min(available, Math.floor(this.tui.terminal.columns / 5));
    const height = this.tui.terminal.rows;
    const roots = this.tree.children.get(undefined) ?? [];
    const lines = [style.tag(" Todo ") + style.dim(` ${roots.length}`)];
    for (const { name, label } of roots) {
      if (lines.length + 2 > height - 1) break;
      const live = this.workers.get(name) ?? 0;
      const details = this.summary(name, width - 2);
      lines.push(style.bold(label ?? name), live ? style.brand(details) : style.dim(details));
    }
    const extra = roots.length - (lines.length - 1) / 2;
    if (lines.length < height) lines.push(style.dim(extra ? `+${extra} · /todo` : "/todo"));
    return Array.from(
      { length: height },
      (_: unknown, index: number): string =>
        style.rule("│ ") + truncateToWidth(lines[index] ?? "", Math.max(0, width - 2), "…", true),
    );
  }

  show(): void {
    if (this.modal) return;
    this.modal = this.tui.showOverlay(
      {
        invalidate(): void {},
        capturesViewportInput: true,
        render: (width: number): string[] => this.dialog(width),
        handleInput: (key: string): void => {
          if (
            matchesKey(key, "left") ||
            matchesKey(key, "escape") ||
            matchesKey(key, "ctrl+c") ||
            matchesKey(key, "ctrl+d")
          ) {
            this.close();
            return;
          }
          for (const direction of ["up", "down", "right"] as const) {
            if (matchesKey(key, direction))
              this.selected = this.tree.move(this.selected, direction);
          }
          this.tui.requestRender();
        },
      },
      { width: "88%", margin: 1 },
    );
  }

  close(): void {
    this.modal?.hide();
    this.modal = undefined;
  }

  private dialog(width: number): string[] {
    const inner = Math.max(1, width - 4);
    const height = Math.max(1, this.tui.terminal.rows - 2);
    const item = this.items.get(this.selected);
    const details: string[] = [];
    if (item) {
      const state = item.blockedBy.length ? `blocked by ${item.blockedBy.join(", ")}` : item.status;
      details.push(style.accent(`${item.id} · ${state} · ${this.summary(item.key, inner)}`));
      if (item.agents.length)
        details.push(
          item.agents
            .map(
              ({ name, working }: TodoNode["agents"][number]): string =>
                `${name} ${working ? "working" : "idle"}`,
            )
            .join(" · "),
        );
      if (item.dependsOn?.length) details.push(style.dim(`Needs: ${item.dependsOn.join(", ")}`));
      details.push(...wrapTextWithAnsi(style.singleLine(item.task), inner).slice(0, 2));
    }
    const count = Math.max(1, height - 5 - details.length);
    const { index, lines } = this.tree.window(this.selected, inner, count, (name: string): string =>
      this.summary(name, 15),
    );
    const title = style.tag(" Todo ") + style.dim(`  ${index + 1}/${this.tree.rows.length}`);
    const body = [
      title,
      ...lines,
      ...(item ? [style.rule("─".repeat(inner)), ...details] : [style.dim("No tasks yet")]),
      style.dim("← back   ↑ parent   ↓ child   → next peer   Esc close"),
    ];
    const edge = style.accent("│");
    const rule = "─".repeat(Math.max(0, width - 2));
    return [
      style.accent(`╭${rule}╮`),
      ...body
        .slice(0, Math.max(1, height - 2))
        .map(
          (line: string): string => `${edge} ${truncateToWidth(line, inner, "…", true)} ${edge}`,
        ),
      style.accent(`╰${rule}╯`),
    ];
  }
}
