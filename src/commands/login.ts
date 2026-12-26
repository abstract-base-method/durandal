import type { Command, CommandContext } from "./command.ts";

export const login: Command = {
  name: "login",
  description: "Connect a provider or subscription",
  duringTurn: false,
  acceptsArgument: true,
  execute(context: CommandContext, argument: string): void {
    context.actions.login(argument);
  },
};
