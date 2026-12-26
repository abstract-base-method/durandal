import type { ToolExecutionResult, ToolRegistration } from "@earendil-works/pi-durable";

export type ToolContext = Parameters<ToolRegistration["execute"]>[2];

export function textResult(text: string): ToolExecutionResult {
  return { output: [{ type: "text", text }] };
}
