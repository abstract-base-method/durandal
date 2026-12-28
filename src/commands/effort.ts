import type { Command, CommandContext } from "./command.ts";

export const effort: Command = {
  name: "effort",
  argument: "[level]",
  shortcut: "Ctrl+T",
  description: "Set reasoning effort",
  duringTurn: true,
  execute(context: CommandContext, argument: string): void {
    context.settings("effort", argument);
  },
};
