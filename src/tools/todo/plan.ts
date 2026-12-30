import { arr, obj, oneOf, opt, type Static, str } from "@earendil-works/pi-schema";

export const id = str({ pattern: "^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$", maxLength: 64 });
export const status = oneOf(["pending", "in_progress", "done"]);
const task = obj({
  id,
  task: str({ pattern: "\\S", maxLength: 4096 }),
  parent: opt(id),
  dependsOn: opt(arr(id, { maxItems: 128 })),
  status: opt(status),
});
export const tasks = arr(task, { maxItems: 128 });
export type Task = Static<typeof task>;

type Progress = { status: Static<typeof status>; blockedBy: string[] };

// Groups wait for their children. Each child inherits the prerequisites of all
// its ancestors, so check cycles on the combined graph, not just dependsOn.
export function plan(items: readonly Task[]): { tasks: (Task & Progress)[]; ready: string[] } {
  const byId = new Map<string, Task>();
  const children = new Map<string, Task[]>();
  for (const item of items) {
    if (byId.has(item.id)) throw new Error(`Duplicate todo ID: ${item.id}.`);
    byId.set(item.id, item);
    if (item.parent) {
      const siblings = children.get(item.parent) ?? [];
      siblings.push(item);
      children.set(item.parent, siblings);
    }
  }
  function lookup(key: string): Task {
    const item = byId.get(key);
    if (!item) throw new Error(`Unknown todo ID: ${key}.`);
    return item;
  }
  const visiting = new Set<string>();
  const progress = new Map<string, Progress>();
  function resolve(item: Task): Progress {
    const key = item.id;
    const known = progress.get(key);
    if (known) return known;
    if (visiting.has(key)) throw new Error(`Todo dependency cycle at ${key}.`);
    visiting.add(key);
    const prerequisites = new Set<string>();
    const ancestors = new Set<string>();
    let current: Task | undefined = item;
    while (current) {
      if (ancestors.has(current.id)) throw new Error(`Todo parent cycle at ${current.id}.`);
      ancestors.add(current.id);
      for (const dep of current.dependsOn ?? []) prerequisites.add(dep);
      current = current.parent ? lookup(current.parent) : undefined;
    }
    const blockedBy = [...prerequisites].filter(
      (dep: string): boolean => resolve(lookup(dep)).status !== "done",
    );
    const group = children.get(key);
    let state = item.status ?? "pending";
    if (group) {
      if (item.status !== undefined)
        throw new Error(`Omit status for group ${key}; it follows its children.`);
      const parts = group.map(resolve);
      if (parts.every((part: Progress): boolean => part.status === "done")) state = "done";
      else if (parts.some((part: Progress): boolean => part.status !== "pending"))
        state = "in_progress";
    }
    if (blockedBy.length && state !== "pending")
      throw new Error(`Todo ${key} is blocked by ${blockedBy.join(", ")}.`);
    visiting.delete(key);
    const result = { status: state, blockedBy };
    progress.set(key, result);
    return result;
  }
  const ready: string[] = [];
  const view = items.map((item: Task): Task & Progress => {
    const result = resolve(item);
    if (!children.has(item.id) && result.status === "pending" && !result.blockedBy.length)
      ready.push(item.id);
    return { ...item, ...result };
  });
  return { tasks: view, ready };
}
