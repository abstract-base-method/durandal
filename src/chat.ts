import type { ModelThinkingLevel } from "@earendil-works/pi-ai";
import type { Models } from "@earendil-works/pi-ai/models";
import type { Storage } from "@earendil-works/pi-durable";
import { ChatConversation } from "./chat/conversation.ts";
import type { Line } from "./chat/line.ts";
import type { ChatOptions } from "./chat/options.ts";
import type { AgentView, Chat } from "./chat/session.ts";
import type { SessionStore } from "./chat/session-store.ts";
import { requestLabel } from "./chat/session-title.ts";
import { TurnRunner } from "./chat/turn.ts";

export async function openChat(
  storage: Storage | SessionStore,
  models: Models,
  options: ChatOptions = {},
): Promise<Chat> {
  const conversation = await ChatConversation.open(storage, models, options);
  const { runtime, selection } = conversation;
  const turns = new TurnRunner(conversation);

  async function select(name: string, effort?: string): Promise<void> {
    selection.select(name, effort);
    if (!turns.running) await selection.apply(conversation.root);
  }

  return {
    get session(): string {
      return conversation.name;
    },
    get savedSession(): string | undefined {
      const { store } = conversation;
      return store?.exists() ? store.name : undefined;
    },
    permissions: runtime.permissions,
    decisionSelection: runtime.decision,
    questions: runtime.questions,
    get skills(): ReadonlyMap<string, string> {
      return runtime.skills;
    },
    get catalog(): string[] {
      return selection.names;
    },
    get model(): string | undefined {
      return selection.name;
    },
    get decisionModel(): string | undefined {
      return runtime.decision.name;
    },
    get effort(): ModelThinkingLevel {
      return selection.current?.thinkingLevel ?? "off";
    },
    get efforts(): readonly ModelThinkingLevel[] {
      return selection.efforts;
    },
    get queued(): Chat["queued"] {
      return selection.queued;
    },
    get reviewing(): boolean {
      return turns.reviewing;
    },
    rememberTheme(name: string): void {
      conversation.store?.rememberTheme(name);
    },
    selectModel: select,
    async setEffort(level: string): Promise<void> {
      const name = selection.queued?.name ?? selection.name;
      if (!name) throw new Error("Choose a configured model with /model.");
      await select(name, level);
    },
    refreshModels: (): Promise<void> => selection.refresh(),
    stream(listener: (text: string) => void): () => void {
      conversation.stream = listener;
      return (): void => {
        if (conversation.stream === listener) conversation.stream = undefined;
      };
    },
    onToolsChanged(listener: () => void): () => void {
      runtime.timeline.changed = listener;
      return (): void => {
        if (runtime.timeline.changed === listener) delete runtime.timeline.changed;
      };
    },
    agents: (selected: string): Promise<AgentView> => conversation.agents(selected),
    history: (): Promise<Line[]> => conversation.history(),
    async requestTitle(history: readonly Line[], signal: AbortSignal): Promise<string | undefined> {
      const model = selection.current?.model;
      if (!model || !selection.name) return;
      const activeSignal = runtime.budget.signal;
      return requestLabel(
        runtime.models,
        model,
        { kind: "session", history },
        activeSignal ? AbortSignal.any([signal, activeSignal]) : signal,
        runtime.budget.captureModelAttempt(),
      );
    },
    async requestGoalSummary(text: string, signal: AbortSignal): Promise<string | undefined> {
      const model = selection.current?.model;
      if (!model || !selection.name) return;
      const activeSignal = runtime.budget.signal;
      return requestLabel(
        runtime.models,
        model,
        { kind: "goal", text },
        activeSignal ? AbortSignal.any([signal, activeSignal]) : signal,
        runtime.budget.captureModelAttempt(),
      );
    },
    newSession: (): Promise<void> => turns.run({ kind: "new" }),
    async reset(name?: string): Promise<void> {
      if (turns.running) throw new Error("Cannot reset during a turn.");
      if (name !== undefined) await select(name);
      await conversation.reset();
    },
    async send(text: string): Promise<void> {
      if (text.trim()) await turns.run({ kind: "message", text });
    },
    async goal(text: string): Promise<void> {
      if (!text.trim()) throw new Error("Use /goal followed by your request.");
      await turns.run({ kind: "goal", text });
    },
    steer: (text: string): boolean => turns.steer(text),
    resume: (): Promise<void> => turns.run({ kind: "resume" }),
    abort: (): Promise<void> => turns.abort(),
    close: (): Promise<void> => conversation.close(),
  };
}
