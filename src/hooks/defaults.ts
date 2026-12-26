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
  isDiscoveryTool?: (name: string) => boolean,
): HookRegistration[] {
  const { prePrompt, preCompletion, preTool, postTool } = handlers;
  // Discovery is transport, not a grant. Every nested call goes through the full chain.
  const before = (handler: ToolHooks["beforeTool"]): ToolHooks["beforeTool"] => {
    const run: ToolHooks["beforeTool"] = (call, api, ctx) =>
      !call.parent && isDiscoveryTool?.(call.name) ? undefined : handler(call, api, ctx);
    return run;
  };
  const after: ToolHooks["afterTool"] = (call, result, api, ctx) =>
    !call.parent && isDiscoveryTool?.(call.name) ? undefined : postTool?.(call, result, api, ctx);
  return [
    hook(GenerationTask, {
      ...(prePrompt && { beforeRequest: prePrompt }),
      ...(preCompletion && {
        afterResponse: (message: AssistantMessage): void | Promise<void> =>
          preCompletion(message, "final"),
      }),
    }),
    hook(ToolTask, {
      ...(preTool && { beforeTool: before(preTool) }),
      ...(postTool && { afterTool: after }),
    }),
    // Check the final arguments, including changes made by preTool.
    hook(ToolTask, { beforeTool: before(permissions.beforeTool) }),
    ...(timeline ? [hook(ToolTask, timeline)] : []),
  ];
}
