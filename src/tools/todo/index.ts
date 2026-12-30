import type { Tx } from "@earendil-works/pi-durable";
import { bool, compile, obj, oneOf, opt, str, union } from "@earendil-works/pi-schema";
import type { ToolExecutor } from "../core/index.ts";
import { diagnostics, text } from "../use/invoke.ts";
import { type Assignment, assignmentMemo, todoDocument } from "./document.ts";
import { id, plan, status, type Task, tasks } from "./plan.ts";

const model = str({ pattern: "\\S" });
const delegation = { model: opt(model), background: opt(bool()) };
const parameters = obj({
  action: oneOf(["list", "set", "update", "delegate"]),
  tasks: opt(tasks),
  id: opt(id),
  status: opt(status),
  ...delegation,
});
const actions = compile(
  union([
    obj({ action: oneOf(["list"]) }),
    obj({ action: oneOf(["set"]), tasks }),
    obj({ action: oneOf(["update"]), id, status }),
    obj({ action: oneOf(["delegate"]), id, ...delegation }),
  ]),
);

const execute: ToolExecutor<typeof parameters, undefined> = async (request, _service, ctx, api) => {
  if (!actions.check(request))
    throw new Error(
      "Use list, set with tasks, update with id and status, or delegate with id and optional model and background flag.",
    );
  const current = (await api.snapshot(todoDocument, api.conversationId, ctx))?.tasks ?? [];
  if (request.action === "list") return JSON.stringify(plan(current));

  async function save(items: Task[], delegate?: () => Promise<string>): Promise<string> {
    // Validate the entire proposed plan before starting work or committing any change.
    const output = JSON.stringify(plan(items));
    if (Buffer.byteLength(output) > 48 * 1024)
      throw new Error("Shorten the todo plan to fit 48 KiB.");
    const result = await delegate?.();
    await api.commit(async (tx: Tx): Promise<void> => {
      const state = await tx.doc(todoDocument, api.conversationId);
      if (request.action === "set" && state.assignments) {
        const previous = new Map(
          current.map((task: Task): [string, string] => [task.id, task.task]),
        );
        const kept = new Set(
          items
            .filter((task: Task): boolean => previous.get(task.id) === task.task)
            .map((task: Task): string => task.id),
        );
        state.assignments = state.assignments.filter(({ id }: Assignment): boolean => kept.has(id));
      }
      state.tasks = items;
    }, ctx);
    return result ?? output;
  }

  if (request.action === "set") return save(request.tasks);
  const item = current.find((entry: Task): boolean => entry.id === request.id);
  if (!item) throw new Error(`Unknown todo ID: ${request.id}.`);
  const next = request.action === "update" ? request.status : "in_progress";
  const updated = current.map(
    (entry: Task): Task => (entry.id === item.id ? { ...item, status: next } : entry),
  );
  if (request.action === "update") return save(updated);
  if (!plan(current).ready.includes(item.id))
    throw new Error(`Todo ${item.id} is not ready. Delegate only a pending, unblocked leaf.`);
  // Planning is always allowed, but delegation goes through the normal hooks,
  // model selection and permissions, never straight to agent transit.
  return save(updated, async (): Promise<string> => {
    await api.memo(assignmentMemo, item.id, ctx);
    const result = await api.executeTool(
      "subagent",
      {
        action: request.background ? "launch" : "spawn",
        task: item.task,
        ...(request.model !== undefined && { model: request.model }),
      },
      ctx,
    );
    if (result.isError)
      throw new Error(diagnostics(result) || text(result.structuredOutput) || "Delegation failed.");
    return text(result.structuredOutput);
  });
};

export const todoTool = {
  name: "todo",
  description:
    "Use for complex work. Set replaces the full tasks array (empty clears); list shows blockers and ready IDs; update sets a leaf's status. Omit status on groups: they track children, which inherit group dependencies. Delegate a ready id to a subagent with the current model or a same-provider model ID. It receives the task text only. Waits by default; for parallel work set background=true and use subagent wait with the returned agent id. Review results before updating in_progress to done.",
  parameters,
  execute,
};
