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
import type { ThemeOptions } from "./theme/themes.ts";
import { createTurnQueue } from "./turn-queue.ts";

interface DisplayOptions extends ThemeOptions {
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
      await runChat(tui, chat, models, options, options.notifications && TERM !== "dumb");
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
  options: ThemeOptions,
  notifications: boolean = true,
): Promise<void> {
  using screen = new Screen(tui, chat.session, chat.permissions.mode);
  screen.theme = options.themeName;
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

  let displayedTheme = options.themeName;
  function displayTheme(name: string | undefined): void {
    const theme = name ?? screen.theme;
    if (!theme || theme === displayedTheme) return;
    displayedTheme = theme;
    tui.setPalette(options.themes.get(theme));
    updatePanel();
    tui.requestRender();
  }

  function updatePanel(): void {
    screen.composer.shade = tui.panel;
    const { NO_COLOR } = process.env;
    if (tui.panel || NO_COLOR) return;
    tui
      .queryTerminalColors({ timeoutMs: 200 })
      .then((colors: TerminalColors): void => {
        if (tui.panel) return;
        screen.composer.setColors(colors);
        tui.requestRender();
      })
      .catch(screen.warn);
  }

  async function changeSetting(kind: Setting, value: string): Promise<void> {
    let notice = "";
    switch (kind) {
      case "model":
        await chat.selectModel(value);
        if (!screen.model) turns.refreshTitle();
        break;
      case "effort":
        await chat.setEffort(value);
        break;
      case "theme":
        if (!options.themes.has(value))
          throw new Error("Unknown theme. Use /theme to see available themes.");
        chat.rememberTheme(value);
        screen.theme = value;
        displayTheme(value);
        if (options.configuredTheme && options.configuredTheme !== value)
          notice = `Saved ${value}. Configured theme ${options.configuredTheme} takes precedence at startup.`;
        break;
      case "permissions":
        chat.permissions.setMode(value);
        if (chat.permissions.usesDecisionModel && !chat.decisionModel)
          await chat.decisionSelection.ensure();
        break;
    }
    screen.notice = notice;
    screen.syncSettings(chat);
  }

  using status = new TerminalStatus(tui.terminal, notifications);
  using bindings = new DisposableStack();
  bindings.defer(bindDialogs(tui, chat, status));
  await chat.decisionSelection.ensure();
  const turns = await createTurnQueue(tui, screen, chat, status, exit.reject);
  bindings.defer(turns.close);
  const unbindInput = bindInput(tui, screen, {
    themes: [...options.themes.keys()],
    previewTheme: displayTheme,
    get skills(): Chat["skills"] {
      return chat.skills;
    },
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
  updatePanel();
  await exit.promise;
}
