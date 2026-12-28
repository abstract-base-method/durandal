import { basename } from "node:path";
import { truncateToWidth } from "@earendil-works/pi-tui";
import { style } from "./style.ts";

const { accent, bold, clean, dim } = style;

export function workspace(width: number, cwd: string, hasModel: boolean): string[] {
  const name = clean(basename(cwd) || cwd).replace(/[\p{Bidi_Control}\n]/gu, "");
  const rows = [
    dim("WORKSPACE  ") + bold(truncateToWidth(name, 22, "…")),
    "",
    hasModel ? `${accent("/goal    ")}Set a goal` : `${accent("/login   ")}Connect a provider`,
    hasModel ? `${accent("/agents  ")}Browse agent chats` : `${accent("/model   ")}Select a model`,
    `${accent("/help    ")}Commands and shortcuts`,
  ];
  const left = " ".repeat(Math.max(0, Math.floor((width - 33) / 2)));
  return rows.map((row: string): string => left + row);
}
