import { type TuiAltScreen, truncateToWidth, VStack } from "@earendil-works/pi-tui";
import type { AgentNode, AgentView, Chat } from "../chat/session.ts";
import { style } from "./style.ts";
import { Transcript } from "./transcript.ts";

type Direction = "up" | "down" | "right";
interface TreeRow {
  name: string;
  depth: number;
  last: boolean;
}

// Iterative traversal keeps deep delegation chains independent of the JS call stack.
function flatten(children: Map<string, string[]>): TreeRow[] {
  const rows: TreeRow[] = [];
  const pending: TreeRow[] = [{ name: "root", depth: 0, last: true }];
  while (pending.length) {
    const row = pending.pop();
    if (!row) break;
    rows.push(row);
    const peers = children.get(row.name) ?? [];
    for (let index = peers.length - 1; index >= 0; index--) {
      const name = peers[index];
      if (name) pending.push({ name, depth: row.depth + 1, last: index === peers.length - 1 });
    }
  }
  return rows;
}

export class AgentBrowser {
  readonly transcript = new Transcript();
  readonly scroll = this.transcript.scroll;
  readonly layout: VStack;
  private readonly tui: TuiAltScreen;
  private readonly read: Chat["agents"];
  private readonly warn: (error: unknown) => void;
  private selected = "root";
  private view: AgentView | undefined;
  private children = new Map<string, string[]>();
  private rows: TreeRow[] = [];
  private loading = false;
  private again = false;
  private closed = false;

  constructor(tui: TuiAltScreen, read: Chat["agents"], warn: (error: unknown) => void) {
    this.tui = tui;
    this.read = read;
    this.warn = warn;
    const tree = {
      render: (width: number): string[] => this.header(width, tui.terminal.rows),
      invalidate(): void {},
    };
    const footer = {
      render: (width: number): string[] => [
        style.rule("─".repeat(width)),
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
    const index = this.rows.findIndex((row: TreeRow): boolean => row.name === this.selected);
    const count = Math.max(1, Math.floor(height / 3));
    const first = Math.max(0, Math.min(index - Math.floor(count / 2), this.rows.length - count));
    const title =
      style.heading(style.bold(" Agents")) + style.dim(`  ${index + 1}/${this.rows.length}`);
    const lines = [title];
    for (const { name, last, depth } of this.rows.slice(first, first + count)) {
      const indent = "  ".repeat(Math.min(Math.max(0, depth - 1), Math.floor(width / 6)));
      const branch = depth ? (last ? "└─ " : "├─ ") : "";
      const label = `${indent}${branch}${name}`;
      lines.push(name === this.selected ? style.accent(` › ${label}`) : style.dim(`   ${label}`));
    }
    if (this.rows.length === 1) lines.push(style.dim("   No subagents yet"));
    lines.push(
      style.bold(` ${this.selected}`) +
        style.dim(` · ${style.clean(model ?? "No model")} · ${running ? "working" : "idle"}`),
      style.rule("─".repeat(width)),
    );
    return lines.map((line: string): string => truncateToWidth(line, width));
  }

  move(direction: Direction): void {
    const node = this.view?.nodes.find((item: AgentNode): boolean => item.name === this.selected);
    if (!node) return;
    const peers = node.parent ? (this.children.get(node.parent) ?? []) : [];
    const next =
      direction === "up"
        ? node.parent
        : direction === "down"
          ? this.children.get(node.name)?.[0]
          : peers[(peers.indexOf(node.name) + 1) % peers.length];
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
    this.read(requested)
      .then((view: AgentView): void => {
        if (this.closed || requested !== this.selected) return;
        this.view = view;
        this.selected = view.selected;
        this.children.clear();
        for (const { name, parent } of view.nodes) {
          if (!parent) continue;
          const peers = this.children.get(parent) ?? [];
          peers.push(name);
          this.children.set(parent, peers);
        }
        this.rows = flatten(this.children);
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
