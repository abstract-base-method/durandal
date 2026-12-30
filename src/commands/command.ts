import type { Chat, Prompt } from "../chat/session.ts";

export type Setting = "model" | "effort" | "permissions" | "theme";

export interface CommandActions {
  readonly skills: Chat["skills"];
  send(prompt: Prompt): void;
  login(query: string): void;
  newSession(): void;
  reset(): void;
  quit(): void;
  warn(error: unknown): void;
}

export interface CommandContext {
  readonly actions: CommandActions;
  readonly busy: boolean;
  edit(text: string): void;
  settings(kind: Setting, query: string): void;
  showSkills(): void;
  showAgents(): void;
  showTodos(): void;
  showHelp(): void;
}

export interface Command {
  readonly name: string;
  readonly aliases?: readonly string[];
  readonly argument?: `[${string}]` | `<${string}>`;
  readonly shortcut?: string;
  readonly description: string;
  readonly duringTurn: boolean;
  execute(context: CommandContext, argument: string): void;
}

export function commandNames({ name, aliases = [] }: Command): string[] {
  return [name, ...aliases];
}
