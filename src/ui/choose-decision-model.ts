import {
  isKeyRelease,
  matchesKey,
  type SelectItem,
  SelectList,
  type TuiAltScreen,
  truncateToWidth,
} from "@earendil-works/pi-tui";
import { style } from "./style.ts";

export async function chooseDecisionModel(
  tui: TuiAltScreen,
  names: readonly string[],
  source: string,
): Promise<string | undefined> {
  const answer = Promise.withResolvers<string | undefined>();
  const list = new SelectList(
    names.map((value: string): SelectItem => ({ value, label: style.clean(value) })),
    Math.max(1, tui.terminal.rows - 6),
    {
      selectedPrefix: style.accent,
      selectedText: style.accent,
      description: style.dim,
      scrollInfo: style.dim,
      noMatch: style.dim,
    },
  );
  list.onSelect = (item: SelectItem): void => answer.resolve(item.value);
  list.onCancel = (): void => answer.resolve(undefined);
  const overlay = tui.showOverlay(
    {
      capturesViewportInput: true,
      invalidate(): void {},
      render(width: number): string[] {
        const rule = style.rule("─".repeat(width));
        return [
          rule,
          style.bold("  Select decision model") + style.dim(` · ${source}`),
          ...list.render(Math.max(1, width - 2)).map((line: string): string => `  ${line}`),
          style.dim("  ↑↓ move · Enter select · Esc exit"),
          rule,
        ].map((line: string): string => truncateToWidth(line, width));
      },
      handleInput(data: string): void {
        if (isKeyRelease(data)) return;
        if (matchesKey(data, "ctrl+d")) answer.resolve(undefined);
        else list.handleInput(data);
        tui.requestRender();
      },
    },
    { width: "100%" },
  );
  try {
    return await answer.promise;
  } finally {
    overlay.hide();
  }
}
