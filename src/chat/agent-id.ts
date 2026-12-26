import { type ConversationId, ROOT_CONVERSATION_ID } from "@earendil-works/pi-durable";

export function agentId(id: ConversationId): string {
  return id === ROOT_CONVERSATION_ID ? "root" : `agent-${id}`;
}
