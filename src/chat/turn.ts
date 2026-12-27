import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import type { InputSubmissionDraft } from "@earendil-works/pi-durable";
import type { ChatConversation } from "./conversation.ts";
import { reviewGoal } from "./goal.ts";
import type { ActiveSession } from "./harness.ts";
import type { Prompt } from "./session.ts";
import { setupHint } from "./setup-hint.ts";

type Turn = Prompt | { kind: "resume" } | { kind: "new" };

interface ActiveTurn {
  controller: AbortController;
  phase: "responding" | "reviewing";
}

export class TurnRunner {
  private readonly conversation: ChatConversation;
  private current: ActiveTurn | undefined;

  constructor(conversation: ChatConversation) {
    this.conversation = conversation;
  }

  get running(): boolean {
    return this.current !== undefined;
  }

  get reviewing(): boolean {
    return this.current?.phase === "reviewing";
  }

  async abort(): Promise<void> {
    this.current?.controller.abort(new Error("Response interrupted."));
    await this.conversation.root?.abort(ctx);
  }

  async run(turn: Turn): Promise<void> {
    if (this.current) throw new Error("A turn is already running.");
    const active: ActiveTurn = { controller: new AbortController(), phase: "responding" };
    this.current = active;
    const { selection } = this.conversation;
    try {
      if (turn.kind === "new") {
        await this.conversation.newSession();
        await this.conversation.runtime.decision.ensure();
        return;
      }
      await this.conversation.runtime.decision.ensure();
      if (turn.kind === "resume") {
        await this.conversation.root?.waitForIdle(ctx);
        return;
      }
      if (!selection.name)
        throw new Error(
          selection.names.length ? "Choose a configured model with /model." : setupHint,
        );
      const session = await this.conversation.activate();
      const { signal } = active.controller;
      let next: InputSubmissionDraft | undefined = { type: "input", content: turn.text };
      while (next) {
        await this.submit(session, next, signal);
        if (turn.kind === "message") return;
        active.phase = "reviewing";
        this.conversation.runtime.timeline.changed?.();
        next = await reviewGoal(session.harness, session.root, turn.text, signal);
        active.phase = "responding";
        if (next) await selection.apply(session.root);
      }
    } finally {
      try {
        this.conversation.runtime.decision.validate();
        await selection.apply(this.conversation.root);
      } finally {
        this.current = undefined;
      }
    }
  }

  private async submit(
    { root, agents }: ActiveSession,
    draft: InputSubmissionDraft,
    signal: AbortSignal,
  ): Promise<void> {
    signal.throwIfAborted();
    const input = await root.submit({ ...draft, whenBusy: "reject" }, ctx);
    this.conversation.store?.record();
    if (draft.entry) this.conversation.runtime.timeline.changed?.();
    const result = await input.wait(ctx);
    await root.waitForIdle(ctx);
    agents.clearResults();
    signal.throwIfAborted();
    if (result.status === "unanswered") {
      if (result.reason === "aborted") throw new Error("Response interrupted.");
      throw new Error(typeof result.detail === "string" ? result.detail : result.reason);
    }
  }
}
