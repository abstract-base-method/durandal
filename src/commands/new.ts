import type { Command, CommandContext } from "./command.ts";

export const newSession: Command = {
  name: "new",
  description: "Start a new session",
  duringTurn: false,
  acceptsArgument: false,
  execute(context: CommandContext): void {
    context.actions.newSession();
  },
};
