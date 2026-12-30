import type { ChatHooks } from "@durandal/hooks/handlers";
import type { Policy } from "@durandal/hooks/policy";
import type { WebConfig } from "@durandal/tools";
import type { ToolRegistration } from "@earendil-works/pi-durable";
import type { ReviewConfig } from "./review-config.ts";
import type { TurnBudgetLimits } from "./turn-budget.ts";
export interface ChatOptions {
  intelligent?: ReviewConfig;
  maxConcurrentCompletions?: number;
  turnBudget?: Partial<TurnBudgetLimits>;
  model?: string | undefined;
  defaultModel?: string | undefined;
  decisionModel?: string | undefined;
  permissions?: Policy;
  hooks?: ChatHooks;
  tools?: readonly ToolRegistration[];
  web?: WebConfig;
  discoverTools?: boolean;
  signal?: AbortSignal;
}
