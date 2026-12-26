import { wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { setupHint } from "../chat/setup-hint.ts";
import { formatElapsed } from "./elapsed.ts";
import type { Screen } from "./screen.ts";
import { style } from "./style.ts";

const { accent, clean, dim } = style;

export function statusRows(screen: Screen, width: number, limit: number): string[] {
  if (screen.transcript.selected)
    return [dim("  ↑↓ inspect tools · PgUp/PgDn scroll · Esc return")];
  if (screen.picker) return screen.picker.render(limit, Boolean(screen.turn));
  if (screen.files.active) return screen.files.render(limit);
  if (screen.commands.selected) return screen.commands.render(limit, false);
  if (screen.turn) {
    const elapsed = Date.now() - screen.turn.started;
    const icon = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏".charAt(Math.floor(elapsed / 90) % 10);
    const rows: string[] = [];
    const next = screen.turn.pending[0];
    if (next) {
      const preview = clean(next.text).replace(/\s+/g, " ");
      rows.push(
        accent(
          `  Queued (${screen.turn.pending.length}) · ${next.kind === "goal" ? "/goal " : ""}${preview}`,
        ),
      );
    }
    if (screen.notice) rows.push(style.warning(`  ${clean(screen.notice)}`));
    if (screen.queued)
      rows.push(
        accent(`  Next turn · ${clean(screen.queued.name)} · effort ${screen.queued.effort}`),
      );
    const activity = screen.turn.reviewing ? "Reviewing goal" : "Working";
    rows.push(
      ` ${style.brand(icon)} ${activity} ${dim(`· ${formatElapsed(elapsed)} · esc to interrupt`)}`,
    );
    return rows;
  }
  if (screen.help)
    return [
      dim("  Ctrl+M model · Ctrl+T effort · Ctrl+O tools"),
      dim("  Shift/Option+Enter newline · Ctrl+G edit in $EDITOR"),
      ...screen.commands.render(Math.max(0, limit - 2), true),
    ];
  const notice = screen.notice || (!screen.model ? setupHint : "");
  return notice
    ? wrapTextWithAnsi(clean(notice), width).map((s: string): string => `  ${style.warning(s)}`)
    : [];
}
