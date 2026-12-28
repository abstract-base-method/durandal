import type { Command, CommandContext } from "./command.ts";

export const quit: Command = {
  name: "quit",
  aliases: ["exit"],
  description: "Exit",
  duringTurn: false,
  execute(context: CommandContext): void {
    context.actions.quit();
  },
};
