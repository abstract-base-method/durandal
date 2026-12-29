import { isDeepStrictEqual } from "node:util";
import type { PermissionReviewer } from "@durandal/hooks";
import { type RunBatch, toolSchemas } from "@durandal/tools";
import { awaitWithContext, withAbortSignal } from "@earendil-works/chord/context";
import { copyJson } from "@earendil-works/chord/json";
import type { ToolRegistration } from "@earendil-works/pi-durable";
import { agentId } from "./agent-id.ts";
import type { DecisionModel } from "./decision-model.ts";
import type { IntentLedger } from "./intent-ledger.ts";
import type { ChatOptions } from "./options.ts";
import { eligibility } from "./permission-eligibility.ts";
import { reviewPermission } from "./permission-review.ts";
import type { ProjectInstructions } from "./project-instructions.ts";
import { ReviewBatches } from "./review-batch.ts";
import { reviewContext } from "./review-context.ts";
import { inspectOperation } from "./review-facts.ts";
import { redactor } from "./review-redaction.ts";
import type { SkillCatalog } from "./skills.ts";
import type { Timeline } from "./timeline.ts";

interface Dependencies {
  options: Pick<ChatOptions, "intelligent" | "tools">;
  base: string;
  batch: RunBatch;
  decision: Pick<DecisionModel, "require">;
  intent: Pick<IntentLedger, "snapshot">;
  timeline: Pick<Timeline, "root">;
  projectInstructions: Pick<ProjectInstructions, "current">;
  skills: Pick<SkillCatalog, "instructionPaths">;
}

type Reviewer = PermissionReviewer & { batch: RunBatch };

export function createReviewer({
  options,
  base,
  batch,
  decision,
  intent,
  timeline,
  projectInstructions,
  skills,
}: Dependencies): Reviewer {
  const config = options.intelligent ?? {};
  const customSchemas = options.tools?.map((tool: ToolRegistration): [string, object] => [
    tool.name,
    tool.parameters,
  ]);
  const schemas = customSchemas ? new Map([...toolSchemas, ...customSchemas]) : toolSchemas;
  const resolveRule = eligibility(config, base, schemas);
  const clean = redactor(config);
  const batches = new ReviewBatches(batch, schemas);
  const checked: PermissionReviewer["checked"] = (call, decision) =>
    batches.checked(call, decision.kind === "allow" ? decision.basis : "deny");
  const review: PermissionReviewer["review"] = async (call, api, context, details, supplied) => {
    const { root } = timeline;
    if (!root) return { kind: "ask", reason: "No active session" };
    const timeout = AbortSignal.timeout(config.timeoutMs ?? 30000);
    const timed = withAbortSignal(timeout, context);
    const signal = timed.abortSignal ?? timeout;
    try {
      const { batch, local, modified, withheld } = batches.describe(call, supplied, config);
      const args = copyJson(call.arguments);
      if (!args || typeof args !== "object" || Array.isArray(args))
        return { kind: "ask", reason: "Invalid arguments" };
      const sanitized = clean(args);
      const sensitiveContentDetected = !isDeepStrictEqual(args, sanitized);
      const initial = {
        ...details,
        customTool: options.tools !== undefined,
        localExecution: local,
        argumentsModified: modified,
        agent: agentId(api.conversationId),
        sensitiveContentDetected,
      };
      const { facts, unknown, missing } = await inspectOperation(call, base, initial);
      batches.inspected(call, facts);
      const rule = resolveRule({ name: call.name, args, facts, unknown });
      if (rule.action === "ask")
        return {
          kind: "ask",
          reason:
            (rule.uncertain ? "Indeterminate rule: " : "Manual approval: ") +
            (rule.rule ?? "default"),
        };
      if (
        sensitiveContentDetected &&
        [
          "write_file",
          "write_content",
          "exec_container",
          "launch_container",
          "subagent",
          "web_get",
          "web_search",
        ].includes(call.name)
      )
        return { kind: "ask", reason: "Sensitive operation details redacted" };
      if (missing) return { kind: "ask", reason: missing };
      if (withheld && Object.keys(args).length)
        return { kind: "ask", reason: "Essential arguments withheld by disclosure policy" };
      const snapshot = await intent.snapshot(root, api, timed);
      if (!snapshot?.isCurrent()) return { kind: "ask", reason: "Current intent unavailable" };
      const { model, callable } = await root.agent(timed);
      const tool = callable.find(
        (candidate: ToolRegistration): boolean => candidate.name === call.name,
      );
      if (!tool?.description) return { kind: "ask", reason: "Tool description unavailable" };
      const project = await projectInstructions.current(api, api.conversationId, timed);
      const state = reviewContext({
        snapshot,
        config,
        operation: {
          base,
          agent: agentId(api.conversationId),
          tool: { name: call.name, description: tool.description, arguments: args },
          ...(!isDeepStrictEqual(args, supplied) && { suppliedArguments: supplied }),
          facts,
          batch,
        },
        project,
        skills: skills.instructionPaths,
        clean,
      });
      if (!state)
        return { kind: "ask", reason: "Required evidence withheld or exceeds context budget" };
      const target = await decision.require();
      if (model?.provider !== target.model.provider)
        return { kind: "ask", reason: "Decision provider changed" };
      signal.throwIfAborted();
      const verdict = await awaitWithContext(
        reviewPermission(target, state, api, snapshot, config.threshold ?? 0.95, signal),
        timed,
      );
      if (verdict.kind !== "allow" || typeof args["path"] !== "string") return verdict;
      return {
        ...verdict,
        verify: async (): Promise<boolean> =>
          isDeepStrictEqual(facts, (await inspectOperation(call, base, initial)).facts),
      };
    } catch {
      context.abortSignal?.throwIfAborted();
      return {
        kind: "ask",
        reason: timeout.aborted ? "Review timed out" : "Review unavailable or invalid",
      };
    }
  };
  return { batch: batches.run, review, checked };
}
