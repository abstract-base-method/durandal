import { todoDocument, todoPlan } from "@durandal/tools";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { type ConversationId, ROOT_CONVERSATION_ID } from "@earendil-works/pi-durable";
import { agentId } from "./agent-id.ts";
import type { ActiveSession } from "./harness.ts";
import type { TodoNode } from "./session.ts";

// Follow assignments, not the transcript. Separate conversations may reuse IDs.
export async function readTodos({ harness, agents }: ActiveSession): Promise<TodoNode[]> {
  const nodes: TodoNode[] = [];
  const owners = new Map<ConversationId, string | undefined>([[ROOT_CONVERSATION_ID, undefined]]);
  for (const [conversation, parent] of owners) {
    const state = await harness.snapshot(todoDocument, conversation, ctx);
    if (!state?.tasks.length) continue;
    const owner = agentId(conversation);
    const workers = new Map<string, TodoNode["agents"]>();
    for (const { id, agent } of state.assignments ?? []) {
      const group = workers.get(id) ?? [];
      const name = agentId(agent);
      group.push({ name, working: agents.isActive(name) });
      workers.set(id, group);
      owners.set(agent, `${owner}:${id}`);
    }
    for (const item of todoPlan(state.tasks).tasks) {
      nodes.push({
        ...item,
        owner,
        key: `${owner}:${item.id}`,
        parent: item.parent ? `${owner}:${item.parent}` : parent,
        agents: workers.get(item.id) ?? [],
      });
    }
  }
  return nodes;
}
