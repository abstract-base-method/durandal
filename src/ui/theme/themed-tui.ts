import {
  backgroundAnsi,
  type Color,
  foregroundAnsi,
  getTerminalColorMode,
  parseColor,
  type Terminal,
  TuiAltScreen,
  visibleWidth,
} from "@earendil-works/pi-tui";
import { style } from "../style.ts";
import type { Palette } from "./palette.ts";

// Match only the basic color and reset sequences. Leave cursor, link and text attributes alone.
const esc = "\x1b";
const colorCode = new RegExp(`${esc}\\[(?:0|3[0-7]|39|49|90)?m`, "g");

export class ThemedTui extends TuiAltScreen {
  private readonly colors = new Map<string, string>();
  private base = "";
  panel: Color | undefined;

  constructor(terminal: Terminal, palette: Palette | undefined) {
    super(terminal, false, undefined, {
      mouse: true,
      wheelScrollLines: "auto",
      scrollToEndIndicator: (): string => style.accent(" ↓ Latest "),
    });
    this.setPalette(palette);
  }

  setPalette(palette: Palette | undefined): void {
    this.colors.clear();
    this.base = "";
    this.panel = undefined;
    const { NO_COLOR } = process.env;
    if (!palette || NO_COLOR) return;
    const mode = getTerminalColorMode();
    const foreground = foregroundAnsi(parseColor(palette.foreground), mode);
    const background = backgroundAnsi(parseColor(palette.background), mode);
    this.base = foreground + background;
    this.panel = parseColor(palette.panel);
    this.colors.set("\x1b[39m", foreground);
    this.colors.set("\x1b[49m", background);
    this.colors.set("\x1b[0m", `\x1b[0m${this.base}`);
    this.colors.set("\x1b[m", `\x1b[m${this.base}`);
    const inks = [
      palette.line,
      palette.red,
      palette.green,
      palette.yellow,
      palette.blue,
      palette.magenta,
      palette.cyan,
      palette.foreground,
    ];
    for (const [index, color] of inks.entries()) {
      this.colors.set(`\x1b[${30 + index}m`, foregroundAnsi(parseColor(color), mode));
    }
    this.colors.set("\x1b[90m", foregroundAnsi(parseColor(palette.muted), mode));
  }

  // Apply the palette after Pi composes the scroll view, selection and modal overlays.
  protected override applyLineResets(lines: string[]): string[] {
    if (!this.base) return super.applyLineResets(lines);
    const width = this.terminal.columns;
    return super.applyLineResets(
      lines.map((line: string): string => {
        const padding = " ".repeat(Math.max(0, width - visibleWidth(line)));
        const colored = line.replace(
          colorCode,
          (code: string): string => this.colors.get(code) ?? code,
        );
        return this.base + colored + padding;
      }),
    );
  }
}
