import { createHooks } from "@durandal/hooks";
import type { Approvals } from "@durandal/hooks/approvals";
import {
  agentInstructions,
  createTools,
  discoverTools,
  isDiscoveryTool,
  type Transit,
  WebPolicy,
  withDiscovery,
} from "@durandal/tools";
import type { Questions } from "@durandal/tools/questions";
import { type Context, BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import type { Models } from "@earendil-works/pi-ai/models";
import {
  type Conversation,
  createRegistry,
  defineExtension,
  Harness,
  type HookApi,
  type Storage,
  type ToolHookCall,
  type ToolRegistration,
} from "@earendil-works/pi-durable";
import { agentTask } from "./agent-task.ts";
import { Agents } from "./agents.ts";
import { limitCompletions } from "./completion-limit.ts";
import { DecisionModel } from "./decision-model.ts";
import { developer } from "./instructions.ts";
import type { ChatOptions } from "./options.ts";
import { reviewPermission } from "./permission-review.ts";
import { discoverSkills, skillSection } from "./skills.ts";
import { Timeline } from "./timeline.ts";
import { writeDiff } from "./write-diff.ts";

export interface ActiveSession {
  harness: Harness;
  root: Conversation;
  agents: Agents;
}

export interface Runtime {
  models: Models;
  decision: DecisionModel;
  permissions: Approvals;
  questions: Questions;
  timeline: Timeline;
  readonly skills: ReadonlyMap<string, string>;
  resetSession(): void;
  open(storage: Storage): Promise<ActiveSession>;
}

export async function createRuntime(
  providers: Models,
  options: ChatOptions,
  base: string,
): Promise<Runtime> {
  const timeline = new Timeline(await agentInstructions(base));
  const { models, permissions, registrations, batch } = createHooks(
    limitCompletions(providers, options.maxConcurrentCompletions),
    options.permissions,
    options.hooks,
    timeline.hooks,
    base,
    isDiscoveryTool,
  );
  const decision = new DecisionModel(
    models,
    (): boolean => permissions.usesDecisionModel,
    options.decisionModel,
  );
  permissions.review = async (
    call: ToolHookCall,
    api: HookApi,
    context: Context,
  ): Promise<boolean> => {
    const { root } = timeline;
    if (!root) throw new Error("No active session.");
    try {
      return await reviewPermission(await decision.require(), root, base, call, api, context);
    } catch {
      context.abortSignal?.throwIfAborted();
      if (!permissions.usesDecisionModel) return false;
      const failure = decision.fail(
        `Intelligent permissions could not use decision model ${decision.name}. Check provider access or use --permissions ask.`,
      );
      // Pi converts a thrown hook error to a tool result. Stop the whole run instead.
      void root.abort(ctx).catch((): void => {});
      throw failure;
    }
  };
  const questions: Questions = { prompt: undefined };
  let agents: Agents | undefined;
  const transit: Transit = async (...args) => {
    if (!agents) throw new Error("No active session.");
    return agents.execute(...args);
  };
  const enabled = (name: string): boolean => permissions.enabled(name);
  const web = new WebPolicy(options.web);
  const tools = options.tools ?? [
    ...createTools(questions, transit, timeline.onRead, writeDiff, web),
    ...(options.discoverTools ? await discoverTools(enabled, options.signal, web) : []),
  ];
  const skills = options.tools ? [] : await discoverSkills(base, options.signal);
  const catalog = new Map<string, string>();
  for (const skill of skills) catalog.set(skill.name, skill.description);
  const availableSkills = skillSection(skills);
  const registry = createRegistry();
  function register(): void {
    registry.install(
      defineExtension({
        name: "durandal",
        tools:
          permissions.mode === "deny-all"
            ? []
            : withDiscovery(
                tools.filter((tool: ToolRegistration): boolean => enabled(tool.name)),
                batch,
              ),
        tasks: [agentTask],
        sections: [developer, availableSkills],
        hooks: registrations,
      }),
    );
  }
  register();
  permissions.changed = (): void => {
    decision.validate();
    register();
  };
  return {
    models,
    decision,
    permissions,
    questions,
    timeline,
    get skills(): ReadonlyMap<string, string> {
      return enabled("read_file") ? catalog : new Map();
    },
    resetSession(): void {
      agents = undefined;
      delete timeline.root;
      decision.reset();
      permissions.resetSession();
    },
    async open(storage: Storage): Promise<ActiveSession> {
      // Start discovery wrappers together so the hooks can collect the whole
      // round's approvals. ToolRounds releases actual tool executions in order.
      const harness = await Harness.open(
        storage,
        { models, registry, settings: { toolExecution: "parallel" } },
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
