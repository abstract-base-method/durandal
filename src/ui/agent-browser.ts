import { type TuiAltScreen, truncateToWidth, VStack } from "@earendil-works/pi-tui";
import type { AgentView, Chat, TodoNode } from "../chat/session.ts";
import { agentTree } from "./agent-tree.ts";
import { style } from "./style.ts";
import { Transcript } from "./transcript.ts";
import { type Direction, Tree } from "./tree.ts";

export class AgentBrowser {
  readonly transcript = new Transcript();
  readonly scroll = this.transcript.scroll;
  readonly layout: VStack;
  private readonly tui: TuiAltScreen;
  private readonly todos: () => readonly TodoNode[];
  private readonly read: Chat["agents"];
  private readonly warn: (error: unknown) => void;
  private selected = "root";
  private view: AgentView | undefined;
  private tree = new Tree([]);
  private loading = false;
  private again = false;
  private closed = false;

  constructor(
    tui: TuiAltScreen,
    read: Chat["agents"],
    todos: () => readonly TodoNode[],
    warn: (error: unknown) => void,
  ) {
    this.tui = tui;
    this.read = read;
    this.todos = todos;
    this.warn = warn;
    const tree = {
      render: (width: number): string[] => this.header(width, tui.terminal.rows),
      invalidate(): void {},
    };
    const footer = {
      render: (width: number): string[] => [
        style.divider(width),
        style.dim(
          truncateToWidth(
            this.transcript.selected
              ? " ← timeline   ↑↓ tools   PgUp/PgDn scroll   Esc return"
              : " ← timeline   ↑ parent   ↓ child   → next peer   Ctrl+O tools",
            width,
          ),
        ),
      ],
      invalidate(): void {},
    };
    this.layout = new VStack([
      { component: tree, basis: "auto", shrink: 1 },
      { component: this.scroll, basis: 0, grow: 1, minSize: 1 },
      { component: footer, basis: 2 },
    ]);
  }

  private header(width: number, height: number): string[] {
    if (!this.view) return [style.dim(" Loading agents…")];
    const { model, running } = this.view;
    const count = Math.max(1, Math.floor(height / 3));
    const { index, lines } = this.tree.window(this.selected, width, count);
    lines.unshift(
      style.tag(" Agents ") +
        style.brand("╱╱╱") +
        style.dim(`  ${index + 1}/${this.tree.rows.length}`),
    );
    if (this.tree.rows.length === 1) lines.push(style.dim("   No subagents yet"));
    lines.push(
      style.bold(` ${this.view.selected}`) +
        style.dim(` · ${style.clean(model ?? "No model")} · ${running ? "working" : "idle"}`),
      style.divider(width),
    );
    return lines.map((line: string): string => truncateToWidth(line, width));
  }

  move(direction: Direction): void {
    const next = this.tree.move(this.selected, direction);
    if (!next || next === this.selected) return;
    this.selected = next;
    this.transcript.setHistory([]);
    this.transcript.setPartial("");
    this.scroll.scrollToEnd();
    this.refresh();
  }

  close(): void {
    this.closed = true;
  }

  refresh(): void {
    if (this.closed) return;
    if (this.loading) {
      this.again = true;
      return;
    }
    this.loading = true;
    const requested = this.selected;
    this.read(this.tree.nodes.get(requested)?.agent ?? requested)
      .then((view: AgentView): void => {
        if (this.closed || requested !== this.selected) return;
        this.view = view;
        this.tree = agentTree(view.nodes, this.todos());
        const node = this.tree.nodes.get(requested);
        this.selected =
          node && (node.agent ?? node.name) === view.selected ? requested : view.selected;
        this.transcript.setHistory(view.lines);
        this.transcript.setPartial(view.partial);
        this.tui.requestRender();
      })
      .catch((error: unknown): void => {
        if (!this.closed) this.warn(error);
      })
      .finally((): void => {
        this.loading = false;
        if (this.again) {
          this.again = false;
          this.refresh();
        }
      });
  }
}
