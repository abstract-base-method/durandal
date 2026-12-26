import type { Command, CommandContext } from "./command.ts";

export const effort: Command = {
  name: "effort",
  description: "Set reasoning effort · Ctrl+T",
  duringTurn: true,
  acceptsArgument: true,
  execute(context: CommandContext, argument: string): void {
    context.settings("effort", argument);
  },
};
