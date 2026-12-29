import { chatHelp, type HelpEntry, helpRows } from "../ui/help.ts";
import { command } from "./command.ts";
import { type Flag, flags } from "./flags.ts";

export function help(): string {
  const optional: string[] = [];
  const standalone: string[] = [];
  const options: HelpEntry[] = [];
  for (const [name, flag] of Object.entries<Flag>(flags)) {
    let usage = `--${name}`;
    let description = flag.description;
    if (flag.type === "string") {
      usage += ` ${flag.argument}`;
      if (flag.multiple) description += " (repeatable)";
    } else if (flag.fallback !== undefined) {
      usage += `, --no-${name}`;
      description += ` (default ${flag.fallback ? "on" : "off"})`;
    }
    if (flag.synopsis === "optional") optional.push(`[${usage}]`);
    if (flag.synopsis === "standalone") standalone.push(`${command} ${usage}`);
    if (flag.short) usage = `-${flag.short}, ${usage}`;
    options.push({ usage, description, details: flag.details ?? [] });
  }

  return `Durandal

${[command, ...optional].join(" ")}
${standalone.join("\n")}
${command} clean
  Stop Durandal's shared SearXNG container.

Configuration (later settings override earlier ones)
  Project theme saved by /theme
  $XDG_CONFIG_HOME/durandal/durandal.toml
    Defaults to ~/.config/durandal/durandal.toml
  ./durandal.toml (with --trust-project)
  DURANDAL_CONFIG (file path or inline JSON object)
  DURANDAL_THEME, then command-line flags

Options
${helpRows(options).join("\n")}

Chat commands and shortcuts
${chatHelp().join("\n")}`;
}
