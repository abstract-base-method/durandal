import type { Models } from "@earendil-works/pi-ai/models";
import type { ModelRef } from "@earendil-works/pi-durable";
import { setupHint } from "./setup-hint.ts";

export class ModelCatalog {
  private readonly models = new Map<string, ModelRef>();

  static nameOf(model: ModelRef): string {
    return `${model.provider}/${model.modelId}`;
  }

  static async load(models: Models, requested?: string): Promise<ModelCatalog> {
    const provider = requested?.split("/", 1)[0];
    if (
      provider &&
      models.getProvider(provider)?.refreshModels &&
      (await models.checkAuth(provider))
    ) {
      const result = await models.refresh({ providers: [provider], allowNetwork: true });
      const error = result.errors.get(provider);
      if (error) throw error;
    }
    const catalog = new ModelCatalog();
    for (const { provider, id } of await models.getAvailable()) {
      const model = { provider, modelId: id };
      catalog.models.set(ModelCatalog.nameOf(model), model);
    }
    return catalog;
  }

  get names(): string[] {
    return [...this.models.keys()];
  }

  get empty(): boolean {
    return this.models.size === 0;
  }

  has(name: string): boolean {
    return this.models.has(name);
  }

  configuredName(model: ModelRef | undefined): string | undefined {
    if (!model) return;
    const name = ModelCatalog.nameOf(model);
    return this.models.has(name) ? name : undefined;
  }

  select(requested: string): ModelRef;
  select(requested?: string): ModelRef | undefined;
  select(requested?: string): ModelRef | undefined {
    if (requested === undefined)
      return this.models.get("openai/gpt-4.1-mini") ?? this.models.values().next().value;
    const model = this.models.get(requested);
    if (!model)
      throw new Error(
        this.empty ? setupHint : "Model unavailable. Use --list to see configured models.",
      );
    return model;
  }
}
