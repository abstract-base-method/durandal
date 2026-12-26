import type { AgentRequest } from "@durandal/tools";
import type { Context } from "@earendil-works/chord/context";
import {
  type Conversation,
  type ConversationId,
  ConversationIdle,
} from "@earendil-works/pi-durable";
import { agentId } from "./agent-id.ts";

export interface Member {
  conversation: Conversation;
  parent?: string;
}

type Message = Extract<AgentRequest, { action: "direct" | "broadcast" }>;
type Members = ReadonlyMap<string, Member>;

// Broadcast to siblings and the descendants of every sibling, including the sender's children.
function inCohort(members: Members, member: Member, sender: Member): boolean {
  let current: Member | undefined = member;
  while (current) {
    if (current.parent === sender.parent) return true;
    current = current.parent ? members.get(current.parent) : undefined;
  }
  return false;
}

export async function deliver(
  members: Members,
  sender: Member,
  request: Message,
  ctx: Context,
): Promise<ConversationId[]> {
  const { action, message } = request;
  if (!message.trim()) throw new Error("Specify a message.");
  const from = agentId(sender.conversation.id);
  const recipients: ConversationId[] = [];
  for (const [id, member] of [...members]) {
    if (member === sender) continue;
    if (action === "direct" ? request.to !== id : !inCohort(members, member, sender)) continue;
    try {
      await member.conversation.submit(
        {
          type: "input",
          content: `[${action} from agent ${from}] ${message}`,
          whenBusy: "steer",
          whenIdle: "reject",
          entry: { kind: "durandal.message" },
        },
        ctx,
      );
      recipients.push(member.conversation.id);
    } catch (error) {
      // A peer may finish between taking the snapshot and admitting its message.
      if (!(error instanceof ConversationIdle)) throw error;
    }
  }
  if (!recipients.length && action === "direct") throw new Error("Unknown or inactive recipient.");
  return recipients;
}
