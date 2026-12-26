import type { Command, CommandContext } from "./command.ts";

export const clear: Command = {
  name: "clear",
  description: "Reset the active context",
  duringTurn: false,
  acceptsArgument: false,
  execute(context: CommandContext): void {
    context.actions.reset();
  },
};
