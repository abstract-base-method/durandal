import type { ModelTypeMap } from "@earendil-works/pi-ai";
import type { Models } from "@earendil-works/pi-ai/models";
import { subscriptionModels } from "./chatgpt-review.ts";
import { DecisionModelError, type DecisionSelection } from "./session.ts";

export type DecisionTarget =
  | { kind: "chatgpt"; model: ModelTypeMap["chat"] }
  | { kind: "classifier"; model: ModelTypeMap["classifier"] };

async function availableDecisions(
  models: Models,
  provider: string,
  signal?: AbortSignal,
): Promise<Map<string, DecisionTarget>> {
  const choices = new Map<string, DecisionTarget>();
  const options = signal ? { signal } : {};
  if (provider === "openai" && (await models.checkAuth(provider, options))?.type === "oauth") {
    for (const model of await subscriptionModels(models, signal))
      choices.set(`${provider}/${model.id}`, { kind: "chatgpt", model });
    return choices;
  }
  if (!models.getProvider(provider)?.classify) return choices;
  for (const model of await models.getAvailableOfType("classifier", provider, options)) {
    if (model.provider !== provider) continue;
    if (provider === "openai" && model.api !== "openai-decisions") continue;
    choices.set(`${provider}/${model.id}`, { kind: "classifier", model });
  }
  return choices;
}

export class DecisionModel implements DecisionSelection {
  private readonly models: Models;
  private readonly enabled: () => boolean;
  private readonly configured: string | undefined;
  private readonly selected = new Map<string, string>();
  private provider: string | undefined;
  private choices: Map<string, DecisionTarget> | undefined;
  private pending: Promise<void> | undefined;
  private failure: DecisionModelError | undefined;
  prompt: DecisionSelection["prompt"];

  constructor(models: Models, enabled: () => boolean, configured?: string) {
    this.models = models;
    this.enabled = enabled;
    this.configured = configured;
  }

  get name(): string | undefined {
    if (!this.enabled() || !this.provider || !this.choices) return undefined;
    return this.selected.get(this.provider);
  }

  get source(): string | undefined {
    if (!this.enabled() || !this.choices?.size) return undefined;
    if (this.provider === "github-copilot") return "GitHub Copilot";
    if (this.provider !== "openai") return undefined;
    return this.choices.values().next().value?.kind === "chatgpt"
      ? "ChatGPT subscription"
      : "OpenAI Decisions · API key";
  }

  async select(provider: string | undefined, signal?: AbortSignal): Promise<void> {
    this.provider = provider;
    this.choices = undefined;
    // Listing ChatGPT models is a network operation. Defer it in other modes.
    if (provider === "openai" && !this.enabled()) return;
    await this.load(signal);
    if (this.prompt) await this.ensure();
  }

  private async load(signal?: AbortSignal): Promise<void> {
    const provider = this.provider;
    try {
      const choices = provider
        ? await availableDecisions(this.models, provider, signal)
        : new Map<string, DecisionTarget>();
      if (provider !== this.provider) throw new Error("Provider changed.");
      this.choices = choices;
    } catch {
      signal?.throwIfAborted();
      if (!this.enabled()) return;
      throw this.fail(
        `Cannot list decision models for ${provider}. Check your sign-in and connection or use --permissions ask.`,
      );
    }
    this.validate();
  }

  reset(): void {
    this.selected.clear();
  }

  validate(): void {
    if (this.failure) throw this.failure;
    if (!this.enabled() || !this.choices) return;
    const provider = this.provider;
    if (!provider || !this.choices.size) {
      const source = provider ? ` from ${provider}` : "";
      throw this.fail(
        `Intelligent permissions require an available decision model${source}. Check provider access or use --permissions ask.`,
      );
    }
    if (this.name && this.choices.has(this.name)) return;
    this.selected.delete(provider);
    if (this.configured !== undefined) {
      const name = this.choices.has(this.configured)
        ? this.configured
        : `${provider}/${this.configured}`;
      if (!this.choices.has(name))
        throw this.fail(
          `Decision model ${this.configured} is unavailable for ${provider}. Choose from ${[...this.choices.keys()].join(", ")}.`,
        );
      this.selected.set(provider, name);
    } else if (provider !== "openai" && provider !== "github-copilot") {
      const first = this.choices.keys().next().value;
      if (first) this.selected.set(provider, first);
    }
  }

  // The launch screen captures input. Wait for the terminal to bind the picker
  // before resuming, and share one selection across simultaneous tool requests.
  async ensure(): Promise<void> {
    this.validate();
    if (!this.enabled() || this.name) return;
    this.pending ??= this.choose();
    try {
      await this.pending;
    } finally {
      this.pending = undefined;
    }
  }

  private async choose(): Promise<void> {
    if (!this.choices) await this.load();
    if (!this.enabled() || this.name) return;
    const { provider, choices } = this;
    const source = this.source;
    if (!provider || !choices || !this.prompt || !source)
      throw this.fail("Select a decision model with --decision-model provider/id.");
    const name = await this.prompt([...choices.keys()], source);
    if (this.choices !== choices || !name || !choices.has(name))
      throw this.fail("Intelligent permissions require a decision model selection.");
    this.selected.set(provider, name);
  }

  async require(): Promise<DecisionTarget> {
    await this.ensure();
    const target = this.name && this.choices?.get(this.name);
    if (!target) throw new DecisionModelError("No active decision model.");
    return target;
  }

  fail(message: string): DecisionModelError {
    this.failure ??= new DecisionModelError(message);
    return this.failure;
  }
}
