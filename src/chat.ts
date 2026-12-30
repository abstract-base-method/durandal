import type { ModelThinkingLevel } from "@earendil-works/pi-ai";
import type { Models } from "@earendil-works/pi-ai/models";
import type { Storage } from "@earendil-works/pi-durable";
import { ChatConversation } from "./chat/conversation.ts";
import type { Line } from "./chat/line.ts";
import type { ChatOptions } from "./chat/options.ts";
import type { AgentView, Chat, TodoNode } from "./chat/session.ts";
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

  async function label(
    source: Parameters<typeof requestLabel>[2],
    signal: AbortSignal,
  ): Promise<string | undefined> {
    await selection.ready();
    const model = selection.current?.model;
    if (!model || !selection.name || signal.aborted) return;
    return requestLabel(runtime.models, model, source, signal);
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
    skills: runtime.skills,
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
    onTodosChanged(listener: () => void): () => void {
      runtime.timeline.todosChanged = listener;
      return (): void => {
        if (runtime.timeline.todosChanged === listener) delete runtime.timeline.todosChanged;
      };
    },
    onToolsChanged(listener: () => void): () => void {
      runtime.timeline.changed = listener;
      return (): void => {
        if (runtime.timeline.changed === listener) delete runtime.timeline.changed;
      };
    },
    todos: (): Promise<TodoNode[]> => conversation.todos(),
    agents: (selected: string): Promise<AgentView> => conversation.agents(selected),
    history: (): Promise<Line[]> => conversation.history(),
    requestTitle: (history: readonly Line[], signal: AbortSignal): Promise<string | undefined> =>
      label({ kind: "session", history }, signal),
    requestGoalSummary: (text: string, signal: AbortSignal): Promise<string | undefined> =>
      label({ kind: "goal", text }, signal),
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
