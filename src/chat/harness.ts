import { createHooks } from "@durandal/hooks";
import type { Approvals } from "@durandal/hooks/approvals";
import {
  agentInstructions,
  createTools,
  discoverTools,
  isDiscoveryTool,
  type Transit,
  withDiscovery,
} from "@durandal/tools";
import type { Questions } from "@durandal/tools/questions";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import type { Models } from "@earendil-works/pi-ai/models";
import {
  type Conversation,
  createRegistry,
  defineExtension,
  Harness,
  type Storage,
  type ToolRegistration,
} from "@earendil-works/pi-durable";
import { agentTask } from "./agent-task.ts";
import { Agents } from "./agents.ts";
import { limitCompletions } from "./completion-limit.ts";
import { developer } from "./instructions.ts";
import type { ChatOptions } from "./options.ts";
import { Timeline } from "./timeline.ts";

export interface ActiveSession {
  harness: Harness;
  root: Conversation;
  agents: Agents;
}

export interface Runtime {
  permissions: Approvals;
  questions: Questions;
  timeline: Timeline;
  resetSession(): void;
  open(storage: Storage): Promise<ActiveSession>;
}

export async function createRuntime(
  providers: Models,
  options: ChatOptions,
  base: string,
): Promise<Runtime> {
  const timeline = new Timeline(await agentInstructions(base));
  const { models, permissions, registrations } = createHooks(
    limitCompletions(providers, options.maxConcurrentCompletions),
    options.permissions,
    options.hooks,
    timeline.hooks,
    base,
    isDiscoveryTool,
  );
  const questions: Questions = { prompt: undefined };
  let agents: Agents | undefined;
  const transit: Transit = async (...args) => {
    if (!agents) throw new Error("No active session.");
    return agents.execute(...args);
  };
  const enabled = (name: string): boolean => permissions.enabled(name);
  const tools = options.tools ?? [
    ...createTools(questions, transit, timeline.onRead),
    ...(options.discoverTools ? await discoverTools(enabled, options.signal) : []),
  ];
  const registry = createRegistry();
  function register(): void {
    registry.install(
      defineExtension({
        name: "durandal",
        tools:
          permissions.mode === "deny-all"
            ? []
            : withDiscovery(tools.filter((tool: ToolRegistration): boolean => enabled(tool.name))),
        tasks: [agentTask],
        sections: [developer],
        hooks: registrations,
      }),
    );
  }
  register();
  permissions.changed = register;
  return {
    permissions,
    questions,
    timeline,
    resetSession(): void {
      agents = undefined;
      delete timeline.root;
      permissions.resetSession();
    },
    async open(storage: Storage): Promise<ActiveSession> {
      const harness = await Harness.open(
        storage,
        { models, registry, settings: { toolExecution: "sequential" } },
        ctx,
      );
      try {
        const root = await harness.root(ctx);
        agents = new Agents(harness, root, timeline);
        timeline.root = root;
        return { harness, root, agents };
      } catch (error) {
        await harness.close(ctx);
        throw error;
      }
    },
  };
}
