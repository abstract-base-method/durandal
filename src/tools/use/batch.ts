import type { JsonValue } from "@earendil-works/chord/json";
import type { NestedToolExecutionResult } from "@earendil-works/pi-durable";
import { diagnostics, text } from "./invoke.ts";

export const maxBatchBytes = 50 * 1024;

type BatchEntry = { name: string; truncated?: true } & (
  | { error: string; output?: JsonValue }
  | { output: JsonValue; warning?: string }
);

export function entry(name: string, result: NestedToolExecutionResult): BatchEntry {
  const message = diagnostics(result);
  const output = result.structuredOutput;
  if (result.isError)
    return { name, error: message || "Call failed", ...(output !== undefined && { output }) };
  return { name, output: output === undefined ? "" : output, ...(message && { warning: message }) };
}

// Pi's final output limit cuts bytes, which would invalidate the array and
// hide later outcomes. Only shorten large items if the full array won't fit.
export function encodeBatch(entries: readonly BatchEntry[]): string {
  const full = JSON.stringify(entries);
  if (Buffer.byteLength(full) <= maxBatchBytes) return full;
  const share = Math.floor((maxBatchBytes - 2) / entries.length) - 1;
  return JSON.stringify(
    entries.map((item: BatchEntry): BatchEntry => {
      if (Buffer.byteLength(JSON.stringify(item)) <= share) return item;
      const value = "error" in item ? item.error : text(item.output);
      let length = share;
      for (;;) {
        const preview = value.slice(0, length);
        const shortened: BatchEntry = {
          name: item.name.slice(0, length),
          truncated: true,
          ...("error" in item ? { error: preview } : { output: preview }),
        };
        if (Buffer.byteLength(JSON.stringify(shortened)) <= share) return shortened;
        if (!length) throw new Error("Too many results to encode.");
        length = Math.floor(length / 2);
      }
    }),
  );
}
