import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { contentText } from "@earendil-works/pi-ai";
import {
  type ConversationId,
  type Cursor,
  type Harness,
  LiveDoc,
  ROOT_CONVERSATION_ID,
  type Tx,
} from "@earendil-works/pi-durable";
import { agentId } from "./agent-id.ts";
import { ModelCatalog } from "./catalog.ts";
import { history } from "./history.ts";
import type { AgentNode, AgentView } from "./session.ts";

interface Tree {
  nodes: AgentNode[];
  id: ConversationId;
}

// The ownership records survive tool completion, context resets and process restarts.
export async function readAgents(harness: Harness, selected: string): Promise<AgentView> {
  const { nodes, id } = await harness.commit(async (tx: Tx): Promise<Tree> => {
    const tree: Tree = { nodes: [], id: ROOT_CONVERSATION_ID };
    let cursor: Cursor | undefined;
    do {
      const page = await tx.scanConversations({}, 128, cursor);
      for (const { id, owner } of page.items) {
        if (id !== ROOT_CONVERSATION_ID && !owner) continue;
        const name = agentId(id);
        tree.nodes.push({ name, parent: owner && agentId(owner.conversationId) });
        if (name === selected) tree.id = id;
      }
      cursor = page.next;
    } while (cursor);
    return tree;
  }, ctx);
  const current = await harness.conversation(id, ctx);
  if (!current) throw new Error("Missing agent conversation.");
  const state = await harness.snapshot(LiveDoc, id, ctx);
  const model = (await current.agent(ctx)).model;
  return {
    nodes,
    selected: agentId(id),
    model: model && ModelCatalog.nameOf(model),
    lines: history(await current.context(ctx)),
    partial: contentText(state?.generation?.message?.content ?? []),
    running: Boolean(state?.run),
  };
}
