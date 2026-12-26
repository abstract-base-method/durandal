import type { Command, CommandContext } from "./command.ts";

export const help: Command = {
  name: "help",
  description: "Show shortcuts",
  duringTurn: false,
  acceptsArgument: false,
  execute(context: CommandContext): void {
    context.showHelp();
  },
};
