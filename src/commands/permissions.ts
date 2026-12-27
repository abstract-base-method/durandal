import type { Command, CommandContext } from "./command.ts";

export const permissions: Command = {
  name: "permissions",
  argument: "[mode]",
  description: "Change session tool permissions",
  duringTurn: true,
  execute(context: CommandContext, argument: string): void {
    context.settings("permissions", argument);
  },
};
