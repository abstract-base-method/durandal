import type { ChatHooks } from "@durandal/hooks/handlers";
import type { Policy } from "@durandal/hooks/policy";
import type { WebConfig } from "@durandal/tools";
import type { ToolRegistration } from "@earendil-works/pi-durable";

export interface ChatOptions {
  maxConcurrentCompletions?: number;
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
