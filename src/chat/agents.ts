import type { AgentRequest, Transit } from "@durandal/tools";
import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/chord/context";
import { contentText } from "@earendil-works/pi-ai";
import type { Models } from "@earendil-works/pi-ai/models";
import type {
  Conversation,
  Harness,
  ModelRef,
  Submission,
  ToolExecutionApi,
} from "@earendil-works/pi-durable";
import { agentId } from "./agent-id.ts";
import { deliver, type Member } from "./agent-messages.ts";
import { agentTask } from "./agent-task.ts";
import { instructions, recordInstructions } from "./instructions.ts";
import { createSyntheticInput } from "./synthetic-input.ts";
import type { Timeline } from "./timeline.ts";
import type { TurnBudget } from "./turn-budget.ts";

type Launch = Extract<AgentRequest, { action: "spawn" | "launch" }>;

function childModel(models: Models, parent: ModelRef, requested?: string): ModelRef {
  const { provider } = parent;
  if (!requested) return parent;
  // A provider may itself use slashes in model IDs. Prefer the exact ID.
  if (models.getModel(provider, requested)) return { provider, modelId: requested };
  if (requested.startsWith(`${provider}/`)) {
    const modelId = requested.slice(provider.length + 1);
    if (models.getModel(provider, modelId)) return { provider, modelId };
  }
  throw new Error(`Unknown model for ${provider}. Choose a model ID from list.`);
}

export class Agents {
  private readonly launched = new Map<string, { parent: string; answer: Promise<string> }>();
  private readonly active = new Map<string, Member>();
  private readonly harness: Harness;
  private readonly timeline: Timeline;
  private readonly budget: TurnBudget;

  constructor(harness: Harness, root: Conversation, timeline: Timeline, budget: TurnBudget) {
    this.timeline = timeline;
    this.harness = harness;
    this.budget = budget;
    this.active.set("root", { conversation: root });
  }

  clearResults(): void {
    this.launched.clear();
  }

  readonly execute: Transit = async (request, api, ctx) => {
    const from = agentId(api.conversationId);
    const sender = this.active.get(from);
    if (!sender) throw new Error("Inactive agent.");
    const parent = (await api.agent(ctx)).model;
    if (!parent) throw new Error("No parent model.");
    switch (request.action) {
      case "list": {
        const agents = [];
        for (const [id, member] of this.active) agents.push({ id, parent: member.parent });
        const models = await api.models.getAvailable(parent.provider);
        return JSON.stringify({
          self: from,
          agents,
          provider: parent.provider,
          models: models.map(({ id }: (typeof models)[number]): string => id),
        });
      }
      case "wait": {
        const job = this.launched.get(request.to);
        if (!job || job.parent !== from) throw new Error("Specify an agent you launched.");
        return job.answer;
      }
      case "launch":
      case "spawn":
        return this.launch(request, childModel(api.models, parent, request.model), api, ctx);
      case "direct":
      case "broadcast": {
        const recipients = await deliver(this.active, sender, request, ctx);
        await this.timeline.message(
          api.conversationId,
          recipients,
          request.action,
          request.message,
        );
        return JSON.stringify({ delivered: recipients.map(agentId) });
      }
    }
  };

  private async launch(
    request: Launch,
    model: ModelRef,
    api: ToolExecutionApi,
    ctx: Context,
  ): Promise<string> {
    if (!request.task.trim()) throw new Error("Specify a task.");
    const from = agentId(api.conversationId);
    this.budget.checkDepth(this.depth(from) + 1);
    this.budget.admit("agentLaunches");
    const owner =
      request.action === "launch"
        ? await api.createTask(
            agentTask,
            null,
            { ownership: { kind: "conversation" }, abandonOnRestart: true },
            ctx,
          )
        : undefined;
    try {
      const child = await this.harness.createConversation(
        {
          ownership: { kind: "task", taskId: owner ?? api.taskId },
          agent: {
            model,
            instructions: `${instructions} You are a child agent of ${from}. Return your findings to your parent. Use subagent list to discover peers.`,
          },
        },
        ctx,
      );
      await recordInstructions(child, [this.timeline.launch], "launch", ctx);
      const id = agentId(child.id);
      const input = await child.submit(
        {
          ...createSyntheticInput(request.task, from, "launch"),
          ...(owner && { notify: { taskId: owner, key: "answer" } }),
        },
        ctx,
      );
      this.active.set(id, { conversation: child, parent: from });
      if (!owner) return this.answer(child, input, model, ctx);
      const answer = this.answer(child, input, model, BACKGROUND_CONTEXT).catch(
        (error: unknown): string => JSON.stringify({ id, error: String(error) }),
      );
      this.launched.set(id, { parent: from, answer });
      return JSON.stringify({ id, ...model });
    } catch (error) {
      if (owner) await this.harness.abortTask(owner, BACKGROUND_CONTEXT);
      throw error;
    }
  }

  private async answer(
    child: Conversation,
    input: Submission,
    model: ModelRef,
    ctx: Context,
  ): Promise<string> {
    const id = agentId(child.id);
    try {
      const outcome = await input.wait(ctx);
      if (outcome.status === "unanswered")
        throw new Error(`${id}: ${outcome.detail ?? outcome.reason}`);
      await child.waitForIdle(ctx);
      const { messages } = await child.context(ctx);
      const answer = messages.findLast(
        (message: (typeof messages)[number]): boolean => message.role === "assistant",
      );
      return JSON.stringify({ id, ...model, answer: answer ? contentText(answer.content) : "" });
    } finally {
      this.active.delete(id);
    }
  }

  private depth(id: string): number {
    let depth = 0;
    let current = this.active.get(id);
    while (current?.parent) {
      depth += 1;
      current = this.active.get(current.parent);
    }
    return depth;
  }
}
