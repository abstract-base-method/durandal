import type { AuthPrompt } from "@earendil-works/pi-ai";
import {
  type Component,
  Input,
  matchesKey,
  truncateToWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { style } from "./style.ts";

// Use Pi's editing and paste handling, but never render its input buffer.
export function secretInput(
  prompt: Extract<AuthPrompt, { type: "secret" }>,
  submit: (value: string) => void,
  cancel: () => void,
): Component {
  const input = new Input();
  input.onSubmit = submit;
  input.onEscape = cancel;
  const message = style.clean(prompt.message);
  const placeholder = style.clean(prompt.placeholder ?? "Input hidden");
  return {
    capturesViewportInput: true,
    invalidate(): void {},
    render(width: number): string[] {
      const mask = input.getValue() ? "••••••••" : placeholder;
      return [
        ...wrapTextWithAnsi(message, Math.max(1, width - 4)).map(
          (row: string): string => `  ${row}`,
        ),
        `  › ${mask}`,
        style.dim("  Enter submit · Esc cancel"),
      ].map((row: string): string => truncateToWidth(row, width));
    },
    handleInput(data: string): void {
      if (matchesKey(data, "ctrl+c") || matchesKey(data, "ctrl+d")) cancel();
      else input.handleInput(data);
    },
  };
}
