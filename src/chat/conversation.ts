import { realpath } from "node:fs/promises";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { contentText } from "@earendil-works/pi-ai";
import type { Models } from "@earendil-works/pi-ai/models";
import {
  LiveDoc,
  type LiveState,
  ROOT_CONVERSATION_ID,
  type Storage,
  type WatchCall,
  type WatchHandle,
} from "@earendil-works/pi-durable";
import { readAgents } from "./agent-archive.ts";
import { type ActiveSession, createRuntime, type Runtime } from "./harness.ts";
import { history } from "./history.ts";
import { annotation, instruct, instructions } from "./instructions.ts";
import type { Line } from "./line.ts";
import { ModelSelection } from "./model-selection.ts";
import type { ChatOptions } from "./options.ts";
import type { AgentView } from "./session.ts";
import { SessionStore } from "./session-store.ts";

type WatchedSession = ActiveSession & { live: WatchHandle<Readonly<LiveState>> };

// A new named chat can show launch guidance and choose a model without creating a database.
export class ChatConversation {
  readonly runtime: Runtime;
  readonly selection: ModelSelection;
  readonly store: SessionStore | undefined;
  private session: WatchedSession | undefined;
  stream: ((text: string) => void) | undefined;

  private constructor(runtime: Runtime, selection: ModelSelection, store?: SessionStore) {
    this.runtime = runtime;
    this.selection = selection;
    this.store = store;
  }

  static async open(
    storage: Storage | SessionStore,
    models: Models,
    options: ChatOptions,
  ): Promise<ChatConversation> {
    const store = storage instanceof SessionStore ? storage : undefined;
    const runtime = await createRuntime(
      models,
      options,
      await realpath(store?.base ?? process.cwd()),
    );
    const existing = storage instanceof SessionStore ? await storage.openExisting() : storage;
    const session = existing && (await runtime.open(existing));
    try {
      const selection = await ModelSelection.load(
        models,
        options,
        await session?.root.agent(ctx),
        store,
      );
      const conversation = new ChatConversation(runtime, selection, store);
      if (session) await conversation.attach(session);
      return conversation;
    } catch (error) {
      await session?.harness.close(ctx);
      throw error;
    }
  }

  get root(): ActiveSession["root"] | undefined {
    return this.session?.root;
  }

  private async attach(session: ActiveSession): Promise<void> {
    const { root, harness } = session;
    await root.configure(
      { extensions: null, tools: null, modelTools: null, instructions, ...this.selection.current },
      ctx,
    );
    await instruct(root, root.id, this.runtime.timeline.launch, "launch");
    const live = await harness.watchDoc(LiveDoc, root.id, ctx);
    if (!live) throw new Error("Missing conversation state.");
    live.start(async (call: WatchCall<Readonly<LiveState>>): Promise<void> => {
      if (call.kind === "value")
        this.stream?.(contentText(call.value.generation?.message?.content ?? []));
    });
    this.session = { ...session, live };
  }

  async activate(): Promise<ActiveSession> {
    if (this.session) return this.session;
    if (!this.store) throw new Error("Missing session storage.");
    const session = await this.runtime.open(await this.store.open());
    try {
      await this.attach(session);
      return session;
    } catch (error) {
      await session.harness.close(ctx);
      throw error;
    }
  }

  async history(): Promise<Line[]> {
    if (this.session) return history(await this.session.root.context(ctx));
    const { launch } = this.runtime.timeline;
    return launch.text ? [annotation(launch, ROOT_CONVERSATION_ID)] : [];
  }

  async agents(selected: string): Promise<AgentView> {
    if (this.session) return readAgents(this.session.harness, selected);
    return {
      nodes: [{ name: "root", parent: undefined }],
      selected: "root",
      model: this.selection.name,
      lines: await this.history(),
      partial: "",
      running: false,
    };
  }

  async reset(): Promise<void> {
    const { root } = this;
    if (!root) return;
    await root.reset(undefined, ctx);
    await instruct(root, root.id, this.runtime.timeline.launch, "reset");
  }

  async close(): Promise<void> {
    const { session } = this;
    if (!session) return;
    try {
      await session.live.stop();
    } finally {
      await session.harness.close(ctx);
    }
  }
}
