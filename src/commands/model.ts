import type { Command, CommandContext } from "./command.ts";

export const model: Command = {
  name: "model",
  argument: "[query]",
  shortcut: "Ctrl+M",
  description: "Switch model for the next turn",
  duringTurn: true,
  execute(context: CommandContext, argument: string): void {
    context.settings("model", argument);
  },
};
