import assert from "node:assert/strict";
import { test } from "node:test";
import type { ToolExecutionResult } from "@earendil-works/pi-durable";
import {
  boundTimelineArguments,
  boundTimelineDiagnostics,
  boundTimelineOutput,
  boundTimelineText,
  timelineLimits,
} from "../src/chat/timeline.ts";

test("timeline argument copies stay valid JSON and stop on size, node and depth limits", (): void => {
  const source: { [key: string]: unknown } = {};
  Object.defineProperty(source, "__proto__", { value: "prototype evidence", enumerable: true });
  for (let index = 0; index < 2_000; index += 1) source[`key-${index}`] = "x".repeat(20_000);
  const args = boundTimelineArguments(source);
  const encoded = JSON.stringify(args);
  assert.ok(encoded.length < 50_000);
  assert.match(encoded, /truncated/);
  assert.doesNotThrow((): unknown => JSON.parse(encoded));
  assert.ok(args !== null && typeof args === "object" && !Array.isArray(args));
  assert.equal(Object.hasOwn(args, "__proto__"), true);
});

test("timeline output and diagnostic previews cap accumulation before joining", (): void => {
  const result = {
    output: [
      { type: "text", text: "a".repeat(timelineLimits.outputCharacters + 5_000) },
      { type: "text", text: "later" },
    ],
    diagnostics: Array.from({ length: 10_000 }, (): { severity: "warn"; message: string } => ({
      severity: "warn",
      message: "d".repeat(1_000),
    })),
  } satisfies ToolExecutionResult;
  const output = boundTimelineOutput(result);
  const diagnostics = boundTimelineDiagnostics(result.diagnostics);
  assert.ok(output.length <= timelineLimits.outputCharacters + "[truncated]".length);
  assert.ok(diagnostics.length <= timelineLimits.diagnosticCharacters + "[truncated]".length);
  assert.match(output, /\[truncated\]$/);
  assert.match(diagnostics, /\[truncated\]$/);
  assert.ok(
    boundTimelineText("x".repeat(100_000), timelineLimits.diffCharacters).length <=
      timelineLimits.diffCharacters + "[truncated]".length,
  );
});
