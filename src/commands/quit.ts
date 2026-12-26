import type { Command, CommandContext } from "./command.ts";

export const quit: Command = {
  name: "quit",
  description: "Exit",
  duringTurn: false,
  acceptsArgument: false,
  execute(context: CommandContext): void {
    context.actions.quit();
  },
};
