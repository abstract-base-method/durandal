import { ProcessTerminal, type TerminalColors } from "@earendil-works/pi-tui";
import { type AgentView, type Chat, DecisionModelError } from "../chat/session.ts";
import type { Setting } from "../commands/index.ts";
import { bindDialogs } from "./bind-dialogs.ts";
import { bindInput } from "./bind-input.ts";
import { playLaunch } from "./launch/play.ts";
import { login } from "./login.ts";
import type { Providers } from "./providers.ts";
import { Screen } from "./screen.ts";
import { TerminalStatus } from "./terminal-status.ts";
import type { Palette } from "./theme/palette.ts";
import { ThemedTui } from "./theme/themed-tui.ts";
import { createTurnQueue } from "./turn-queue.ts";

interface DisplayOptions {
  theme: Palette | undefined;
  launchLogo: boolean;
  notifications: boolean;
}

export async function runTerminal(
  open: (signal: AbortSignal) => Promise<Chat>,
  models: Providers,
  options: DisplayOptions,
): Promise<string | undefined> {
  const tui = new ThemedTui(new ProcessTerminal(), options.theme);
  let chat: Chat | undefined;
  tui.start();
  try {
    const start = async (signal: AbortSignal): Promise<void> => {
      chat = await open(signal);
    };
    const { TERM } = process.env;
    if ((await playLaunch(tui, start, options.launchLogo)) === "continue" && chat)
      await runChat(tui, chat, models, options.notifications && TERM !== "dumb");
    return chat?.savedSession;
  } finally {
    tui.stop({ preserveScreen: true });
    await chat?.close();
  }
}

export async function runChat(
  tui: ThemedTui,
  chat: Chat,
  models: Providers,
  notifications: boolean = true,
): Promise<void> {
  const screen = new Screen(tui, chat.session, chat.permissions.mode);
  screen.composer.shade = tui.panel;
  const exit = Promise.withResolvers<void>();
  function settingFailed(error: unknown): void {
    if (error instanceof DecisionModelError) exit.reject(error);
    else screen.warn(error);
  }

  async function connect(query: string): Promise<void> {
    const provider = await login(tui, models, query);
    if (!provider) return;
    await chat.refreshModels();
    screen.syncSettings(chat);
    screen.notice = "Connected. Use /model to choose a model.";
    if (chat.catalog.some((name: string): boolean => name.startsWith(`${provider}/`)))
      screen.showPicker("model", chat.catalog, `${provider}/`);
  }

  async function changeSetting(kind: Setting, value: string): Promise<void> {
    switch (kind) {
      case "model":
        await chat.selectModel(value);
        if (!screen.model) turns.refreshTitle();
        break;
      case "effort":
        await chat.setEffort(value);
        break;
      case "permissions":
        chat.permissions.setMode(value);
        if (value === "intelligent" && !chat.decisionModel) await chat.decisionSelection.ensure();
        break;
    }
    screen.notice = "";
    screen.syncSettings(chat);
  }

  using status = new TerminalStatus(tui.terminal, notifications);
  using bindings = new DisposableStack();
  bindings.defer(bindDialogs(tui, chat, status));
  await chat.decisionSelection.ensure();
  const turns = await createTurnQueue(tui, screen, chat, status, exit.reject);
  bindings.defer(turns.close);
  const unbindInput = bindInput(tui, screen, {
    get efforts(): readonly string[] {
      return chat.efforts;
    },
    get modes(): readonly string[] {
      return chat.permissions.modes;
    },
    get catalog(): readonly string[] {
      return chat.catalog;
    },
    choose(kind: Setting, value: string): void {
      changeSetting(kind, value).catch(settingFailed);
    },
    login(query: string): void {
      connect(query).catch(settingFailed);
    },
    agents: (selected: string): Promise<AgentView> => chat.agents(selected),
    quit: (): void => exit.resolve(),
    warn: screen.warn,
    abort: turns.abort,
    newSession: turns.newSession,
    reset: turns.reset,
    send: turns.send,
  });
  bindings.defer(unbindInput);
  if (!tui.panel) {
    tui
      .queryTerminalColors({ timeoutMs: 200 })
      .then((colors: TerminalColors): void => {
        screen.composer.setColors(colors);
        tui.requestRender();
      })
      .catch(screen.warn);
  }
  await exit.promise;
}
