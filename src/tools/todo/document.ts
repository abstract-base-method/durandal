import { type ConversationId, defineDoc, type Tx } from "@earendil-works/pi-durable";
import type { ToolContext, ToolExecutionApi } from "../core/index.ts";
import type { Task } from "./plan.ts";

export type Assignment = { id: string; agent: ConversationId };
type Todos = { tasks: Task[]; assignments?: Assignment[] };
export const todoDocument = defineDoc<Todos>({
  kind: "durandal.todo",
  scope: "conversation",
  version: 1,
  history: "latest",
  fork: "current",
  initial: (): Todos => ({ tasks: [] }),
  checkpointWhen: (): boolean => true,
});

// The nested subagent tool is owned by the delegating tool. Use its memo, not
// model-supplied arguments or the (possibly truncated/edited) tool result.
export const assignmentMemo = "durandal.todo.assignment";

export async function assignTodoAgent(
  api: ToolExecutionApi,
  agent: ConversationId,
  ctx: ToolContext,
): Promise<string | undefined> {
  const owner = (await api.getTask(api.taskId, ctx))?.owner;
  if (owner === undefined) return undefined;
  const id = (await api.getTask(owner, ctx))?.memos?.[assignmentMemo];
  if (typeof id !== "string") return undefined;
  await api.commit(async (tx: Tx): Promise<void> => {
    const state = await tx.doc(todoDocument, api.conversationId);
    state.assignments ??= [];
    state.assignments.push({ id, agent });
  }, ctx);
  return id;
}
