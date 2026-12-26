import type { Command, CommandContext } from "./command.ts";

export const agents: Command = {
  name: "agents",
  description: "Browse the agent tree and chats",
  duringTurn: true,
  acceptsArgument: false,
  execute(context: CommandContext): void {
    context.showAgents();
  },
};
