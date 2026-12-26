import type { AuthType } from "@earendil-works/pi-ai";
import { OAuthSelectorComponent } from "@earendil-works/pi-coding-agent";
import type { TuiAltScreen } from "@earendil-works/pi-tui";
import type { Providers } from "./providers.ts";

type Method = { id: string; type: AuthType };

export async function chooseProvider(
  tui: TuiAltScreen,
  models: Providers,
  query: string,
): Promise<Method | undefined> {
  const options: ConstructorParameters<typeof OAuthSelectorComponent>[1] = [];
  for (const { id, name, auth } of models.getProviders()) {
    const status = models.hasConfiguredAuth(id)
      ? {
          status: {
            kind: "configured",
            type: models.isUsingOAuth(id) ? "oauth" : "api_key",
          } as const,
        }
      : {};
    if (auth.oauth)
      options.push({
        id,
        name,
        authType: "oauth",
        method: auth.oauth,
        ...status,
        subscription: auth.oauth.isSubscription === true,
      });
    if (auth.apiKey?.login)
      options.push({ id, name, authType: "api_key", method: auth.apiKey, ...status });
  }
  const choice = Promise.withResolvers<Method | undefined>();
  const selector = new OAuthSelectorComponent(
    "login",
    options,
    (id: string, type: AuthType): void => choice.resolve({ id, type }),
    (): void => choice.resolve(undefined),
    query,
    tui,
  );
  const overlay = tui.showOverlay(selector, { width: "100%" });
  try {
    return await choice.promise;
  } finally {
    overlay.hide();
    selector.dispose();
  }
}
