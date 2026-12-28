import type { Command, CommandContext } from "./command.ts";

export const goal: Command = {
  name: "goal",
  argument: "<request>",
  description: "Work on a request until reviewed as complete",
  duringTurn: true,
  execute(context: CommandContext, argument: string): void {
    if (argument) context.actions.send({ kind: "goal", text: argument });
    else context.edit("/goal ");
  },
};
