import { isJsonValue } from "@earendil-works/chord/json";
import type {
  NestedToolExecutionResult,
  TaskId,
  ToolDiagnostic,
  ToolExecutionApi,
} from "@earendil-works/pi-durable";
import type { ToolContext } from "../core/index.ts";

export type RunBatch = <T>(
  id: TaskId,
  calls: readonly (() => Promise<T>)[],
  onApproval?: (waiting: boolean) => void,
  evidence?: { code?: string; calls: readonly { name: string; args?: unknown }[]; local: boolean },
) => Promise<T[]>;

export const maxCalls = 64;

export function invoke(
  name: string,
  args: unknown,
  api: ToolExecutionApi,
  ctx: ToolContext,
): Promise<NestedToolExecutionResult> {
  ctx.abortSignal?.throwIfAborted();
  if (!isJsonValue(args) || !args || typeof args !== "object" || Array.isArray(args))
    throw new Error(`Expected an argument object for ${name}.`);
  return api.executeTool(name, args, ctx);
}

export function text(value: unknown): string {
  return typeof value === "string" ? value : (JSON.stringify(value) ?? "");
}

export function diagnostics(result: NestedToolExecutionResult): string {
  return result.diagnostics.map((item: ToolDiagnostic): string => item.message).join("\n");
}
