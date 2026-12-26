import type { Command, CommandContext } from "./command.ts";

export const model: Command = {
  name: "model",
  description: "Switch model · Ctrl+M",
  duringTurn: true,
  acceptsArgument: true,
  execute(context: CommandContext, argument: string): void {
    context.settings("model", argument);
  },
};
