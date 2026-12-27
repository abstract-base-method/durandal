import { agents } from "./agents.ts";
import { clear } from "./clear.ts";
import { type Command, type CommandContext, commandNames } from "./command.ts";
import { effort } from "./effort.ts";
import { goal } from "./goal.ts";
import { help } from "./help.ts";
import { login } from "./login.ts";
import { model } from "./model.ts";
import { newSession } from "./new.ts";
import { permissions } from "./permissions.ts";
import { quit } from "./quit.ts";
import { skill } from "./skill.ts";
import { theme } from "./theme.ts";

export type { Command, CommandActions, CommandContext, Setting } from "./command.ts";
export { commandNames };

export const commands: readonly Command[] = [
  login,
  model,
  effort,
  permissions,
  theme,
  goal,
  newSession,
  clear,
  agents,
  skill,
  help,
  quit,
];

export interface CommandEntry {
  readonly name: string;
  readonly command: Command;
}

export const commandEntries: readonly CommandEntry[] = commands.flatMap(
  (command: Command): CommandEntry[] =>
    commandNames(command).map((name: string): CommandEntry => ({ name, command })),
);

export function dispatchCommand(context: CommandContext, text: string): void {
  const name = /^\/(\S+)/.exec(text)?.[1];
  const entry = commandEntries.find((item: CommandEntry): boolean => item.name === name);
  if (!entry) {
    context.actions.warn("Unknown command. Use /help for shortcuts.");
    return;
  }
  const { command } = entry;
  if (context.busy && !command.duringTurn) {
    context.edit(text);
    context.actions.warn("That command is unavailable during a turn.");
    return;
  }
  const argument = text.slice(entry.name.length + 1).trim();
  if (argument && !command.argument) {
    context.actions.warn(`/${entry.name} takes no arguments.`);
    return;
  }
  command.execute(context, argument);
}
