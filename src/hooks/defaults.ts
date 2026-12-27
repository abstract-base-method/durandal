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
import type { ToolRounds } from "./tool-round.ts";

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
  rounds: ToolRounds,
  timeline?: ToolTimeline,
  isDiscoveryTool?: (name: string) => boolean,
): HookRegistration[] {
  const { prePrompt, preCompletion, preTool, postTool } = handlers;
  // Discovery is transport, not a grant. Every nested call goes through the full chain.
  const discovery = (call: ToolHookCall): boolean => !call.parent && !!isDiscoveryTool?.(call.name);
  const before: ToolHooks["beforeTool"] = async (call, api, ctx) => {
    if (discovery(call)) return undefined;
    const edit = await preTool?.(call, api, ctx);
    if (edit?.sleep) await rounds.wait(call, ctx);
    return edit;
  };
  const after: ToolHooks["afterTool"] = async (call, result, api, ctx) => {
    try {
      await rounds.wait(call, ctx);
      const edited = discovery(call) ? undefined : await postTool?.(call, result, api, ctx);
      return (await timeline?.afterTool(call, edited ?? result, api, ctx)) ?? edited;
    } finally {
      if (!call.parent) await rounds.finish(api, ctx);
    }
  };
  // Keep the approval label local to the timeline, outside the executable arguments.
  const check: ToolHooks["beforeTool"] = async (call, api, ctx) => {
    if (discovery(call)) {
      await rounds.start(call, api, ctx);
      return timeline?.beforeTool(call, api, ctx);
    }
    const decision = await permissions.check(call, api, ctx);
    if ("block" in decision) return decision;
    if (await rounds.wait(call, ctx)) {
      if ((await decision.pathsChanged()) || !permissions.enabled(call.name))
        return { block: `Permission denied for ${call.name}.` };
      ctx.abortSignal?.throwIfAborted();
    }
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
    ...(preTool ? [hook(ToolTask, { beforeTool: before })] : []),
    // Check the final arguments, including changes made by preTool.
    hook(ToolTask, { beforeTool: check, afterTool: after }),
  ];
}
