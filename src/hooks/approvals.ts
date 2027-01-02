import type { ConversationId, ToolHookCall } from "@earendil-works/pi-durable";
import type { Approval } from "./decision.ts";
import type { Policy } from "./policy.ts";

export type SessionScope =
  "once" | "container" | "image" | "path" | "transfer" | "origin" | "origin-query";

export interface Approvals {
  readonly modes: readonly Policy["mode"][];
  setMode(mode: string): void;
  readonly mode: Policy["mode"];
  readonly usesDecisionModel: boolean;
  prompt:
    | ((
        call: ToolHookCall,
        signal?: AbortSignal,
        agent?: ConversationId,
        base?: string,
        scope?: SessionScope,
        reason?: string,
      ) => Promise<Approval>)
    | undefined;
}
