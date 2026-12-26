import {
  type ClassifierContext,
  type ClassifierResult,
  createModels,
  type FauxProviderHandle,
  fauxProvider,
  fauxToolCall,
  type ModelTypeMap,
  type MutableModels,
  type Provider,
  type ProviderClassifier,
  type ToolCall,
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

export function fauxUse(name: string, args: ToolCall["arguments"]): ToolCall {
  return fauxToolCall("use", { calls: [{ name, args }] });
}

export function withClassifier(
  faux: FauxProviderHandle,
  respond: (
    context: ClassifierContext,
    signal?: AbortSignal,
  ) => Promise<ClassifierResult["answers"]>,
): Provider {
  const classifier: ModelTypeMap["classifier"] = {
    ...faux.getModel(),
    type: "classifier",
    api: "test-decision",
    id: "decision",
  };
  const classify: ProviderClassifier["classify"] = async (model, context, options) => ({
    api: model.api,
    provider: model.provider,
    model: model.id,
    timestamp: Date.now(),
    stopReason: "stop",
    answers: await respond(context, options?.signal),
  });
  return {
    ...faux.provider,
    getAllModels: (): (ModelTypeMap["chat"] | ModelTypeMap["classifier"])[] => [
      ...faux.models,
      classifier,
    ],
    classify,
  };
}
