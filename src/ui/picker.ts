import type { Policy } from "@durandal/hooks/policy";
import type { ModelThinkingLevel } from "@earendil-works/pi-ai";
import type { Setting } from "../commands/index.ts";
import { style } from "./style.ts";

const { bold, dim, clean } = style;

const effort: Readonly<Record<string, string>> = {
  off: "No extra reasoning requested",
  minimal: "Brief reasoning for simple requests",
  low: "Light reasoning for routine tasks",
  medium: "Balance reasoning and speed",
  high: "More reasoning for complex tasks",
  xhigh: "Extended reasoning for difficult tasks",
  max: "Maximum reasoning budget",
} satisfies Record<ModelThinkingLevel, string>;

const permissions: Readonly<Record<string, string>> = {
  ask: "Ask before using tools",
  intelligent: "Approve low-risk calls. Requires a decision model",
  "allow-from-base": "Allow local paths and ask otherwise",
  "deny-all": "Block every tool call",
  "allow-all": "Allow all tools, including writes anywhere",
  "by-tool": "Restore configured tool rules",
} satisfies Record<Policy["mode"], string>;

type Options = (
  | { kind: Setting }
  | { kind: "skill"; mode: "inline" | "picker"; descriptions: ReadonlyMap<string, string> }
) & {
  values: readonly string[];
  current: string | undefined;
  draft: string;
};

export class Picker {
  private matches: string[] = [];
  private index = 0;
  readonly options: Options;

  constructor(options: Options) {
    this.options = options;
    this.filter("");
  }

  get selected(): string | undefined {
    return this.matches[this.index];
  }

  filter(text: string): void {
    const terms = text.toLowerCase().split(/\s+/);
    this.matches = this.options.values.filter((name: string): boolean =>
      terms.every((term: string): boolean => name.toLowerCase().includes(term)),
    );
    this.index =
      !text && this.options.current ? Math.max(0, this.matches.indexOf(this.options.current)) : 0;
  }

  move(direction: 1 | -1): void {
    const count = this.matches.length;
    if (count) this.index = (this.index + count + direction) % count;
  }

  private hint(busy: boolean): string {
    const { kind, values } = this.options;
    if (this.options.kind === "skill")
      return this.options.mode === "inline" ? "Tab to complete" : "Tab/Enter to add to prompt";
    if (kind === "theme") return "live preview · Enter to save";
    if (kind === "permissions") return "this session only";
    if (kind === "effort" && values.length === 1) return "fixed for this model";
    if (busy) return "next turn";
    return kind === "model" ? "keeps chat history" : "more reasoning can take longer";
  }

  private description(name: string): string | undefined {
    switch (this.options.kind) {
      case "skill":
        return style.singleLine(this.options.descriptions.get(name) ?? "");
      case "effort":
        return effort[name];
      case "permissions":
        return permissions[name];
      case "theme":
      case "model":
        return undefined;
    }
  }

  render(limit: number, busy: boolean): string[] {
    const { kind, current } = this.options;
    const count = Math.max(1, Math.min(7, limit - 1));
    const first = Math.max(0, this.index - count + 1);
    const rows = this.matches.slice(first, first + count).map((name: string, i: number): string => {
      const description = this.description(name);
      const label = clean(name) + (name === current ? " ✓" : "");
      const selected = i + first === this.index;
      if (!description) return style.choice(label, selected);
      const column = kind === "effort" ? 11 : 19;
      return (
        style.choice(label.padEnd(Math.max(column, label.length + 1)), selected) + dim(description)
      );
    });
    return [
      bold(`  Select ${kind}`) + dim(`  ·  ${this.hint(busy)}`),
      ...(rows.length ? rows : ["  No matches"]),
    ];
  }
}
