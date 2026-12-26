import { agents } from "./agents.ts";
import { clear } from "./clear.ts";
import type { Command, CommandContext } from "./command.ts";
import { effort } from "./effort.ts";
import { goal } from "./goal.ts";
import { help } from "./help.ts";
import { login } from "./login.ts";
import { model } from "./model.ts";
import { newSession } from "./new.ts";
import { permissions } from "./permissions.ts";
import { quit } from "./quit.ts";

export type { Command, CommandActions, CommandContext, Setting } from "./command.ts";

export const commands: readonly Command[] = [
  login,
  model,
  effort,
  permissions,
  goal,
  newSession,
  clear,
  agents,
  help,
  quit,
];

export function dispatchCommand(context: CommandContext, text: string): void {
  const name = /^\/(\S+)/.exec(text)?.[1];
  const command = commands.find((item: Command): boolean => item.name === name);
  if (!command) {
    context.actions.warn("Unknown command. Use /help for shortcuts.");
    return;
  }
  if (context.busy && !command.duringTurn) {
    context.edit(text);
    context.actions.warn("That command is unavailable during a turn.");
    return;
  }
  const argument = text.slice(command.name.length + 1).trim();
  if (argument && !command.acceptsArgument) {
    context.actions.warn(`/${command.name} takes no arguments.`);
    return;
  }
  command.execute(context, argument);
}
