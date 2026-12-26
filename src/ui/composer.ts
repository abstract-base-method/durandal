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
import { style } from "./style.ts";

const { dim, accent, bold } = style;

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
    if (!this.shade) return text || dim("─".repeat(width));
    const padded = text + " ".repeat(Math.max(0, width - visibleWidth(text)));
    return paint(padded, { bg: this.shade }, getTerminalColorMode());
  }

  render(width: number, height: number, filtering: string | undefined): string[] {
    const inner = Math.max(1, width - 4);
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
        const content = this.editor.getText() ? row : row.trimEnd() + dim(placeholder);
        return this.panel((i === 0 ? style.brand(bold(" › ")) : "   ") + content, width);
      });
    const border = this.panel("", width);
    const hints =
      filtering === "file"
        ? "↑↓ select   tab/enter complete   esc dismiss"
        : filtering
          ? "↑↓ select   enter choose   esc cancel"
          : "/ commands  $ files  Ctrl+M model  Ctrl+T effort  Ctrl+O tools  /quit";
    return height < 6 ? prompt : [border, ...prompt, border, dim(`  ${hints}`)];
  }
}
