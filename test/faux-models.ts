import {
  createModels,
  type FauxProviderHandle,
  fauxProvider,
  type MutableModels,
} from "@earendil-works/pi-ai";

export function fauxModels(options: Parameters<typeof fauxProvider>[0] = {}): {
  models: MutableModels;
  faux: FauxProviderHandle;
} {
  const models = createModels();
  const faux = fauxProvider({ tokensPerSecond: 100000, ...options });
  models.setProvider(faux.provider);
  return { models, faux };
}
