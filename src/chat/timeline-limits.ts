import type { JsonValue } from "@earendil-works/chord/json";
import type { ToolDiagnostic, ToolExecutionResult } from "@earendil-works/pi-durable";

export const timelineLimits = {
  argumentDepth: 8,
  argumentNodes: 512,
  argumentCharacters: 16_384,
  stringCharacters: 4_096,
  toolNameCharacters: 256,
  outputCharacters: 32_768,
  outputBlocks: 512,
  diagnosticCharacters: 16_384,
  diffCharacters: 16_384,
  agentMessageCharacters: 16_384,
} as const;

const truncated = "[truncated]";

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function markTruncated(result: Record<string, JsonValue>): void {
  let marker = "_durandal_truncated";
  for (let suffix = 0; Object.hasOwn(result, marker); suffix += 1)
    marker = `_durandal_truncated_${suffix}`;
  result[marker] = truncated;
}

function boundedJson(
  value: unknown,
  limits: { nodes: number; characters: number },
  depth: number = 0,
): JsonValue {
  limits.nodes -= 1;
  if (limits.nodes < 0 || depth > timelineLimits.argumentDepth) return truncated;
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") {
    const result = value.slice(
      0,
      Math.min(timelineLimits.stringCharacters, Math.max(0, limits.characters)),
    );
    limits.characters -= result.length;
    return result.length < value.length ? `${result}${truncated}` : result;
  }
  if (Array.isArray(value)) {
    const result: JsonValue[] = [];
    for (const item of value) {
      if (limits.nodes <= 0 || limits.characters <= 0) {
        result.push(truncated);
        break;
      }
      result.push(boundedJson(item, limits, depth + 1));
    }
    return result;
  }
  if (isRecord(value)) {
    const result: { [key: string]: JsonValue } = {};
    for (const key in value) {
      if (!Object.hasOwn(value, key)) continue;
      if (limits.nodes <= 0 || limits.characters <= 0) {
        markTruncated(result);
        break;
      }
      if (key.length > timelineLimits.stringCharacters || key.length > limits.characters) {
        markTruncated(result);
        break;
      }
      limits.characters -= key.length;
      Object.defineProperty(result, key, {
        value: boundedJson(value[key], limits, depth + 1),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return result;
  }
  return null;
}

export function boundTimelineArguments(value: unknown): JsonValue {
  return boundedJson(value, {
    nodes: timelineLimits.argumentNodes,
    characters: timelineLimits.argumentCharacters,
  });
}

export function boundTimelineText(value: string, limit: number): string {
  return value.length > limit ? `${value.slice(0, limit)}${truncated}` : value;
}

export function boundTimelineOutput(result: ToolExecutionResult | undefined): string {
  if (!result) return "";
  let text = "";
  let blocks = 0;
  for (const item of result.output ?? []) {
    blocks += 1;
    if (blocks > timelineLimits.outputBlocks) return `${text}${truncated}`;
    if (item.type !== "text") continue;
    const remaining = timelineLimits.outputCharacters - text.length;
    if (remaining <= 0) return `${text}${truncated}`;
    const separator = text ? "\n" : "";
    const piece = item.text.slice(0, Math.max(0, remaining - separator.length));
    text += `${separator}${piece}`;
    if (piece.length < item.text.length) return `${text}${truncated}`;
  }
  return text;
}

export function boundTimelineDiagnostics(
  diagnostics: readonly ToolDiagnostic[] | undefined,
): string {
  let text = "";
  let blocks = 0;
  for (const diagnostic of diagnostics ?? []) {
    blocks += 1;
    if (blocks > 256) return `${text}${text ? "\n" : ""}${truncated}`;
    const separator = text ? "\n" : "";
    const remaining = timelineLimits.diagnosticCharacters - text.length - separator.length;
    if (remaining <= 0) return `${text}${truncated}`;
    const piece = diagnostic.message.slice(0, remaining);
    text += `${separator}${piece}`;
    if (piece.length < diagnostic.message.length) return `${text}${truncated}`;
  }
  return text;
}
