import type { Chat, Prompt } from "../chat/session.ts";
import { setupHint } from "../chat/setup-hint.ts";
import { parseCommand } from "./commands.ts";
import type { Setting } from "./picker.ts";
import type { Screen } from "./screen.ts";

export interface Actions {
  readonly catalog: readonly string[];
  readonly efforts: readonly string[];
  readonly modes: readonly string[];
  choose(kind: Setting, value: string): void;
  send(prompt: Prompt): void;
  login(query: string): void;
  newSession(): void;
  reset(): void;
  agents: Chat["agents"];
  abort(): void;
  quit(): void;
  warn(error: unknown): void;
}

export function settings(
  screen: Screen,
  actions: Actions,
  kind: Setting,
  query: string = "",
): void {
  if (kind !== "model" && query) {
    actions.choose(kind, query);
    return;
  }
  const values =
    kind === "model" ? actions.catalog : kind === "effort" ? actions.efforts : actions.modes;
  if (!values.length)
    actions.warn(kind === "model" ? setupHint : "Choose a model with /model first.");
  else screen.showPicker(kind, values, query);
}

export function submit(screen: Screen, actions: Actions, text: string): void {
  screen.help = false;
  if (!text || screen.picker) return;
  if (!text.startsWith("/")) {
    actions.send({ kind: "message", text });
    return;
  }
  const parsed = parseCommand(text);
  if (!parsed) {
    actions.warn("Unknown command. Use /help for shortcuts.");
    return;
  }
  const { command, argument } = parsed;
  const { editor } = screen.composer;
  if (screen.turn && !command.duringTurn) {
    editor.setText(text);
    actions.warn("That command is unavailable during a turn.");
    return;
  }
  if (argument && !command.acceptsArgument) {
    actions.warn(`/${command.name} takes no arguments.`);
    return;
  }
  switch (command.name) {
    case "login":
      actions.login(argument);
      break;
    case "goal":
      if (argument) actions.send({ kind: "goal", text: argument });
      else editor.setText("/goal ");
      break;
    case "model":
    case "effort":
    case "permissions":
      settings(screen, actions, command.name, argument);
      break;
    case "agents":
      screen.showAgents(actions.agents, actions.warn);
      break;
    case "quit":
      actions.quit();
      break;
    case "help":
      screen.help = true;
      break;
    case "new":
      actions.newSession();
      break;
    case "clear":
      actions.reset();
      break;
  }
}
