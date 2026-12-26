import { style } from "./style.ts";

const commands = [
  {
    name: "login",
    acceptsArgument: true,
    description: "Connect a provider or subscription",
    duringTurn: false,
  },
  { name: "model", acceptsArgument: true, description: "Switch model · Ctrl+M", duringTurn: true },
  {
    name: "effort",
    acceptsArgument: true,
    description: "Set reasoning effort · Ctrl+T",
    duringTurn: true,
  },
  {
    name: "permissions",
    acceptsArgument: true,
    description: "Change session tool permissions",
    duringTurn: true,
  },
  {
    name: "goal",
    acceptsArgument: true,
    description: "Work on a request until reviewed as complete",
    duringTurn: true,
  },
  {
    name: "new",
    acceptsArgument: false,
    description: "Start a new session",
    duringTurn: false,
  },
  {
    name: "clear",
    acceptsArgument: false,
    description: "Reset the active context",
    duringTurn: false,
  },
  {
    name: "agents",
    acceptsArgument: false,
    description: "Browse the agent tree and chats",
    duringTurn: true,
  },
  { name: "help", acceptsArgument: false, description: "Show shortcuts", duringTurn: false },
  { name: "quit", acceptsArgument: false, description: "Exit", duringTurn: false },
] as const;

type Command = (typeof commands)[number];

export function parseCommand(text: string): { command: Command; argument: string } | undefined {
  const name = text.slice(1).split(/\s/, 1)[0];
  const command = commands.find((item: Command): boolean => item.name === name);
  if (!command) return;
  return { command, argument: text.slice(command.name.length + 1).trim() };
}

export class Commands {
  private index = 0;
  private matches: readonly Command[] = [];

  filter(text: string, busy: boolean = false): void {
    this.index = 0;
    this.matches = text.startsWith("/")
      ? commands.filter(
          ({ name, duringTurn }: Command): boolean =>
            (!busy || duringTurn) && name.startsWith(text.slice(1)),
        )
      : [];
  }

  get selected(): string | undefined {
    const command = this.matches[this.index];
    return command && `/${command.name}`;
  }

  move(direction: 1 | -1): void {
    const count = this.matches.length;
    if (count) this.index = (this.index + direction + count) % count;
  }

  render(limit: number, help: boolean): string[] {
    const choices = help ? commands : this.matches;
    const start = help ? 0 : Math.max(0, this.index - limit + 1);
    return choices
      .slice(start, start + limit)
      .map(({ name, description }: Command, index: number): string => {
        const label = `/${name}`.padEnd(14) + description;
        return !help && index + start === this.index
          ? style.accent(` › ${label}`)
          : style.dim(`   ${label}`);
      });
  }
}
