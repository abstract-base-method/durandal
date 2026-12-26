import type { Command, CommandContext } from "./command.ts";

export const permissions: Command = {
  name: "permissions",
  description: "Change session tool permissions",
  duringTurn: true,
  acceptsArgument: true,
  execute(context: CommandContext, argument: string): void {
    context.settings("permissions", argument);
  },
};
