import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import type { InputSubmissionDraft } from "@earendil-works/pi-durable";
import type { ChatConversation } from "./conversation.ts";
import { reviewGoal, reviewInput } from "./goal.ts";
import { GoalSteering, goalInput } from "./goal-steering.ts";
import type { ActiveSession } from "./harness.ts";
import type { Prompt } from "./session.ts";
import { setupHint } from "./setup-hint.ts";
import { goalEvent } from "./timeline.ts";
import type { TurnBudgetExceeded } from "./turn-budget.ts";

type Turn = Prompt | { kind: "resume" } | { kind: "new" };

interface ActiveTurn {
  controller: AbortController;
  phase: "responding" | "reviewing";
  admitted: boolean;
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
    this.conversation.runtime.intent.queue();
    return true;
  }

  async abort(): Promise<void> {
    this.current?.controller.abort(new Error("Response interrupted."));
    await this.conversation.root?.abort(ctx, { background: true });
  }

  async run(turn: Turn): Promise<void> {
    if (this.current) throw new Error("A turn is already running.");
    const active: ActiveTurn = {
      controller: new AbortController(),
      phase: "responding",
      admitted: false,
    };
    if (turn.kind === "goal")
      active.steering = new GoalSteering(turn.text, {
        admitted: (): void => this.conversation.runtime.intent.admitted(),
        failed: (): void => this.conversation.runtime.intent.failedAdmission(),
      });
    this.current = active;
    if (turn.kind !== "resume" && turn.kind !== "new") this.conversation.runtime.intent.reset();
    const { selection } = this.conversation;
    try {
      if (turn.kind === "new") {
        await this.conversation.newSession();
        await this.conversation.runtime.decision.ensure();
        return;
      }
      await this.conversation.runtime.decision.ensure();
      this.conversation.runtime.budget.begin((error: TurnBudgetExceeded): void => {
        active.controller.abort(error);
        const root = this.conversation.root;
        if (root) void root.abort(ctx, { background: true }).catch((): void => {});
      });
      if (turn.kind === "resume") {
        active.admitted = true;
        await this.conversation.root?.waitForIdle(ctx);
        if (this.conversation.runtime.budget.error) throw this.conversation.runtime.budget.error;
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
        await this.submit(session, { type: "input", content: turn.text }, active);
        return;
      }
      let next: InputSubmissionDraft | undefined = goalInput(turn.text, "start");
      while (next) {
        await this.submit(session, next, active, steering);
        next = steering.take();
        if (!next) {
          active.phase = "reviewing";
          this.conversation.runtime.timeline.changed?.();
          this.conversation.runtime.budget.admit("goalReviews");
          const review = await reviewGoal(
            session.harness,
            session.root,
            steering.reviewEvidence(),
            signal,
          );
          active.phase = "responding";
          // A verdict on a snapshot taken before new steering is no longer current.
          next = steering.take() ?? reviewInput(review);
        }
        if (next) await selection.apply(session.root);
      }
    } catch (error: unknown) {
      const budgetError = this.conversation.runtime.budget.error;
      if (active.admitted || budgetError) {
        // A host callback can fail after admission while durable work is still running.
        await this.conversation.root?.abort(ctx, { background: true }).catch((): void => {});
      }
      throw budgetError ?? error;
    } finally {
      this.conversation.runtime.budget.end();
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
    active: ActiveTurn,
    steering?: GoalSteering,
  ): Promise<void> {
    const { signal } = active.controller;
    signal.throwIfAborted();
    const input = await root.submit({ ...draft, whenBusy: "reject" }, ctx);
    active.admitted = true;
    if (!draft.entry) this.conversation.runtime.intent.accepted();
    else if (draft.entry.kind === goalEvent.kind) {
      const data = draft.entry.data;
      if (data !== null && typeof data === "object" && !Array.isArray(data)) {
        const { goal } = data;
        if (goal === "start") this.conversation.runtime.intent.accepted();
        if (goal === "steer") this.conversation.runtime.intent.admitted();
      }
    }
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
