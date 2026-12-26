import {
  CodemodeSandbox,
  type CodemodeTool,
  type CodemodeToolContext,
} from "@earendil-works/pi-codemode";
import type {
  ToolExecutionApi,
  ToolExecutionResult,
  ToolRegistration,
} from "@earendil-works/pi-durable";
import { assets } from "#sandbox-assets";
import type { ToolContext } from "../core/index.ts";
import { diagnostics, invoke, maxCalls, text } from "./invoke.ts";

export async function runScript(
  code: string,
  api: ToolExecutionApi,
  ctx: ToolContext,
): Promise<ToolExecutionResult> {
  const { callable } = await api.agent(ctx);
  // Even Promise.all in a script must not overlap approvals or side effects.
  let tail: Promise<unknown> = Promise.resolve();
  let count = 0;
  const tools = callable.map(
    ({ name }: ToolRegistration): CodemodeTool => ({
      name,
      execute(args: unknown = {}, { signal }: CodemodeToolContext): Promise<unknown> {
        if (++count > maxCalls) throw new Error(`Maximum of ${maxCalls} tool calls per script.`);
        const next = tail.then(async (): Promise<unknown> => {
          signal.throwIfAborted();
          const result = await invoke(name, args, api, ctx);
          if (result.isError)
            throw new Error(
              [diagnostics(result), text(result.structuredOutput)].filter(Boolean).join("\n") ||
                `${name} failed`,
            );
          return result.structuredOutput;
        });
        tail = next.catch((): undefined => undefined);
        return next;
      },
    }),
  );
  const sandbox = new CodemodeSandbox({
    ...assets(),
    tools,
    timeoutMs: 60000,
    memoryLimitBytes: 64 * 1024 * 1024,
  });
  try {
    const result = await sandbox.execute(code, ctx.abortSignal ? { signal: ctx.abortSignal } : {});
    const output = result.output;
    if (!result.ok) output.push({ type: "text", text: result.error.message });
    else if (result.value !== undefined) output.push({ type: "text", text: text(result.value) });
    return { output, isError: !result.ok };
  } finally {
    await sandbox.close();
  }
}
