import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { style } from "../style.ts";
import { emblem } from "./emblem.ts";

function timeline(width: number, progress: number, ready: boolean): string {
  const waiting = !ready && progress >= 1;
  const phase = waiting ? "TOOLS" : ready && progress >= 0.88 ? "READY" : "BOOT";
  const label = style.tag(` ${phase.padEnd(5)} `);
  const hint = style.dim(waiting ? "Initializing tools" : "Esc skip");
  const suffix = width >= 16 + visibleWidth(hint) ? `  ${hint}` : "";
  const length = width - visibleWidth(label + suffix) - 2;
  // This line measures animation time only. Initialization can outlast it.
  const filled = waiting ? 0 : Math.floor(Math.min(1, progress) * length);
  const track = style.brand("━".repeat(filled)) + style.rule("─".repeat(length - filled));
  return `${label}  ${track}${suffix}`;
}

export function launchFrame(
  width: number,
  height: number,
  progress: number,
  ready: boolean = true,
): string[] {
  const time = Math.max(0, progress);
  const columns = Math.min(112, width >= 40 ? width - 8 : width);
  const rows = Math.min(30, height >= 14 ? height - 4 : height);
  const hasTrack = rows >= 4 && columns >= 12;
  const artHeight = rows - (hasTrack ? 4 : 2);
  const art = artHeight >= 4 && columns >= 12 ? emblem(columns, artHeight, time) : [];
  if (art.length) art.push("");
  const name = columns >= 15 ? "D U R A N D A L" : "DURANDAL";
  const indent = " ".repeat(Math.max(0, Math.floor((columns - name.length) / 2)));
  art.push(indent + style.bold(truncateToWidth(name, columns, "")));
  if (hasTrack) art.push("", timeline(columns, time, ready));
  const top = Math.floor((height - art.length) / 2);
  const left = " ".repeat(Math.floor((width - columns) / 2));
  return Array.from({ length: height }, (_: unknown, i: number): string => {
    const line = art[i - top];
    return line ? left + line : "";
  });
}
