import type { ToolTimeline } from "@durandal/hooks";
import type { InstructionFile, SearchLaunchObserver } from "@durandal/tools";
import { type Context, BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import {
  type Conversation,
  type ConversationId,
  defineEntry,
  type EntryDraft,
  type HookApi,
  LiveDoc,
  type ToolExecutionResult,
  type ToolHookCall,
  type Tx,
} from "@earendil-works/pi-durable";
import { agentId } from "./agent-id.ts";
import type { AgentMessage, GoalInput, ServiceLine, ToolLine } from "./line.ts";
import {
  boundTimelineArguments,
  boundTimelineDiagnostics,
  boundTimelineOutput,
  boundTimelineText,
  timelineLimits,
} from "./timeline-limits.ts";

export {
  boundTimelineArguments,
  boundTimelineDiagnostics,
  boundTimelineOutput,
  boundTimelineText,
  timelineLimits,
} from "./timeline-limits.ts";

export const goalEvent = defineEntry<{ goal: GoalInput }>("durandal.goal");
export const messageEvent = defineEntry<AgentMessage>("durandal.transit");
export const serviceLaunchEvent = defineEntry<ServiceLine>("durandal.service-launch");

type ToolEvent = Omit<ToolLine, "role" | "order"> & { task: number };
export const toolEvent = defineEntry<ToolEvent>("durandal.tool");

export class Timeline {
  launch: InstructionFile;

  constructor(launch: InstructionFile) {
    this.launch = launch;
  }

  root?: Conversation;
  changed?: () => void;
  todosChanged?: () => void;

  private async append(entry: EntryDraft, ids: ConversationId[]): Promise<void> {
    const root = this.root;
    if (!root) return;
    await root.commit(async (tx: Tx): Promise<void> => {
      for (const id of new Set([root.id, ...ids])) await tx.appendEntry(id, entry);
    }, ctx);
    this.changed?.();
  }

  async message(
    sender: ConversationId,
    recipients: ConversationId[],
    mode: AgentMessage["mode"],
    text: string,
  ): Promise<void> {
    const data: AgentMessage = {
      role: "agent",
      from: agentId(sender),
      recipients: recipients.map(agentId),
      mode,
      text: boundTimelineText(text, timelineLimits.agentMessageCharacters),
    };
    await this.append({ kind: messageEvent.kind, data }, [sender, ...recipients]);
  }

  readonly searchLaunch: SearchLaunchObserver = async (launch, conversationId) => {
    const data: ServiceLine = {
      ...launch,
      role: "service",
      agent: agentId(conversationId),
      service: "searxng",
      text: `durandal started SearXNG container ${launch.containerId} via ${launch.runtime}`,
    };
    await this.append({ kind: serviceLaunchEvent.kind, data }, [conversationId]);
  };

  private async record(
    call: ToolHookCall,
    api: HookApi,
    result?: ToolExecutionResult,
    intelligentlyApproved?: true,
  ): Promise<undefined> {
    // Nested calls already have individual lines, with the approved arguments.
    const { calls } = call.arguments;
    if (call.name === "use" && Array.isArray(calls) && (!result || result.output?.length))
      return undefined;
    const output = boundTimelineOutput(result);
    const diagnostics = boundTimelineDiagnostics(result?.diagnostics);
    // A command can produce output before failing. Keep its exit status visible too.
    const text =
      output && result?.isError && diagnostics
        ? `${diagnostics}\n${output}`
        : output || diagnostics || "";
    // The root sees mirrored child calls without the child's assistant entry.
    const live =
      api.conversationId === this.root?.id
        ? undefined
        : await api.snapshot(LiveDoc, api.conversationId, ctx);
    const details = result?.details;
    const { diff } =
      details && typeof details === "object" && !Array.isArray(details) ? details : {};
    const data: ToolEvent = {
      task: api.taskId,
      ...(typeof diff === "string" &&
        !result?.isError && { diff: boundTimelineText(diff, timelineLimits.diffCharacters) }),
      ...(intelligentlyApproved && { intelligentlyApproved }),
      ...(live?.run && live.tools && live.tools.length > 1 ? { group: live.run.taskId } : {}),
      agent: agentId(api.conversationId),
      name: boundTimelineText(call.name, timelineLimits.toolNameCharacters),
      args: boundTimelineArguments(call.arguments),
      status: !result ? "running" : result.isError ? "error" : "done",
      text: boundTimelineText(
        text,
        timelineLimits.outputCharacters + timelineLimits.diagnosticCharacters + 1,
      ),
    };
    await this.append({ kind: toolEvent.kind, data }, [api.conversationId]);
    if (call.name === "todo" && result) this.todosChanged?.();
    return undefined;
  }

  readonly hooks: ToolTimeline = {
    beforeTool: (
      call: ToolHookCall,
      api: HookApi,
      _context: Context,
      approved?: true,
    ): Promise<undefined> => this.record(call, api, undefined, approved),
    afterTool: (
      call: ToolHookCall,
      result: ToolExecutionResult,
      api: HookApi,
    ): Promise<undefined> => this.record(call, api, result),
  };
}
