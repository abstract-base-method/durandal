import { wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { type Command, commandNames, commands } from "../commands/index.ts";

export interface HelpEntry {
  readonly usage: string;
  readonly description: string;
  readonly details?: readonly string[];
}

export function helpRows(entries: readonly HelpEntry[]): string[] {
  const column = Math.max(0, ...entries.map((entry: HelpEntry): number => entry.usage.length)) + 2;
  return entries.flatMap(({ usage, description, details = [] }: HelpEntry): string[] => [
    usage.padEnd(column) + description,
    ...details.flatMap((detail: string): string[] =>
      wrapTextWithAnsi(detail, 78).map((line: string): string => `  ${line}`),
    ),
  ]);
}

export function commandDescription({ description, shortcut }: Command): string {
  return shortcut ? `${description} · ${shortcut}` : description;
}

export function chatHelp(): string[] {
  const entries = commands.map((command: Command): HelpEntry => {
    const names = commandNames(command)
      .map((name: string): string => `/${name}`)
      .join(", ");
    return {
      usage: command.argument ? `${names} ${command.argument}` : names,
      description: commandDescription(command),
    };
  });
  return helpRows([
    ...entries,
    { usage: "Ctrl+O", description: "Inspect tools" },
    { usage: "Ctrl+G", description: "Edit the prompt in $EDITOR" },
    { usage: "Shift/Option+Enter", description: "Insert a newline" },
  ]);
}
