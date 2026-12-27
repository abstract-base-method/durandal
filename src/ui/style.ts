import { styleText } from "node:util";
import { replaceControlCharacters, stripTerminalSequences } from "@earendil-works/pi-tui";

const dim = (s: string): string => styleText("gray", s);
const bold = (s: string): string => styleText("bold", s);
const accent = (s: string): string => styleText("cyan", s);

const brand = (s: string): string => styleText("green", s);
const tag = (s: string): string => styleText(["green", "bold", "inverse"], s);
const signal = (s: string): string => styleText("red", s);
const heading = (s: string): string => styleText("blue", s);
const rule = (s: string): string => styleText(["dim", "gray"], s);
const warning = (s: string): string => styleText("yellow", s);

function divider(width: number): string {
  const start = Math.min(width, 10);
  const notch = Math.min(width - start, 3);
  return (
    brand("─".repeat(start)) + signal("─".repeat(notch)) + rule("─".repeat(width - start - notch))
  );
}

function choice(label: string, selected: boolean): string {
  return selected ? `${tag(" ›")} ${bold(label)}` : dim(`   ${label}`);
}

function clean(text: string): string {
  return stripTerminalSequences(text).split("\n").map(replaceControlCharacters).join("\n");
}

function singleLine(text: string): string {
  return clean(text)
    .replace(/\p{Bidi_Control}/gu, "")
    .replace(/\s+/gu, " ")
    .trim();
}

export const style = {
  singleLine,
  accent,
  bold,
  clean,
  dim,
  brand,
  heading,
  signal,
  tag,
  rule,
  warning,
  divider,
  choice,
};
