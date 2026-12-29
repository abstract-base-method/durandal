import {
  defineTool,
  type NestedToolExecutionResult,
  type ToolExecutionApi,
  type ToolExecutionResult,
  type ToolRegistration,
} from "@earendil-works/pi-durable";
import { arr, obj, opt, type Static, str } from "@earendil-works/pi-schema";
import type { ToolContext } from "../core/index.ts";
import { encodeBatch, entry, maxBatchBytes } from "./batch.ts";
import { invoke, maxCalls, type RunBatch, text } from "./invoke.ts";
import { runScript } from "./script.ts";

const call = obj({ name: str({ minLength: 1 }), args: opt(obj({}, { open: true })) });
const parameters = obj({
  calls: opt(arr(call, { minItems: 1, maxItems: maxCalls })),
  code: opt(str({ pattern: "\\S" })),
});

type Result = { name: string; result: NestedToolExecutionResult };

export function use(batch: RunBatch): ToolRegistration {
  return defineTool({
    name: "use",
    description:
      "Provide calls OR code. Calls run sequentially; one returns raw output, multiple return ordered results including failures. Or supply sandboxed JS (async body): await tools.name(args) returns text or throws. Use text(value) or return to send only selected results. No host APIs.",
    callers: ["model"],
    parameters,
    outputLimits: { maxBytes: maxBatchBytes },
    async execute(
      { calls, code }: Static<typeof parameters>,
      api: ToolExecutionApi,
      ctx: ToolContext,
    ): Promise<ToolExecutionResult> {
      if (code !== undefined && !calls) return runScript(code, api, ctx, batch);
      if (!calls || code !== undefined) throw new Error("Provide either calls or code, not both.");
      const results = await batch(
        api.taskId,
        calls.map(
          ({ name, args = {} }: Static<typeof call>): (() => Promise<Result>) =>
            async (): Promise<Result> => ({ name, result: await invoke(name, args, api, ctx) }),
        ),
        undefined,
        { calls, local: false },
      );
      const [only] = results;
      if (results.length === 1 && only)
        return {
          output: [{ type: "text", text: text(only.result.structuredOutput) }],
          isError: only.result.isError,
          diagnostics: only.result.diagnostics,
        };
      const entries = results.map(
        ({ name, result }: Result): ReturnType<typeof entry> => entry(name, result),
      );
      return { output: [{ type: "text", text: encodeBatch(entries) }] };
    },
  });
}
