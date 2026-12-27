import type { Command, CommandContext } from "./command.ts";

export const login: Command = {
  name: "login",
  argument: "[query]",
  description: "Connect a provider or subscription",
  duringTurn: false,
  execute(context: CommandContext, argument: string): void {
    context.actions.login(argument);
  },
};
