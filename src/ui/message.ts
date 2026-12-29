import { styleText } from "node:util";
import { Markdown, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import type { Line, ToolLine } from "../chat/line.ts";
import { style } from "./style.ts";
import { escapeTerminalText } from "./terminal-text.ts";

const { accent, bold, clean, dim } = style;

export function markdown(text: string): Markdown {
  return new Markdown(text, 0, 0, {
    heading: (s: string): string => style.heading(bold(s)),
    bold,
    code: accent,
    codeBlock: (s: string): string => s,
    codeBlockBorder: dim,
    quote: dim,
    quoteBorder: dim,
    hr: dim,
    listBullet: style.brand,
    link: accent,
    linkUrl: dim,
    italic: (s: string): string => styleText("italic", s),
    strikethrough: (s: string): string => styleText("strikethrough", s),
    underline: (s: string): string => styleText("underline", s),
    resolveLink: (href: string): string | undefined =>
      /^https?:\/\//i.test(href) ? href : undefined,
  });
}

export function message(line: Exclude<Line, ToolLine>): (width: number) => string[] {
  const { role, text } = line;
  if (line.role === "developer" || line.role === "service") {
    const agent = line.agent === "root" ? "" : `${line.agent} · `;
    const text = line.role === "developer" ? `durandal informed by ${line.path}` : line.text;
    const note = escapeTerminalText(`${agent}${text}`);
    return (width: number): string[] =>
      wrapTextWithAnsi(note, width).map((row: string): string => dim(`   ${row}`));
  }
  if (line.role === "agent") {
    const heading = `${line.mode} · ${line.from} → ${line.recipients.join(", ") || "no active peers"}`;
    return (width: number): string[] => [
      ...wrapTextWithAnsi(clean(heading), width).map((row: string): string => accent(`   ${row}`)),
      ...wrapTextWithAnsi(clean(text), width).map((row: string): string => `   ${row}`),
    ];
  }
  const value = clean(text);
  const response = role === "assistant" ? markdown(value) : undefined;
  return (width: number): string[] => {
    const rows = response?.render(width) ?? wrapTextWithAnsi(value, width);
    const marker = response ? style.brand("•") : accent(bold("›"));
    return rows.map(
      (row: string, i: number): string =>
        ` ${i === 0 ? marker : " "} ${response ? row : bold(row)}`,
    );
  };
}
