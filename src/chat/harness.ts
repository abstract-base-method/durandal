import { join } from "node:path";
import { createHooks, promptHookMessages } from "@durandal/hooks";
import type { Approvals } from "@durandal/hooks/approvals";
import type { PromptHook } from "@durandal/hooks/handlers";
import {
  checkWritePath,
  createTools,
  discoverTools,
  type InstructionFile,
  isDiscoveryTool,
  protectedWrite,
  SessionTimers,
  sensitivePath,
  type Transit,
  todo,
  WebPolicy,
  withDiscovery,
} from "@durandal/tools";
import type { Questions } from "@durandal/tools/questions";
import { type Context, BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { copyJson } from "@earendil-works/chord/json";
import type { Models } from "@earendil-works/pi-ai/models";
import {
  CompactionTask,
  type Conversation,
  type ConversationId,
  createRegistry,
  defineExtension,
  Harness,
  type JsonObject,
  type Storage,
  type TaskId,
  type ToolExecutionApi,
  type ToolRegistration,
  type Tx,
} from "@earendil-works/pi-durable";
import { agentId } from "./agent-id.ts";
import { agentTask } from "./agent-task.ts";
import { Agents } from "./agents.ts";
import { limitCompletions } from "./completion-limit.ts";
import { DecisionModel } from "./decision-model.ts";
import { answerEvent, IntentLedger } from "./intent-ledger.ts";
import { createModelGateway } from "./model-gateway.ts";
import type { ChatOptions } from "./options.ts";
import { createReviewer } from "./permission-reviewer.ts";
import { ProjectInstructions } from "./project-instructions.ts";
import { removeHistoricalPromptGuidance, sanitizePromptGuidance } from "./prompt-sections.ts";
import { projectPromptProvenance } from "./provenance.ts";
import { discoverSkills, skillCatalog } from "./skills.ts";
import { Timeline } from "./timeline.ts";
import { goalReviewLimit } from "./turn-budget.ts";
import { inspectWeb } from "./web-permissions.ts";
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
  intent: IntentLedger;
  readonly goalReviewLimit: number;
  readonly skills: ReadonlyMap<string, string>;
  resetSession(): void;
  open(storage: Storage): Promise<ActiveSession>;
}

