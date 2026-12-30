import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import {
  type Conversation,
  ConversationIdle,
  type InputSubmissionDraft,
  type SettledSubmissionRecord,
  type Submission,
} from "@earendil-works/pi-durable";
import type { GoalInput } from "./line.ts";
import { goalEvent } from "./timeline.ts";

export const goalReviewLimits = { requests: 128, characters: 131_072 } as const;

export interface GoalReviewEvidence {
  readonly goal: string;
  readonly steering: readonly string[];
}

export function goalInput(text: string, goal: GoalInput): InputSubmissionDraft {
  return {
    type: "input",
    content: text,
    entry: { kind: goalEvent.kind, data: { goal } },
  };
}

interface Admissions {
  admitted(): void;
  failedAdmission(): void;
}

// Only steer a live worker. Input during setup or a review waits for the next
// worker, never starts an independent run or goes to the reviewer instead.
export class GoalSteering {
  private readonly goal: string;
  private readonly intent: Admissions;
  private readonly pending: string[] = [];
  private readonly admitted: Submission[] = [];
  private readonly steering: string[] = [];
  private characters: number;
  private overflow = false;
  private worker: Conversation | undefined;
  private sending = Promise.resolve();

  constructor(goal: string, intent: Admissions) {
    if (goal.length > goalReviewLimits.characters)
      throw new Error("The goal is too long to review in full.");
    this.goal = goal;
    this.characters = goal.length;
    this.intent = intent;
  }

  push(text: string): void {
    this.pending.push(text);
    if (
      this.steering.length + 1 >= goalReviewLimits.requests ||
      this.characters + text.length > goalReviewLimits.characters
    )
      this.overflow = true;
    if (!this.overflow) {
      this.steering.push(text);
      this.characters += text.length;
    }
    if (this.worker) this.flush(this.worker);
  }

  reviewEvidence(): GoalReviewEvidence {
    if (this.pending.length || this.worker)
      throw new Error("Cannot review a goal while user input is pending.");
    if (this.overflow)
      throw new Error("The goal and user steering are too long to review in full.");
    return { goal: this.goal, steering: [...this.steering] };
  }

  take(): InputSubmissionDraft | undefined {
    const text = this.pending.shift();
    return text === undefined ? undefined : goalInput(text, "steer");
  }

  start(worker: Conversation): void {
    this.worker = worker;
    if (this.pending.length) this.flush(worker);
  }

  private flush(worker: Conversation): void {
    this.sending = this.sending.then(async (): Promise<void> => {
      while (this.worker === worker) {
        const text = this.pending[0];
        if (text === undefined) return;
        try {
          const submission = await worker.submit(
            { ...goalInput(text, "steer"), whenBusy: "steer", whenIdle: "reject" },
            ctx,
          );
          this.admitted.push(submission);
          this.pending.shift();
          this.intent.admitted();
        } catch (error) {
          if (error instanceof ConversationIdle) return;
          throw error;
        }
      }
    });
    // Surface admission errors from finish, alongside errors from the worker.
    void this.sending.catch((): void => {});
  }

  async finish(result: SettledSubmissionRecord): Promise<SettledSubmissionRecord> {
    this.worker = undefined;
    try {
      await this.sending;
    } catch (error: unknown) {
      this.intent.failedAdmission();
      throw error;
    }
    // A late steer can settle separately. Check its outcome before reviewing,
    // and withdraw any inputs a failed run left queued for the next turn.
    let outcome = result;
    for (const submission of this.admitted.splice(0)) {
      if ((await submission.status(ctx)).status === "queued") await submission.abort(ctx);
      const answer = await submission.wait(ctx);
      if (answer.status === "unanswered") this.intent.failedAdmission();
      if (outcome.status === "done") outcome = answer;
    }
    return outcome;
  }
}
