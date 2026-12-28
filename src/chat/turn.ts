import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import type { InputSubmissionDraft } from "@earendil-works/pi-durable";
import type { ChatConversation } from "./conversation.ts";
import { reviewGoal, reviewInput } from "./goal.ts";
import { GoalSteering, goalInput } from "./goal-steering.ts";
import type { ActiveSession } from "./harness.ts";
import type { Prompt } from "./session.ts";
import { setupHint } from "./setup-hint.ts";

type Turn = Prompt | { kind: "resume" } | { kind: "new" };

interface ActiveTurn {
  controller: AbortController;
  phase: "responding" | "reviewing";
  steering?: GoalSteering;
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

  steer(text: string): boolean {
    const active = this.current;
    if (!active?.steering || active.controller.signal.aborted || !text.trim()) return false;
    active.steering.push(text);
    return true;
  }

  async abort(): Promise<void> {
    this.current?.controller.abort(new Error("Response interrupted."));
    await this.conversation.root?.abort(ctx);
  }

  async run(turn: Turn): Promise<void> {
    if (this.current) throw new Error("A turn is already running.");
    const active: ActiveTurn = { controller: new AbortController(), phase: "responding" };
    if (turn.kind === "goal") active.steering = new GoalSteering();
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
      const { steering } = active;
      if (!steering) {
        await this.submit(session, { type: "input", content: turn.text }, signal);
        return;
      }
      let next: InputSubmissionDraft | undefined = goalInput(turn.text, "start");
      while (next) {
        await this.submit(session, next, signal, steering);
        next = steering.take();
        if (!next) {
          active.phase = "reviewing";
          this.conversation.runtime.timeline.changed?.();
          const review = await reviewGoal(session.harness, session.root, turn.text, signal);
          active.phase = "responding";
          // A verdict on a snapshot taken before new steering is no longer current.
          next = steering.take() ?? reviewInput(review);
        }
        if (next) await selection.apply(session.root);
      }
    } finally {
      delete active.steering;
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
    steering?: GoalSteering,
  ): Promise<void> {
    signal.throwIfAborted();
    const input = await root.submit({ ...draft, whenBusy: "reject" }, ctx);
    this.conversation.store?.record();
    if (draft.entry) this.conversation.runtime.timeline.changed?.();
    steering?.start(root);
    const answer = await input.wait(ctx);
    await root.waitForIdle(ctx);
    const result = steering ? await steering.finish(answer) : answer;
    agents.clearResults();
    signal.throwIfAborted();
    if (result.status === "unanswered") {
      if (result.reason === "aborted") throw new Error("Response interrupted.");
      throw new Error(typeof result.detail === "string" ? result.detail : result.reason);
    }
  }
}
