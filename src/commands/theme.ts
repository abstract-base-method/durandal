import type { Command, CommandContext } from "./command.ts";

export const theme: Command = {
  name: "theme",
  argument: "[name]",
  description: "Choose and save a project theme",
  duringTurn: true,
  execute(context: CommandContext, argument: string): void {
    context.settings("theme", argument);
  },
};
