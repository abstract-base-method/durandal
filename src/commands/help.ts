import type { Command, CommandContext } from "./command.ts";

export const help: Command = {
  name: "help",
  description: "Show commands and shortcuts",
  duringTurn: false,
  execute(context: CommandContext): void {
    context.showHelp();
  },
};
