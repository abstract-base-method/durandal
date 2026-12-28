import { Parser } from "htmlparser2";
import type { Allows } from "../domains.ts";
import { httpUrl } from "../http.ts";

const skip = new Set(["script", "style", "template", "svg", "noscript"]);
const blocks = new Set([
  "br",
  "div",
  "p",
  "pre",
  "li",
  "tr",
  "td",
  "th",
  "section",
  "article",
  "title",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
]);

export function pageText(source: string, url: URL, allows: Allows): string {
  let hidden = 0;
  let link: string | undefined;
  let output = "";
  const parser = new Parser({
    onopentag(name: string, { href }: Record<string, string>): void {
      if (skip.has(name)) hidden++;
      if (hidden) return;
      if (blocks.has(name)) output += "\n";
      if (name === "a" && href) {
        const target = httpUrl(href, url);
        if (target && allows(target)) link = target.href;
      }
    },
    ontext(text: string): void {
      if (!hidden) output += text;
    },
    onclosetag(name: string): void {
      if (skip.has(name)) hidden--;
      if (hidden) return;
      if (name === "a" && link) {
        output += ` (${link})`;
        link = undefined;
      }
      if (blocks.has(name)) output += "\n";
      // Resolving many short relative links can greatly expand a small document.
      if (output.length > 2 * 1024 * 1024) parser.pause();
    },
  });
  parser.end(source);
  return output
    .replace(/[^\S\n]+/g, " ")
    .replace(/(?: ?\n)+ ?/g, "\n")
    .trim();
}
