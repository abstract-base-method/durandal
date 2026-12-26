import type { AuthEvent, AuthPrompt } from "@earendil-works/pi-ai";
import { initTheme, LoginDialogComponent, SettingsManager } from "@earendil-works/pi-coding-agent";
import type { TuiAltScreen } from "@earendil-works/pi-tui";
import { chooseProvider } from "./choose-provider.ts";
import { promptUser } from "./prompt-user.ts";
import type { Providers } from "./providers.ts";

function notify(dialog: LoginDialogComponent, event: AuthEvent): void {
  switch (event.type) {
    case "auth_url":
      dialog.showAuth(event.url, event.instructions);
      break;
    case "device_code":
      dialog.showDeviceCode(event);
      dialog.showWaiting("Waiting for authentication…");
      break;
    case "info":
      dialog.showInfo(event.message, event.links);
      break;
    case "progress":
      dialog.showProgress(event.message);
      break;
  }
}

export async function login(
  tui: TuiAltScreen,
  models: Providers,
  query: string,
): Promise<string | undefined> {
  initTheme();
  const method = await chooseProvider(tui, models, query);
  if (!method) return;
  const { id, type } = method;
  const provider = models.getProvider(id);
  const title = type === "oauth" ? provider?.auth.oauth?.loginLabel : undefined;
  const dialog = new LoginDialogComponent(tui, id, (): void => {}, provider?.name, title);
  const overlay = tui.showOverlay(dialog, { width: "100%" });
  let settings: SettingsManager | undefined;
  try {
    await models.login(
      id,
      type,
      {
        signal: dialog.signal,
        prompt: (prompt: AuthPrompt): Promise<string> => promptUser(tui, dialog, prompt),
        notify: (event: AuthEvent): void => notify(dialog, event),
      },
      {
        getDeviceId: (): string => {
          settings ??= SettingsManager.create(process.cwd());
          return settings.getOrCreateDeviceId();
        },
      },
    );
    return id;
  } catch (error) {
    if (dialog.signal.aborted) return;
    throw error;
  } finally {
    overlay.hide();
    await settings?.flush();
  }
}
