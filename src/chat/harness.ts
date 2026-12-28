import { join } from "node:path";
import { createHooks, promptHookMessages, type ReviewDecision } from "@durandal/hooks";
import type { Approvals } from "@durandal/hooks/approvals";
import {
  createTools,
  discoverTools,
  type InstructionFile,
  isDiscoveryTool,
  type Transit,
  WebPolicy,
  withDiscovery,
} from "@durandal/tools";
import type { Questions } from "@durandal/tools/questions";
import { type Context, BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import type { Models } from "@earendil-works/pi-ai/models";
import {
  CompactionTask,
  type Conversation,
  type ConversationId,
  createRegistry,
  defineExtension,
  Harness,
  type HookApi,
  type JsonObject,
  type Storage,
  type TaskId,
  type ToolHookCall,
  type ToolRegistration,
} from "@earendil-works/pi-durable";
import { agentTask } from "./agent-task.ts";
import { Agents } from "./agents.ts";
import { limitCompletions } from "./completion-limit.ts";
import { DecisionModel } from "./decision-model.ts";
import { IntentLedger } from "./intent-ledger.ts";
import { createModelGateway } from "./model-gateway.ts";
import type { ChatOptions } from "./options.ts";
import { eligibleForIntelligentReview } from "./permission-eligibility.ts";
import { reviewPermission } from "./permission-review.ts";
import { ProjectInstructions } from "./project-instructions.ts";
import { removeHistoricalPromptGuidance, sanitizePromptGuidance } from "./prompt-sections.ts";
import { projectPromptProvenance } from "./provenance.ts";
import { discoverSkills, skillCatalog } from "./skills.ts";
import { Timeline } from "./timeline.ts";
import { TurnBudget, TurnBudgetExceeded } from "./turn-budget.ts";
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
  budget: TurnBudget;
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
  const budget = new TurnBudget(options.turnBudget);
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
  const prePrompt: NonNullable<NonNullable<ChatOptions["hooks"]>["prePrompt"]> = async (
    request,
    api,
    context,
  ) => {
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
  const { models, permissions, registrations, batch, wrap } = createHooks(
    createModelGateway(
      limitCompletions(
        providers,
        options.maxConcurrentCompletions,
        (signal: AbortSignal | undefined): (() => void) => budget.captureModelAttempt(signal),
      ),
      options.hooks ?? {},
    ),
    {
      ...(options.permissions && { policy: options.permissions }),
      handlers: {
        ...options.hooks,
        prePrompt,
        beforeToolAttempt: async (
          call: ToolHookCall,
          api: HookApi,
          context: Context,
        ): Promise<void> => {
          budget.admit("toolAttempts");
          await options.hooks?.beforeToolAttempt?.(call, api, context);
        },
      },
      timeline: timeline.hooks,
      base,
      isDiscoveryTool,
      approvalDetails: (name: string): JsonObject | undefined => approvalDetails.get(name),
      ...(options.tools === undefined && {
        instructionRead: (path: string): boolean =>
          projectInstructions.recognizes(path) || skills.instructionPaths.has(path),
      }),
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
  permissions.review = async (
    call: ToolHookCall,
    api: HookApi,
    context: Context,
  ): Promise<ReviewDecision> => {
    if (!eligibleForIntelligentReview(call, base, options.tools === undefined))
      return { kind: "ask" };
    const { root } = timeline;
    if (!root) throw new Error("No active session.");
    try {
      const snapshot = await intent.snapshot(root, api, context);
      if (!snapshot?.isCurrent()) return { kind: "ask" };
      return await reviewPermission(
        await decision.require(),
        root,
        base,
        call,
        api,
        context,
        snapshot,
      );
    } catch (error: unknown) {
      if (error instanceof TurnBudgetExceeded) throw error;
      context.abortSignal?.throwIfAborted();
      if (!permissions.usesDecisionModel) return { kind: "ask" };
      const failure = decision.fail(
        `Intelligent permissions could not use decision model ${decision.name}. Check provider access or use --permissions ask.`,
      );
      // Pi converts a thrown hook error to a tool result. Stop the whole run instead.
      void root.abort(ctx, { background: true }).catch((): void => {});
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
  let tools: readonly ToolRegistration[];
  if (options.tools) tools = options.tools;
  else {
    const catalogs = [
      createTools({ questions, transit, diff: writeDiff, web, onRead: projectInstructions.onRead }),
    ];
    if (options.discoverTools)
      catalogs.push(
        await discoverTools({
          enabled,
          ...(options.signal && { signal: options.signal }),
          web,
          onSearchLaunch: timeline.searchLaunch,
        }),
      );
    const collected: ToolRegistration[] = [];
    for (const catalog of catalogs) {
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
            ? []
            : withDiscovery(
                tools.filter((tool: ToolRegistration): boolean => enabled(tool.name)),
                batch,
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
    budget,
    skills: skills.descriptions,
    resetSession(): void {
      agents = undefined;
      activeHarness = undefined;
      delete timeline.root;
      decision.reset();
      budget.end();
      intent.reset();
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
        agents = new Agents(harness, root, timeline, budget);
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
