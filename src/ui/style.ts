import { styleText } from "node:util";
import { replaceControlCharacters, stripTerminalSequences } from "@earendil-works/pi-tui";

const dim = (s: string): string => styleText("gray", s);
const bold = (s: string): string => styleText("bold", s);
const accent = (s: string): string => styleText("cyan", s);

const brand = (s: string): string => styleText("magenta", s);
const heading = (s: string): string => styleText("blue", s);
const success = (s: string): string => styleText("green", s);
const error = (s: string): string => styleText("red", s);
const rule = (s: string): string => styleText("dim", s);
const warning = (s: string): string => styleText("yellow", s);

function clean(text: string): string {
  return stripTerminalSequences(text).split("\n").map(replaceControlCharacters).join("\n");
}
export const style = { accent, bold, clean, dim, brand, heading, success, error, rule, warning };
