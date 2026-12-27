import {
  type Color,
  Editor,
  getTerminalColorMode,
  mixColors,
  styleText as paint,
  type TerminalColors,
  type TuiAltScreen,
  visibleWidth,
} from "@earendil-works/pi-tui";
import { type Command, commands } from "../commands/index.ts";
import { style } from "./style.ts";

const { dim, accent, bold } = style;
const commandShortcuts = commands.flatMap(({ name, shortcut }: Command): [string, string][] =>
  shortcut ? [[shortcut, name]] : [],
);

function shortcuts(width: number, filtering: string | undefined): string {
  const hints: [string, string][] = filtering
    ? [
        ["↑↓", "select"],
        filtering === "skill"
          ? ["Tab", "complete"]
          : filtering === "file"
            ? ["Tab/Enter", "complete"]
            : ["Enter", "choose"],
        ["Esc", "cancel"],
      ]
    : [["/", "commands"], ["$", "files"], ...commandShortcuts, ["Ctrl+O", "tools"], ["/quit", ""]];
  let line = "";
  for (const [key, description] of hints) {
    const next = `  ${accent(key)}${description ? dim(` ${description}`) : ""}`;
    if (visibleWidth(line + next) > width) break;
    line += next;
  }
  return line;
}

class ComposerEditor extends Editor {
  afterInput: (() => void) | undefined;

  override handleInput(data: string): void {
    super.handleInput(data);
    this.afterInput?.();
  }
}

export class Composer {
  readonly editor: ComposerEditor;
  shade: Color | undefined;

  constructor(tui: TuiAltScreen) {
    this.editor = new ComposerEditor(tui, {
      borderColor: dim,
      selectList: {
        selectedPrefix: accent,
        selectedText: bold,
        description: dim,
        scrollInfo: dim,
        noMatch: dim,
      },
    });
  }

  setColors({ background, foreground }: TerminalColors): void {
    const { NO_COLOR } = process.env;
    if (!background || !foreground || NO_COLOR) return;
    this.shade = mixColors(
      { kind: "rgb", ...background },
      { kind: "rgb", ...foreground },
      0.09,
      "srgb",
    );
  }

  private panel(text: string, width: number): string {
    if (!this.shade) return text;
    const padded = text + " ".repeat(Math.max(0, width - visibleWidth(text)));
    return paint(padded, { bg: this.shade }, getTerminalColorMode());
  }

  render(width: number, height: number, filtering: string | undefined): string[] {
    const inner = Math.max(1, width - 4);
    const rail = (filtering ? accent : style.brand)("▌");
    const placeholder =
      filtering === "model"
        ? "Filter by provider or model"
        : filtering
          ? `Filter by ${filtering}`
          : "Ask anything";
    const prompt = this.editor
      .render(inner)
      .slice(1, -1)
      .map((row: string, i: number): string => {
        const content = this.editor.getText() ? row : row.trimEnd() + dim(` ${placeholder}`);
        const marker = i === 0 ? bold(" › ") : "   ";
        return this.panel(rail + marker + content, width);
      });
    const border = this.panel(
      rail + (this.shade ? "" : style.rule("─".repeat(Math.max(0, width - 1)))),
      width,
    );
    return height < 6 ? prompt : [border, ...prompt, border, shortcuts(width, filtering)];
  }
}
