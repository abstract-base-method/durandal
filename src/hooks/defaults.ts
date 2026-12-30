import type { Context } from "@earendil-works/chord/context";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import {
  type GenerationHooks,
  GenerationTask,
  type HookApi,
  type HookRegistration,
  hook,
  type JsonObject,
  type TaskId,
  type ToolExecutionResult,
  type ToolHookCall,
  type ToolHooks,
  ToolTask,
} from "@earendil-works/pi-durable";
import { type ChatHooks, promptHookMessages } from "./handlers.ts";
import type { Permissions } from "./permissions.ts";
import type { ToolDispatch } from "./tool-dispatch.ts";
import type { ToolRounds } from "./tool-round.ts";

export interface ToolServices {
  timeline?: ToolTimeline;
  isDiscoveryTool(name: string): boolean;
  approvalDetails?(name: string): JsonObject | undefined;
  waitForTerminal(id: TaskId): Promise<void>;
}

export interface ToolTimeline {
  beforeTool(
    call: ToolHookCall,
    api: HookApi,
    ctx: Context,
    intelligentlyApproved?: true,
  ): void | Promise<void>;
  afterTool(
    call: ToolHookCall,
    result: ToolExecutionResult,
    api: HookApi,
    ctx: Context,
  ): void | Promise<void>;
}

export function registerHooks(
  handlers: ChatHooks,
  permissions: Permissions,
  rounds: ToolRounds,
  dispatch: ToolDispatch,
  { timeline, isDiscoveryTool, approvalDetails }: ToolServices,
): HookRegistration[] {
  const { prePrompt, preCompletion, preTool, beforeToolAttempt, postTool } = handlers;
  // Discovery is transport, not a grant. Every nested call goes through the full chain.
  const discovery = (call: ToolHookCall): boolean => !call.parent && isDiscoveryTool(call.name);
  const before: ToolHooks["beforeTool"] = async (call, api, ctx) => {
    await beforeToolAttempt?.(call, api, ctx);
    if (discovery(call)) return undefined;
    const edit = await preTool?.(call, api, ctx);
    if (edit?.sleep) await rounds.wait(call, api, ctx);
    return edit;
  };
  const after: ToolHooks["afterTool"] = async (call, result, api, ctx) => {
    try {
      await rounds.wait(call, api, ctx);
      const effective = dispatch.takeCall(api.taskId, call);
      const edited = discovery(effective)
        ? undefined
        : await postTool?.(effective, result, api, ctx);
      await timeline?.afterTool(effective, edited ?? result, api, ctx);
      return edited;
    } finally {
      if (!call.parent) await rounds.finish(api, ctx);
    }
  };
  // Keep the approval label local to the timeline, outside the executable arguments.
  const check: ToolHooks["beforeTool"] = async (call, api, ctx) => {
    if (discovery(call)) {
      await rounds.start(call, api, ctx);
      await timeline?.beforeTool(call, api, ctx);
      return undefined;
    }
    // Direct planner calls share the discovery wrappers' execution order.
    if (!call.parent) await rounds.start(call, api, ctx);
    let decision = await permissions.check(call, api, ctx, approvalDetails?.(call.name));
    permissions.reviewer?.checked(call, decision);
    if (decision.kind === "deny") return { block: decision.block };
    await rounds.wait(call, api, ctx);
    // An earlier call can change the target or the user's instructions while
    // this call waits behind the batch barrier. Reassess before dispatch.
    if (
      decision.basis === "intelligent" &&
      (!decision.isCurrent() || (decision.verify && !(await decision.verify())))
    ) {
      if (await decision.pathsChanged()) return { block: `Permission denied for ${call.name}.` };
      decision = await permissions.check(call, api, ctx, approvalDetails?.(call.name));
      permissions.reviewer?.checked(call, decision);
      if (decision.kind === "deny") return { block: decision.block };
    }
    await dispatch.validate(call.name, decision, ctx);
    dispatch.approve({ ...call, arguments: decision.arguments }, api, decision);
    return { arguments: decision.arguments };
  };
  const beforeRequest: GenerationHooks["beforeRequest"] = async (request, api, ctx) => {
    if (!prePrompt) return undefined;
    const edited = await prePrompt(
      { messages: request.messages, purpose: { kind: "generation" } },
      api,
      ctx,
    );
    return { messages: promptHookMessages(edited, request.messages) };
  };
  return [
    hook(GenerationTask, {
      ...(prePrompt && { beforeRequest }),
      ...(preCompletion && {
        afterResponse: (message: AssistantMessage): void | Promise<void> =>
          preCompletion(message, "final"),
      }),
    }),
    ...(preTool || beforeToolAttempt ? [hook(ToolTask, { beforeTool: before })] : []),
    // Check the final arguments, including changes made by preTool.
    hook(ToolTask, { beforeTool: check, afterTool: after }),
  ];
}
