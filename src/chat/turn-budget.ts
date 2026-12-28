export interface TurnBudgetLimits {
  modelAttempts: number;
  toolAttempts: number;
  agentLaunches: number;
  agentDepth: number;
  goalReviews: number;
  durationMs: number;
}

export const defaultTurnBudget: TurnBudgetLimits = {
  modelAttempts: 128,
  toolAttempts: 256,
  agentLaunches: 16,
  agentDepth: 4,
  goalReviews: 8,
  durationMs: 30 * 60 * 1000,
};

export type BudgetKind = keyof TurnBudgetLimits;
const counters = ["modelAttempts", "toolAttempts", "agentLaunches", "goalReviews"] as const;
type CounterKind = (typeof counters)[number];
const labelAdmissions = new WeakMap<AbortSignal, () => void>();

export function registerLabelAdmission(signal: AbortSignal, admit: () => void): void {
  labelAdmissions.set(signal, admit);
}

export class TurnBudgetExceeded extends Error {
  readonly kind: BudgetKind;
  constructor(kind: BudgetKind) {
    super(`Turn budget exhausted: ${kind}. Start a new turn to continue.`);
    this.kind = kind;
    this.name = "TurnBudgetExceeded";
  }
}

export class TurnBudget {
  private readonly limits: TurnBudgetLimits;
  private readonly used: Record<CounterKind, number> = {
    modelAttempts: 0,
    toolAttempts: 0,
    agentLaunches: 0,
    goalReviews: 0,
  };
  private abort: ((error: TurnBudgetExceeded) => void) | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private failure: TurnBudgetExceeded | undefined;
  private deadline = Number.POSITIVE_INFINITY;
  private controller: AbortController | undefined;

  get error(): TurnBudgetExceeded | undefined {
    return this.failure;
  }
  get signal(): AbortSignal | undefined {
    return this.controller?.signal;
  }

  constructor(limits: Partial<TurnBudgetLimits> = {}) {
    this.limits = { ...defaultTurnBudget, ...limits };
    for (const [key, value] of Object.entries(this.limits)) {
      if (!Number.isSafeInteger(value) || value < 1 || value > 2_147_483_647)
        throw new Error(`turnBudget.${key} must be a positive integer no greater than 2147483647.`);
    }
  }

  begin(abort: (error: TurnBudgetExceeded) => void): void {
    this.end();
    for (const kind of counters) this.used[kind] = 0;
    this.failure = undefined;
    this.abort = abort;
    this.controller = new AbortController();
    this.deadline = performance.now() + this.limits.durationMs;
    this.timer = setTimeout((): void => {
      this.exhaust("durationMs");
    }, this.limits.durationMs);
  }

  end(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    this.abort = undefined;
    this.controller = undefined;
    this.deadline = Number.POSITIVE_INFINITY;
    this.failure = undefined;
  }

  admit(kind: CounterKind): void {
    if (!this.abort) return;
    if (this.failure) throw this.failure;
    if (performance.now() >= this.deadline) throw this.exhaust("durationMs");
    this.used[kind] += 1;
    if (this.used[kind] > this.limits[kind]) throw this.exhaust(kind);
  }

  captureModelAttempt(signal?: AbortSignal): () => void {
    const labelAdmission = signal && labelAdmissions.get(signal);
    if (labelAdmission) return labelAdmission;
    const turn = this.controller;
    return (): void => {
      if (!turn) return;
      turn.signal.throwIfAborted();
      if (this.controller === turn) this.admit("modelAttempts");
    };
  }

  checkDepth(depth: number): void {
    if (!this.abort) return;
    if (this.failure) throw this.failure;
    if (performance.now() >= this.deadline) throw this.exhaust("durationMs");
    if (depth > this.limits.agentDepth) throw this.exhaust("agentDepth");
  }

  private exhaust(kind: BudgetKind): TurnBudgetExceeded {
    if (this.failure) return this.failure;
    const error = new TurnBudgetExceeded(kind);
    this.failure = error;
    const abort = this.abort;
    this.controller?.abort(error);
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    try {
      abort?.(error);
    } catch {
      /* The latched budget error remains authoritative. */
    }
    return error;
  }
}
