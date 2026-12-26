import {
  defineTool,
  type ToolExecutionApi,
  type ToolExecutionResult,
} from "@earendil-works/pi-durable";
import { arr, obj, opt, type Static, str } from "@earendil-works/pi-schema";
import type { ToolContext } from "../core/index.ts";
import { encodeBatch, entry, maxBatchBytes } from "./batch.ts";
import { invoke, maxCalls, text } from "./invoke.ts";
import { runScript } from "./script.ts";

const call = obj({ name: str({ minLength: 1 }), args: opt(obj({}, { open: true })) });
const parameters = obj({
  calls: opt(arr(call, { minItems: 1, maxItems: maxCalls })),
  code: opt(str({ pattern: "\\S" })),
});

export const use = defineTool({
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
    if (code !== undefined && !calls) return runScript(code, api, ctx);
    if (!calls || code !== undefined) throw new Error("Provide either calls or code, not both.");
    const results = [];
    for (const { name, args = {} } of calls) {
      const result = await invoke(name, args, api, ctx);
      if (calls.length === 1)
        return {
          output: [{ type: "text", text: text(result.structuredOutput) }],
          isError: result.isError,
          diagnostics: result.diagnostics,
        };
      results.push(entry(name, result));
    }
    return { output: [{ type: "text", text: encodeBatch(results) }] };
  },
});
