import type { Context } from "@earendil-works/chord/context";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import {
  GenerationTask,
  type HookApi,
  type HookRegistration,
  hook,
  type ToolHookCall,
  type ToolHooks,
  ToolTask,
} from "@earendil-works/pi-durable";
import type { ChatHooks } from "./handlers.ts";
import type { Permissions } from "./permissions.ts";

export const defaults: ChatHooks = {};

export interface ToolTimeline extends ToolHooks {
  beforeTool(
    call: ToolHookCall,
    api: HookApi,
    ctx: Context,
    intelligentlyApproved?: true,
  ): ReturnType<ToolHooks["beforeTool"]>;
}

export function registerHooks(
  handlers: ChatHooks,
  permissions: Permissions,
  timeline?: ToolTimeline,
  isDiscoveryTool?: (name: string) => boolean,
): HookRegistration[] {
  const { prePrompt, preCompletion, preTool, postTool } = handlers;
  // Discovery is transport, not a grant. Every nested call goes through the full chain.
  const discovery = (call: ToolHookCall): boolean => !call.parent && !!isDiscoveryTool?.(call.name);
  const before: ToolHooks["beforeTool"] = (call, api, ctx) =>
    discovery(call) ? undefined : preTool?.(call, api, ctx);
  const after: ToolHooks["afterTool"] = (call, result, api, ctx) =>
    discovery(call) ? undefined : postTool?.(call, result, api, ctx);
  // Keep the approval label local to the timeline, outside the executable arguments.
  const check: ToolHooks["beforeTool"] = async (call, api, ctx) => {
    if (discovery(call)) return timeline?.beforeTool(call, api, ctx);
    const decision = await permissions.check(call, api, ctx);
    if ("block" in decision) return decision;
    const approved = { ...call, arguments: decision.arguments };
    const result = await timeline?.beforeTool(approved, api, ctx, decision.intelligentlyApproved);
    return { arguments: decision.arguments, ...result };
  };
  return [
    hook(GenerationTask, {
      ...(prePrompt && { beforeRequest: prePrompt }),
      ...(preCompletion && {
        afterResponse: (message: AssistantMessage): void | Promise<void> =>
          preCompletion(message, "final"),
      }),
    }),
    hook(ToolTask, {
      ...(preTool && { beforeTool: before }),
      ...(postTool && { afterTool: after }),
    }),
    // Check the final arguments, including changes made by preTool.
    hook(ToolTask, { beforeTool: check, ...(timeline && { afterTool: timeline.afterTool }) }),
  ];
}
