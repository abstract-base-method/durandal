import type { Models } from "@earendil-works/pi-ai/models";
import { withClientIdentity } from "@earendil-works/pi-ai/utils/identity";
import type {
  HookRegistration,
  JsonObject,
  TaskId,
  ToolRegistration,
} from "@earendil-works/pi-durable";
import { CompletionStream } from "./completion-stream.ts";
import { defaults, registerHooks, type ToolTimeline } from "./defaults.ts";
import type { ChatHooks } from "./handlers.ts";
import { Permissions } from "./permissions.ts";
import type { Policy } from "./policy.ts";
import { ToolDispatch } from "./tool-dispatch.ts";
import { ToolRounds } from "./tool-round.ts";

export { promptHookMessages } from "./handlers.ts";
export type { PermissionDecision, ReviewDecision } from "./permissions.ts";
export { defaultPolicy, permissionModes, toolRules } from "./policy.ts";
export type { ToolTimeline };

interface SessionHooks {
  models: Models;
  permissions: Permissions;
  registrations: HookRegistration[];
  batch: ToolRounds["batch"];
  wrap(tool: ToolRegistration): ToolRegistration;
}

interface HookOptions {
  policy?: Policy;
  handlers?: ChatHooks;
  timeline?: ToolTimeline;
  base?: string;
  isDiscoveryTool(name: string): boolean;
  approvalDetails?(name: string): JsonObject | undefined;
  instructionRead?(canonicalPath: string): boolean;
  waitForTerminal(id: TaskId): Promise<void>;
}

export function createHooks(models: Models, options: HookOptions): SessionHooks {
  const {
    policy,
    handlers = defaults,
    timeline,
    base,
    isDiscoveryTool,
    approvalDetails,
    instructionRead,
    waitForTerminal,
  } = options;
  const permissions = new Permissions(policy, base, instructionRead);
  const { preCompletion } = handlers;
  const rounds = new ToolRounds(waitForTerminal);
  permissions.onApproval = rounds.approval;
  const { batch } = rounds;
  const dispatch = new ToolDispatch(permissions, timeline, isDiscoveryTool, waitForTerminal);
  const wrap = (tool: ToolRegistration): ToolRegistration => dispatch.wrap(tool);
  const registrations = registerHooks(
    handlers,
    permissions,
    rounds,
    dispatch,
    timeline,
    isDiscoveryTool,
    approvalDetails,
  );
  if (!preCompletion) return { models, permissions, registrations, batch, wrap };
  const wrapped = withClientIdentity(models, {});
  wrapped.streamSimple = (...args: Parameters<Models["streamSimple"]>): CompletionStream =>
    new CompletionStream(models.streamSimple(...args), preCompletion);
  return { models: wrapped, permissions, registrations, batch, wrap };
}
