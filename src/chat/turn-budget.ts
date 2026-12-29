export interface TurnBudgetLimits {
  goalReviews: number;
}

export const defaultTurnBudget: TurnBudgetLimits = { goalReviews: 8 };

export function goalReviewLimit(limits: Partial<TurnBudgetLimits> = {}): number {
  const { goalReviews = defaultTurnBudget.goalReviews } = limits;
  if (!Number.isSafeInteger(goalReviews) || goalReviews < 1 || goalReviews > 2_147_483_647)
    throw new Error(
      "turnBudget.goalReviews must be a positive integer no greater than 2147483647.",
    );
  return goalReviews;
}

export class TurnBudgetExceeded extends Error {
  readonly kind = "goalReviews";

  constructor() {
    super("Turn budget exhausted: goalReviews. Start a new turn to continue.");
    this.name = "TurnBudgetExceeded";
  }
}