export async function createRuntime(
  providers: Models,
  options: ChatOptions,
  base: string,
): Promise<Runtime> {
  const intent = new IntentLedger();
  const reviewLimit = goalReviewLimit(options.turnBudget);
  const timeline = new Timeline({ path: join(base, "AGENTS.md"), text: "" });
  const approvalDetails = new Map<string, JsonObject>();
  let activeHarness: Harness | undefined;
  const projectInstructions = new ProjectInstructions({
    base,
    conversation: async (id: ConversationId, context: Context): Promise<Conversation | undefined> =>
      activeHarness?.conversation(id, context),
    onRoot: (file: InstructionFile): void => {
      timeline.launch = file;
    },
    changed: (): void => timeline.changed?.(),
  });
  await projectInstructions.launch(options.signal);
  const skills = skillCatalog(options.tools ? [] : await discoverSkills(base, options.signal));
  const prePrompt: PromptHook = async (request, api, context) => {
    if (!api || request.purpose.kind !== "generation")
      throw new Error("Missing generation context.");
    const projected = await projectPromptProvenance(request.messages, api, context);
    const project = await projectInstructions.current(api, api.conversationId, context);
    const trusted = sanitizePromptGuidance(projected, project, skills.prompt);
    const hookRequest = { messages: structuredClone(trusted), purpose: request.purpose };
    const edited = await options.hooks?.prePrompt?.(hookRequest, api, context);
    return {
      messages: removeHistoricalPromptGuidance(
        structuredClone(promptHookMessages(edited, hookRequest.messages)),
      ),
    };
  };
  const { models, permissions, registrations, batch, authorize, wrap } = createHooks(
    createModelGateway(
      limitCompletions(providers, options.maxConcurrentCompletions),
      options.hooks ?? {},
    ),
    {
      ...(options.permissions && { policy: options.permissions }),
      handlers: { ...options.hooks, prePrompt },
      timeline: timeline.hooks,
      base,
      isDiscoveryTool,
      approvalDetails: (name: string): JsonObject | undefined => approvalDetails.get(name),
      checks: {
        custom: options.tools !== undefined,
        sensitivePath,
        protectedWrite,
        checkWritePath,
        inspectWeb: (name: string, args: JsonObject): ReturnType<typeof inspectWeb> =>
          inspectWeb(name, args, options.intelligent ?? {}),
      },
      waitForTerminal: async (id: TaskId): Promise<void> => {
        const harness = activeHarness;
        if (!harness) throw new Error("No active session.");
        await harness.waitForTask(id, ctx);
      },
    },
  );
  const decision = new DecisionModel(
    models,
    (): boolean => permissions.usesDecisionModel,
    options.decisionModel,
  );
  const reviewer = createReviewer({
    options,
    base,
    batch,
    decision,
    intent,
    timeline,
    projectInstructions,
    skills,
  });
  permissions.reviewer = reviewer;
  const timers = new SessionTimers();
  const answered: NonNullable<Questions["answered"]> = async (items, answers, id) => {
    const root = timeline.root;
    if (!root) throw new Error("No active session");
    intent.queue();
    try {
      const data = { agent: agentId(id), questions: copyJson(items), answers: copyJson(answers) };
      await root.commit(async (tx: Tx): Promise<void> => {
        await tx.appendEntry(answerEvent, root.id, { data });
      }, ctx);
      intent.admitted();
    } catch (error: unknown) {
      intent.failedAdmission();
      throw error;
    }
  };
  const questions: Questions = { prompt: undefined, answered };
  let agents: Agents | undefined;
  const transit: Transit = async (...args) => {
    if (!agents) throw new Error("No active session.");
    return agents.execute(...args);
  };
  const enabled = (name: string): boolean => permissions.enabled(name);
  const web = new WebPolicy(options.web);
  web.authorize = (
    api: ToolExecutionApi,
    context: Context,
    args: JsonObject,
    stage: "redirect" | "page",
  ): Promise<void> => authorize(api.taskId, context, { stage, args });
  let tools: readonly ToolRegistration[];
  if (options.tools) tools = options.tools;
  else {
    const catalogs = [
      createTools({
        timers,
        questions,
        transit,
        diff: writeDiff,
        web,
        onRead: projectInstructions.onRead,
      }),
    ];
    if (options.discoverTools)
      catalogs.push(
        await discoverTools({
          enabled,
          ...(options.signal && { signal: options.signal }),
          web,
          onSearchLaunch: timeline.searchLaunch,
          authorizeTree: (
            api: ToolExecutionApi,
            context: Context,
            paths: string[],
          ): Promise<void> => authorize(api.taskId, context, { stage: "tree", paths }),
        }),
      );
    const collected: ToolRegistration[] = [];
    for (const catalog of catalogs) {
      if (catalog.containers) permissions.containers = catalog.containers;
      collected.push(...catalog.registrations);
      for (const [name, details] of catalog.approvalDetails) approvalDetails.set(name, details);
    }
    tools = collected;
  }
  const registry = createRegistry();
  function register(): void {
    registry.install(
      defineExtension({
        name: "durandal",
        tools:
          permissions.mode === "deny-all"
            ? [wrap(todo)]
            : withDiscovery(
                tools.filter((tool: ToolRegistration): boolean => enabled(tool.name)),
                reviewer.batch,
              ).map(wrap),
        tasks: [agentTask],
        sections: [projectInstructions.section],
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
    intent,
    goalReviewLimit: reviewLimit,
    skills: skills.descriptions,
    resetSession(): void {
      agents = undefined;
      activeHarness = undefined;
      delete timeline.root;
      decision.reset();
      intent.reset();
      timers.clear();
      permissions.resetSession();
    },
    async open(storage: Storage): Promise<ActiveSession> {
      // Start discovery wrappers together so the hooks can collect the whole
      // round's approvals. ToolRounds releases actual tool executions in order.
      const harness = await Harness.open(
        storage,
        {
          models,
          registry,
          settings: { toolExecution: "parallel", compaction: { backgroundTokens: 0 } },
        },
        ctx,
      );
      activeHarness = harness;
      try {
        // Background compactions from older sessions can otherwise resume outside a turn.
        for (const { record } of (await harness.inspect(ctx)).tasks) {
          if (record.background && record.kind === CompactionTask.definition.name)
            await harness.abortTask(record.id, ctx);
        }
        const root = await harness.root(ctx);
        agents = new Agents(harness, root, timeline);
        timeline.root = root;
        return { harness, root, agents };
      } catch (error) {
        if (activeHarness === harness) activeHarness = undefined;
        await harness.close(ctx);
        throw error;
      }
    },
  };
}
