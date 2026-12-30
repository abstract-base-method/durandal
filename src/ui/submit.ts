import type { Chat } from "../chat/session.ts";
import { setupHint } from "../chat/setup-hint.ts";
import { type CommandActions, dispatchCommand, type Setting } from "../commands/index.ts";
import type { Screen } from "./screen.ts";
import { skillPicker } from "./skill-completion.ts";

export interface Actions extends CommandActions {
  readonly catalog: readonly string[];
  readonly efforts: readonly string[];
  readonly modes: readonly string[];
  readonly themes: readonly string[];
  previewTheme(name: string | undefined): void;
  choose(kind: Setting, value: string): void;
  agents: Chat["agents"];
  abort(): void;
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
  const values = {
    model: actions.catalog,
    effort: actions.efforts,
    permissions: actions.modes,
    theme: actions.themes,
  }[kind];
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
  dispatchCommand(
    {
      actions,
      busy: Boolean(screen.turn),
      edit(value: string): void {
        screen.composer.editor.setText(value);
      },
      settings(kind: Setting, query: string): void {
        settings(screen, actions, kind, query);
      },
      showSkills(): void {
        screen.picker = skillPicker(actions.skills, "picker");
      },
      showTodos(): void {
        screen.clearInput();
        screen.todos.show();
      },
      showAgents(): void {
        screen.showAgents(actions.agents, actions.warn);
      },
      showHelp(): void {
        screen.help = true;
      },
    },
    text,
  );
}
