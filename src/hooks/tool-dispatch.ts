import { isDeepStrictEqual } from "node:util";
import type { Context } from "@earendil-works/chord/context";
import { copyJson, isJsonValue } from "@earendil-works/chord/json";
import type {
  HookApi,
  JsonObject,
  TaskId,
  ToolHookCall,
  ToolRegistration,
} from "@earendil-works/pi-durable";
import type { ToolServices } from "./defaults.ts";
import type { PermissionDecision, Permissions } from "./permissions.ts";

type ApprovedDecision = Extract<PermissionDecision, { kind: "allow" }>;

interface Authorization {
  call: ToolHookCall;
  api: HookApi;
  decision: ApprovedDecision;
  redirect?: ApprovedDecision;
}

export class ToolDispatch {
  private readonly authorizations = new Map<TaskId, Authorization>();

  private readonly permissions: Permissions;
  private readonly services: ToolServices;

  constructor(permissions: Permissions, services: ToolServices) {
    this.permissions = permissions;
    this.services = services;
  }

  approve(call: ToolHookCall, api: HookApi, decision: ApprovedDecision): void {
    const authorization = { call: structuredClone(call), api, decision };
    this.authorizations.set(api.taskId, authorization);
    const release = (): void => {
      if (this.authorizations.get(api.taskId) === authorization)
        this.authorizations.delete(api.taskId);
    };
    void this.services.waitForTerminal(api.taskId).then(release, release);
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
    if (!this.permissions.enabled(name) || !decision.isCurrent()) {
      throw new Error(`Permission denied for ${name}.`);
    }
  }

  // These destinations are only known after a redirect or a private transfer stage.
  // Bind the additional decision to the running task, never to model-supplied metadata.
  readonly authorize = async (
    id: TaskId,
    ctx: Context,
    request: { stage: "tree"; paths: string[] } | { stage: "redirect" | "page"; args: JsonObject },
  ): Promise<void> => {
    const approved = this.authorizations.get(id);
    if (!approved) throw new Error("No active tool authorization.");
    const { call, api, decision } = approved;
    const { name } = call;
    await this.validate(name, decision, ctx);
    if (this.permissions.mode === "allow-all") return;
    if (request.stage === "tree") {
      if (name !== "copy_to_container" && name !== "extract_container_files")
        throw new Error("Unexpected transfer approval.");
      await this.permissions.confirm(
        { ...call, arguments: { ...call.arguments, protectedPaths: request.paths } },
        api,
        ctx,
        "Protected files in this transfer",
      );
    } else {
      if (name !== "web_get") throw new Error("Unexpected web approval.");
      const { args } = request;
      if (approved.redirect) await this.validate(name, approved.redirect, ctx);
      if (request.stage === "page") {
        const page = args["page"];
        if (typeof page !== "string") throw new Error("Missing page text.");
        if (this.permissions.inspectWeb({ page })) {
          const preview = this.permissions.inspectWeb(args);
          if (!preview) throw new Error("Cannot redact page.");
          await this.permissions.confirm(
            { ...call, arguments: preview },
            api,
            ctx,
            "Sensitive page excerpt for the calling model",
          );
        }
      } else {
        const previous = (approved.redirect ?? decision).arguments["url"];
        const next = args["url"];
        if (typeof previous !== "string" || typeof next !== "string")
          throw new Error("Missing URL.");
        if (
          new URL(previous).origin !== new URL(next).origin ||
          this.permissions.inspectWeb({ url: next })
        ) {
          const redirect = await this.permissions.check(
            { name, type: "toolCall", id: call.id, arguments: args },
            api,
            ctx,
          );
          if (redirect.kind === "deny") throw new Error(redirect.block);
          approved.redirect = redirect;
        }
      }
      if (approved.redirect) await this.validate(name, approved.redirect, ctx);
    }
    await this.validate(name, decision, ctx);
  };

  wrap(tool: ToolRegistration): ToolRegistration {
    const execute: ToolRegistration["execute"] = async (args, api, ctx) => {
      if (this.services.isDiscoveryTool(tool.name)) {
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
      await this.services.timeline?.beforeTool(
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
