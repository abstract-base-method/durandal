import type { Command, CommandContext } from "./command.ts";

export const goal: Command = {
  name: "goal",
  description: "Work on a request until reviewed as complete",
  duringTurn: true,
  acceptsArgument: true,
  execute(context: CommandContext, argument: string): void {
    if (argument) context.actions.send({ kind: "goal", text: argument });
    else context.edit("/goal ");
  },
};
