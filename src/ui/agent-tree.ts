import type { AgentNode, TodoNode } from "../chat/session.ts";
import { style } from "./style.ts";
import { Tree, type TreeNode } from "./tree.ts";

// Grouping for display never changes real ownership or messaging relationships.
export function agentTree(agents: readonly AgentNode[], todos: readonly TodoNode[]): Tree {
  const tasks = new Map<string, TodoNode>();
  const assignments = new Map<string, TodoNode>();
  for (const task of todos) {
    tasks.set(task.key, task);
    for (const agent of task.agents) assignments.set(agent.name, task);
  }
  const nodes = new Map<string, TreeNode>();
  for (const agent of agents) {
    const task = assignments.get(agent.name);
    if (!task || task.owner !== agent.parent) {
      nodes.set(agent.name, agent);
      continue;
    }
    const groups: TodoNode[] = [];
    let parent = task.parent && tasks.get(task.parent);
    while (parent && parent.owner === task.owner) {
      groups.push(parent);
      parent = parent.parent && tasks.get(parent.parent);
    }
    let branch = task.owner;
    for (const group of groups.reverse()) {
      nodes.set(group.key, {
        name: group.key,
        parent: branch,
        agent: task.owner,
        label: style.singleLine(group.task),
      });
      branch = group.key;
    }
    nodes.set(agent.name, {
      ...agent,
      parent: branch,
      label: `${agent.name} · ${style.singleLine(task.task)}`,
    });
  }
  return new Tree([...nodes.values()]);
}
