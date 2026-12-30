import { type Command, type CommandContext, commandNames, type Setting } from "./command.ts";
import { goal } from "./goal.ts";
import { skill } from "./skill.ts";

export type { Command, CommandActions, CommandContext, Setting } from "./command.ts";
export { commandNames };

function setting(
  name: Setting,
  argument: `[${string}]` | `<${string}>`,
  description: string,
  shortcut?: string,
): Command {
  return {
    name,
    argument,
    description,
    duringTurn: true,
    ...(shortcut === undefined ? {} : { shortcut }),
    execute(context: CommandContext, value: string): void {
      context.settings(name, value);
    },
  };
}

export const commands: readonly Command[] = [
  {
    name: "login",
    argument: "[query]",
    description: "Connect a provider or subscription",
    duringTurn: false,
    execute(context: CommandContext, argument: string): void {
      context.actions.login(argument);
    },
  },
  setting("model", "[query]", "Switch model for the next turn", "Ctrl+M"),
  setting("effort", "[level]", "Set reasoning effort", "Ctrl+T"),
  setting("permissions", "[mode]", "Change session tool permissions"),
  setting("theme", "[name]", "Choose and save a project theme"),
  goal,
  {
    name: "new",
    description: "Start a new session",
    duringTurn: false,
    execute(context: CommandContext): void {
      context.actions.newSession();
    },
  },
  {
    name: "clear",
    description: "Reset the active context",
    duringTurn: false,
    execute(context: CommandContext): void {
      context.actions.reset();
    },
  },
  {
    name: "agents",
    aliases: ["subagents"],
    description: "Browse the agent tree and chats",
    duringTurn: true,
    execute(context: CommandContext): void {
      context.showAgents();
    },
  },
  {
    name: "todo",
    description: "Browse the task tree and workers",
    duringTurn: true,
    execute(context: CommandContext): void {
      context.showTodos();
    },
  },
  skill,
  {
    name: "help",
    description: "Show commands and shortcuts",
    duringTurn: false,
    execute(context: CommandContext): void {
      context.showHelp();
    },
  },
  {
    name: "quit",
    aliases: ["exit"],
    description: "Exit",
    duringTurn: false,
    execute(context: CommandContext): void {
      context.actions.quit();
    },
  },
];

export interface CommandEntry {
  readonly name: string;
  readonly command: Command;
}

export const commandEntries: readonly CommandEntry[] = commands.flatMap(
  (command: Command): CommandEntry[] =>
    commandNames(command).map((name: string): CommandEntry => ({ name, command })),
);

export function dispatchCommand(context: CommandContext, text: string): void {
  const name = /^\/(\S+)/.exec(text)?.[1];
  const entry = commandEntries.find((item: CommandEntry): boolean => item.name === name);
  if (!entry) {
    context.actions.warn("Unknown command. Use /help for shortcuts.");
    return;
  }
  const { command } = entry;
  if (context.busy && !command.duringTurn) {
    context.edit(text);
    context.actions.warn("That command is unavailable during a turn.");
    return;
  }
  const argument = text.slice(entry.name.length + 1).trim();
  if (argument && !command.argument) {
    context.actions.warn(`/${entry.name} takes no arguments.`);
    return;
  }
  command.execute(context, argument);
}
