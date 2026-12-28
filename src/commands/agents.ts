import type { Command, CommandContext } from "./command.ts";

export const agents: Command = {
  name: "agents",
  description: "Browse the agent tree and chats",
  duringTurn: true,
  execute(context: CommandContext): void {
    context.showAgents();
  },
};
