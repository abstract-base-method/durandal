import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { style } from "../style.ts";
import { emblem } from "./emblem.ts";

const wordmark = [
  "####   #   #  ####    ###   #   #  ####    ###   #    ",
  "#   #  #   #  #   #  #   #  ##  #  #   #  #   #  #    ",
  "#   #  #   #  ####   #####  # # #  #   #  #####  #    ",
  "#   #  #   #  #  #   #   #  #  ##  #   #  #   #  #    ",
  "####    ###   #   #  #   #  #   #  ####   #   #  #####",
];

export function launchFrame(
  width: number,
  height: number,
  progress: number,
  ready: boolean = true,
): string[] {
  const fraction = Math.max(0, Math.min(progress / 0.88, ready ? 1 : 0.99));
  const full = width >= 58 && height >= 23;
  const title = full ? wordmark : [width >= 19 ? "D U R A N D A L" : "DURANDAL"];
  const available = Math.min(19, height - title.length - 6, Math.floor((width - 2) / 2));
  const rows: string[] = [];
  if (available >= 7) {
    const size = available % 2 ? available : available - 1;
    rows.push(...emblem(size, progress), "");
  }
  for (const line of title) {
    const cut = Math.round(line.length * Math.min(1, progress * 1.8));
    rows.push(
      style.heading(style.bold(line.slice(0, cut))) +
        style.rule(line.slice(cut).replaceAll("#", ".")),
    );
  }
  if (height >= 4 && width >= 16) {
    const steps = Math.min(22, width - 15);
    const filled = Math.floor(fraction * steps);
    const phase = !ready ? "TOOLS" : fraction === 1 ? "READY" : fraction < 0.5 ? "BOOT " : "SYNC ";
    const bar = style.success("=".repeat(filled)) + style.rule("-".repeat(steps - filled));
    const percent = String(Math.floor(fraction * 100)).padStart(3, "0");
    rows.push("", `${style.accent(phase)} [${bar}] ${style.dim(`${percent}%`)}`);
  }
  const top = Math.max(0, Math.floor((height - rows.length) / 2));
  return Array.from({ length: height }, (_: unknown, index: number): string => {
    const line = rows[index - top] ?? "";
    if (!line) return "";
    const indent = Math.max(0, Math.floor((width - visibleWidth(line)) / 2));
    return " ".repeat(indent) + truncateToWidth(line, width);
  });
}
