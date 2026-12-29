import { isDeepStrictEqual } from "node:util";
import type { Context } from "@earendil-works/chord/context";
import { copyJson, isJsonValue } from "@earendil-works/chord/json";
import type { HookApi, TaskId, ToolHookCall, ToolRegistration } from "@earendil-works/pi-durable";
import type { ToolTimeline } from "./defaults.ts";
import type { PermissionDecision, Permissions } from "./permissions.ts";

type ApprovedDecision = Extract<PermissionDecision, { kind: "allow" }>;

interface Authorization {
  call: ToolHookCall;
  api: HookApi;
  decision: ApprovedDecision;
}

export class ToolDispatch {
  private readonly authorizations = new Map<TaskId, Authorization>();

  private readonly permissions: Permissions;
  private readonly timeline: ToolTimeline | undefined;
  private readonly isDiscoveryTool: (name: string) => boolean;
  private readonly waitForTerminal: (id: TaskId) => Promise<void>;

  constructor(
    permissions: Permissions,
    timeline: ToolTimeline | undefined,
    isDiscoveryTool: (name: string) => boolean,
    waitForTerminal: (id: TaskId) => Promise<void>,
  ) {
    this.permissions = permissions;
    this.timeline = timeline;
    this.isDiscoveryTool = isDiscoveryTool;
    this.waitForTerminal = waitForTerminal;
  }

  approve(call: ToolHookCall, api: HookApi, decision: ApprovedDecision): void {
    const authorization = { call: structuredClone(call), api, decision };
    this.authorizations.set(api.taskId, authorization);
    const release = (): void => {
      if (this.authorizations.get(api.taskId) === authorization)
        this.authorizations.delete(api.taskId);
    };
    void this.waitForTerminal(api.taskId).then(release, release);
  }

  takeCall(id: TaskId, fallback: ToolHookCall): ToolHookCall {
    const authorization = this.authorizations.get(id);
    this.authorizations.delete(id);
    return authorization?.call ?? fallback;
  }

  async validate(name: string, decision: ApprovedDecision, ctx: Context): Promise<void> {
    if ((await decision.pathsChanged()) || (decision.verify && !(await decision.verify())))
      throw new Error(`Permission denied for ${name}.`);
    ctx.abortSignal?.throwIfAborted();
    if (
      !this.permissions.enabled(name) ||
      ((decision.basis === "policy" || decision.basis === "intelligent") && !decision.isCurrent())
    ) {
      throw new Error(`Permission denied for ${name}.`);
    }
  }

  wrap(tool: ToolRegistration): ToolRegistration {
    const execute: ToolRegistration["execute"] = async (args, api, ctx) => {
      if (this.isDiscoveryTool(tool.name)) {
        if (this.permissions.mode === "deny-all")
          throw new Error(`Permission denied for ${tool.name}.`);
        ctx.abortSignal?.throwIfAborted();
        return tool.execute(args, api, ctx);
      }
      const approved = this.authorizations.get(api.taskId);
      if (!approved || approved.call.name !== tool.name)
        throw new Error(`Permission denied for ${tool.name}.`);
      if (!isJsonValue(args) || !args || typeof args !== "object" || Array.isArray(args))
        throw new Error(`Permission denied for ${tool.name}.`);
      const actual = copyJson(args, { omitUndefinedProperties: true });
      if (
        !actual ||
        typeof actual !== "object" ||
        Array.isArray(actual) ||
        !isDeepStrictEqual(actual, approved.call.arguments)
      )
        throw new Error(`Permission denied for ${tool.name}: arguments changed after approval.`);
      approved.call = { ...approved.call, arguments: actual };
      await this.timeline?.beforeTool(
        approved.call,
        approved.api,
        ctx,
        approved.decision.basis === "intelligent" ? true : undefined,
      );
      // Pi validated the arguments and recorded intent before reaching this boundary.
      // Check again after timeline I/O and immediately before tool code can run.
      await this.validate(tool.name, approved.decision, ctx);
      const release = approved.decision.trackLaunch?.();
      try {
        return await tool.execute(args, api, ctx);
      } finally {
        release?.();
      }
    };
    return { ...tool, execute };
  }
}
