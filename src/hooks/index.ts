import type { Models } from "@earendil-works/pi-ai/models";
import { withClientIdentity } from "@earendil-works/pi-ai/utils/identity";
import type { HookRegistration, ToolRegistration } from "@earendil-works/pi-durable";
import type { AccessChecks } from "./access-checks.ts";
import { CompletionStream } from "./completion-stream.ts";
import { registerHooks, type ToolServices, type ToolTimeline } from "./defaults.ts";
import type { ChatHooks } from "./handlers.ts";
import { Permissions } from "./permissions.ts";
import type { Policy } from "./policy.ts";
import { ToolDispatch } from "./tool-dispatch.ts";
import { ToolRounds } from "./tool-round.ts";

export { promptHookMessages } from "./handlers.ts";
export type { PermissionDecision, PermissionReviewer, ReviewDecision } from "./permissions.ts";
export { defaultPolicy, permissionModes, toolRules } from "./policy.ts";
export type { ToolTimeline };

interface SessionHooks {
  models: Models;
  permissions: Permissions;
  registrations: HookRegistration[];
  batch: ToolRounds["batch"];
  authorize: ToolDispatch["authorize"];
  wrap(tool: ToolRegistration): ToolRegistration;
}

interface HookOptions extends ToolServices {
  policy?: Policy;
  handlers?: ChatHooks;
  base?: string;
  checks: AccessChecks;
}

export function createHooks(models: Models, options: HookOptions): SessionHooks {
  const { policy, handlers = {}, base, checks, waitForTerminal } = options;
  const permissions = new Permissions(checks, policy, base);
  const { preCompletion } = handlers;
  const rounds = new ToolRounds(waitForTerminal);
  permissions.onApproval = rounds.approval;
  const { batch } = rounds;
  const dispatch = new ToolDispatch(permissions, options);
  const authorize = dispatch.authorize;
  const wrap = (tool: ToolRegistration): ToolRegistration => dispatch.wrap(tool);
  const registrations = registerHooks(handlers, permissions, rounds, dispatch, options);
  if (!preCompletion) return { models, permissions, registrations, batch, authorize, wrap };
  const wrapped = withClientIdentity(models, {});
  wrapped.streamSimple = (...args: Parameters<Models["streamSimple"]>): CompletionStream =>
    new CompletionStream(models.streamSimple(...args), preCompletion);
  return { models: wrapped, permissions, registrations, batch, authorize, wrap };
}
