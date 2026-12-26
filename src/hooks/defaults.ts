import type { AssistantMessage } from "@earendil-works/pi-ai";
import {
  GenerationTask,
  type HookRegistration,
  hook,
  type ToolHooks,
  ToolTask,
} from "@earendil-works/pi-durable";
import type { ChatHooks } from "./handlers.ts";
import type { Permissions } from "./permissions.ts";

export const defaults: ChatHooks = {};

export function registerHooks(
  handlers: ChatHooks,
  permissions: Permissions,
  timeline?: ToolHooks,
): HookRegistration[] {
  const { prePrompt, preCompletion, preTool, postTool } = handlers;
  return [
    hook(GenerationTask, {
      ...(prePrompt && { beforeRequest: prePrompt }),
      ...(preCompletion && {
        afterResponse: (message: AssistantMessage): void | Promise<void> =>
          preCompletion(message, "final"),
      }),
    }),
    hook(ToolTask, {
      ...(preTool && { beforeTool: preTool }),
      ...(postTool && { afterTool: postTool }),
    }),
    // Check the final arguments, including changes made by preTool.
    hook(ToolTask, { beforeTool: permissions.beforeTool }),
    ...(timeline ? [hook(ToolTask, timeline)] : []),
  ];
}
