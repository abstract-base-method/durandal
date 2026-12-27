import type { Models } from "@earendil-works/pi-ai/models";
import { withClientIdentity } from "@earendil-works/pi-ai/utils/identity";
import type { HookRegistration } from "@earendil-works/pi-durable";
import { CompletionStream } from "./completion-stream.ts";
import { defaults, registerHooks, type ToolTimeline } from "./defaults.ts";
import type { ChatHooks } from "./handlers.ts";
import { Permissions } from "./permissions.ts";
import type { Policy } from "./policy.ts";
import { ToolRounds } from "./tool-round.ts";

export { defaultPolicy, permissionModes, toolRules } from "./policy.ts";
export type { ToolTimeline };

interface SessionHooks {
  models: Models;
  permissions: Permissions;
  registrations: HookRegistration[];
  batch: ToolRounds["batch"];
}

export function createHooks(
  models: Models,
  policy?: Policy,
  handlers: ChatHooks = defaults,
  timeline?: ToolTimeline,
  base?: string,
  isDiscoveryTool?: (name: string) => boolean,
): SessionHooks {
  const permissions = new Permissions(policy, base);
  const { preCompletion } = handlers;
  const rounds = new ToolRounds(permissions);
  const { batch } = rounds;
  const registrations = registerHooks(handlers, permissions, rounds, timeline, isDiscoveryTool);
  if (!preCompletion) return { models, permissions, registrations, batch };
  // Use a forwarding Models instance so the shared provider collection stays untouched.
  const wrapped = withClientIdentity(models, {});
  wrapped.streamSimple = (...args: Parameters<Models["streamSimple"]>): CompletionStream =>
    new CompletionStream(models.streamSimple(...args), preCompletion);
  return { models: wrapped, permissions, registrations, batch };
}
