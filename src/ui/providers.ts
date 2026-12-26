import type { Models } from "@earendil-works/pi-ai/models";

export interface Providers extends Pick<Models, "getProviders" | "getProvider" | "login"> {
  hasConfiguredAuth(providerId: string): boolean;
  isUsingOAuth(providerId: string): boolean;
}
