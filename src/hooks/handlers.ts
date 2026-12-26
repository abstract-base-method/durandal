import type { AssistantMessage, AssistantMessageEvent } from "@earendil-works/pi-ai";
import type { GenerationHooks, ToolHooks } from "@earendil-works/pi-durable";

type CompletionHook = (
  message: AssistantMessage,
  phase: "partial" | "final",
  event?: Extract<AssistantMessageEvent, { partial: AssistantMessage }>,
) => void | Promise<void>;

export interface ChatHooks {
  prePrompt?: GenerationHooks["beforeRequest"];
  preCompletion?: CompletionHook;
  preTool?: ToolHooks["beforeTool"];
  postTool?: ToolHooks["afterTool"];
}
