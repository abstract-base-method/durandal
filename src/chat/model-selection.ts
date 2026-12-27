import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import type { ModelThinkingLevel } from "@earendil-works/pi-ai";
import {
  clampThinkingLevel,
  getSupportedThinkingLevels,
  type Models,
} from "@earendil-works/pi-ai/models";
import type { Agent, Conversation, ModelRef } from "@earendil-works/pi-durable";
import { ModelCatalog } from "./catalog.ts";
import type { DecisionModel } from "./decision-model.ts";
import type { ChatOptions } from "./options.ts";
import type { Chat } from "./session.ts";
import type { SessionStore } from "./session-store.ts";

interface Choice {
  model: ModelRef;
  thinkingLevel: ModelThinkingLevel;
}

export class ModelSelection {
  private readonly models: Models;
  private readonly decision: DecisionModel;
  private readonly store: SessionStore | undefined;
  private pending: Choice | undefined;
  private catalog: ModelCatalog;
  current: Choice | undefined;

  private constructor(
    models: Models,
    catalog: ModelCatalog,
    decision: DecisionModel,
    store?: SessionStore,
  ) {
    this.models = models;
    this.decision = decision;
    this.catalog = catalog;
    this.store = store;
  }

  static async load(
    models: Models,
    decision: DecisionModel,
    options: ChatOptions,
    saved: Agent | undefined,
    store: SessionStore | undefined,
  ): Promise<ModelSelection> {
    const savedName = saved?.model && ModelCatalog.nameOf(saved.model);
    if (savedName && options.model && options.model !== savedName)
      throw new Error("Session model mismatch. Omit --model or choose another session.");
    const recent = savedName ? undefined : store?.preference();
    const explicit = options.model ?? savedName;
    const initial = explicit ?? recent?.name ?? options.defaultModel;
    let catalog: ModelCatalog;
    try {
      catalog = await ModelCatalog.load(models, initial);
    } catch (error) {
      if (explicit || !recent) throw error;
      catalog = await ModelCatalog.load(models, options.defaultModel);
    }
    const selection = new ModelSelection(models, catalog, decision, store);
    const preferred = recent && catalog.has(recent.name) ? recent.name : undefined;
    const model =
      saved?.model ?? catalog.select(options.model ?? preferred ?? options.defaultModel);
    await decision.select(model?.provider, options.signal);
    if (!model) return selection;

    const name = ModelCatalog.nameOf(model);
    let effort: ModelThinkingLevel = "off";
    if (saved?.model) effort = saved.thinkingLevel;
    else if (recent?.name === name)
      effort = selection.supportedEffort(model, recent.effort) ?? "off";

    selection.current = selection.choice(model, effort);
    if (options.model && selection.name) store?.remember(name, selection.current.thinkingLevel);
    return selection;
  }

  private levels(model: ModelRef): ModelThinkingLevel[] {
    const info = this.models.getModel(model.provider, model.modelId);
    return info ? getSupportedThinkingLevels(info) : [];
  }

  private supportedEffort(model: ModelRef, effort: string): ModelThinkingLevel | undefined {
    return this.levels(model).find((level: ModelThinkingLevel): boolean => level === effort);
  }

  private choice(model: ModelRef, effort: ModelThinkingLevel): Choice {
    const info = this.models.getModel(model.provider, model.modelId);
    return { model, thinkingLevel: info ? clampThinkingLevel(info, effort) : effort };
  }

  async refresh(): Promise<void> {
    this.catalog = await ModelCatalog.load(this.models);
    await this.decision.select(this.current?.model.provider);
  }

  get names(): string[] {
    return this.catalog.names;
  }

  get name(): string | undefined {
    return this.catalog.configuredName(this.current?.model);
  }

  get queued(): Chat["queued"] {
    if (!this.pending) return undefined;
    return { name: ModelCatalog.nameOf(this.pending.model), effort: this.pending.thinkingLevel };
  }

  get efforts(): ModelThinkingLevel[] {
    const choice = this.pending ?? this.current;
    return choice && this.catalog.configuredName(choice.model) ? this.levels(choice.model) : [];
  }

  select(name: string, effort?: string): void {
    const model = this.catalog.select(name);
    let level = (this.pending ?? this.current)?.thinkingLevel ?? "off";
    if (effort !== undefined) {
      const supported = this.supportedEffort(model, effort);
      if (!supported)
        throw new Error(`Unsupported effort for ${name}. Use /effort to see available levels.`);
      level = supported;
    }
    const choice = this.choice(model, level);
    this.store?.remember(name, choice.thinkingLevel);
    this.pending = choice;
  }

  async apply(root: Conversation | undefined): Promise<void> {
    while (this.pending) {
      const choice = this.pending;
      if (choice.model.provider !== this.current?.model.provider)
        await this.decision.select(choice.model.provider);
      if (root) await root.configure(choice, ctx);
      this.current = choice;
      if (choice === this.pending) this.pending = undefined;
    }
  }
}
