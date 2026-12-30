import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { style } from "./style.ts";

export type Direction = "up" | "down" | "right";
export interface TreeNode {
  name: string;
  parent: string | undefined;
  label?: string;
  agent?: string;
}
interface TreeRow extends TreeNode {
  depth: number;
  last: boolean;
}

// The task dialog and agent browser share ordering, sibling wrapping and keys.
export class Tree {
  readonly rows: TreeRow[] = [];
  readonly children = new Map<string | undefined, TreeNode[]>();
  readonly nodes = new Map<string, TreeNode>();

  constructor(nodes: readonly TreeNode[]) {
    for (const node of nodes) {
      this.nodes.set(node.name, node);
      const peers = this.children.get(node.parent) ?? [];
      peers.push(node);
      this.children.set(node.parent, peers);
    }
    // Iterative traversal for arbitrarily deep delegation chains.
    const pending: TreeRow[] = [];
    const push = (parent: string | undefined, depth: number): void => {
      const peers = this.children.get(parent) ?? [];
      for (let index = peers.length - 1; index >= 0; index--) {
        const node = peers[index];
        if (node) pending.push({ ...node, depth, last: index === peers.length - 1 });
      }
    };
    push(undefined, 0);
    while (pending.length) {
      const row = pending.pop();
      if (!row) break;
      this.rows.push(row);
      push(row.name, row.depth + 1);
    }
  }

  move(name: string, direction: Direction): string {
    const node = this.nodes.get(name);
    if (!node) return name;
    if (direction === "up") return node.parent ?? name;
    if (direction === "down") return this.children.get(name)?.[0]?.name ?? name;
    const peers = this.children.get(node.parent) ?? [];
    return peers[(peers.indexOf(node) + 1) % peers.length]?.name ?? name;
  }

  window(
    selected: string,
    width: number,
    count: number,
    summary?: (name: string) => string,
  ): { index: number; lines: string[] } {
    const index = this.rows.findIndex((row: TreeRow): boolean => row.name === selected);
    const first = Math.max(0, Math.min(index - Math.floor(count / 2), this.rows.length - count));
    const lines: string[] = [];
    for (const { name, label, last, depth } of this.rows.slice(first, first + count)) {
      const indent = "  ".repeat(Math.min(Math.max(0, depth - 1), Math.floor(width / 6)));
      const branch = depth ? (last ? "└─ " : "├─ ") : "";
      const text = `${indent}${branch}${label ?? name}`;
      const details = summary?.(name);
      const room = width - 5 - visibleWidth(details ?? "");
      if (details && room >= 10)
        lines.push(
          style.choice(truncateToWidth(text, room, "…", true), name === selected) +
            style.dim(`  ${details}`),
        );
      else lines.push(style.choice(text, name === selected));
    }
    return { index, lines };
  }
}
