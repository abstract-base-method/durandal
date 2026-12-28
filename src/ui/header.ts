import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import type { Screen } from "./screen.ts";
import { style } from "./style.ts";

const { accent, bold, brand, clean, dim, tag } = style;

function sessionBar(width: number, session: string, { mode, model, effort }: Screen): string {
  const logo = width >= 40 ? tag(" Durandal ") + brand("╱╱╱") : width >= 23 ? tag(" ›_ ") : "";
  const permission = mode === "allow-all" ? style.warning(bold(mode)) : mode;
  const prefix = `${logo} ${permission}  `;
  const space = width - visibleWidth(prefix);
  const name = clean(model ?? "No model selected");
  const minimum = Math.min(20, visibleWidth(name));
  const id = space >= minimum + session.length + 3 ? `  ${dim(session)} ` : "";
  const level = model ? dim(" · effort ") + effort : "";
  const showLevel = space >= minimum + visibleWidth(id + level);
  const rest = showLevel ? level : "";
  const available = Math.max(0, space - visibleWidth(rest + id));
  const label = truncateToWidth(name, available, "…");
  const main = prefix + (model ? accent(label) : dim(label)) + rest;
  const gap = Math.max(0, width - visibleWidth(main + id));
  return truncateToWidth(main + " ".repeat(gap) + id, width, "");
}

export function headerRows(
  width: number,
  screen: Screen,
  session: string,
  title: string,
  decisionSource: string | undefined,
): string[] {
  const rows = [sessionBar(width, session, screen)];
  if (screen.decisionModel) {
    const source = decisionSource ? dim(` · ${clean(decisionSource)}`) : "";
    const decision = dim(" Decision model · ") + accent(clean(screen.decisionModel)) + source;
    rows.push(truncateToWidth(decision, width));
  }
  if (title) rows.push(truncateToWidth(` ${bold(title)}`, width));
  if (screen.goal) {
    const { status, summary } = screen.goal;
    const label = status === "active" ? accent("◉ Goal active") : brand("✓ Goal complete");
    rows.push(truncateToWidth(` ${bold(label)} ${dim("·")} ${summary}`, width, "…"));
  }
  rows.push(style.divider(width));
  if (rows.length < 3) rows.push("");
  return rows;
}
