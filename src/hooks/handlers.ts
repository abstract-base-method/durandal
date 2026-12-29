import type { Context } from "@earendil-works/chord/context";
import type { AssistantMessage, AssistantMessageEvent, Message } from "@earendil-works/pi-ai";
import type { HookApi, ToolHookCall, ToolHooks } from "@earendil-works/pi-durable";

export type ModelRequestPurpose =
  | { kind: "generation" }
  | { kind: "direct"; operation: "completeSimple" }
  | { kind: "permission-review" };

export type PromptRequest = {
  readonly messages: readonly Message[];
  readonly purpose: ModelRequestPurpose;
};

type PromptEdit = { readonly messages: readonly Message[] };

export type PromptHook = (
  request: PromptRequest,
  api: HookApi | undefined,
  ctx: Context,
) => void | PromptEdit | Promise<void> | Promise<PromptEdit | undefined>;

export function promptHookMessages(
  value: Awaited<ReturnType<PromptHook>>,
  fallback: readonly Message[],
): readonly Message[] {
  if (value === undefined) return fallback;
  if (!value || typeof value !== "object" || !Array.isArray(value.messages))
    throw new Error("The pre-prompt hook returned an invalid message list.");
  return value.messages;
}

export type BeforeToolAttempt = (
  call: ToolHookCall,
  api: HookApi,
  ctx: Context,
) => void | Promise<void>;

type CompletionHook = (
  message: AssistantMessage,
  phase: "partial" | "final",
  event?: Extract<AssistantMessageEvent, { partial: AssistantMessage }>,
) => void | Promise<void>;

export interface ChatHooks {
  prePrompt?: PromptHook;
  beforeToolAttempt?: BeforeToolAttempt;
  preCompletion?: CompletionHook;
  preTool?: ToolHooks["beforeTool"];
  postTool?: ToolHooks["afterTool"];
}
