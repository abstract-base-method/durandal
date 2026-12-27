import { randomInt } from "node:crypto";
import {
  type CodemodeDeclaredTool,
  type CodemodeHostCall,
  type CodemodeOutcome,
  CodemodeSandbox,
} from "@earendil-works/pi-codemode";
import type {
  ToolExecutionApi,
  ToolExecutionResult,
  ToolRegistration,
} from "@earendil-works/pi-durable";
import { assets } from "#sandbox-assets";
import type { ToolContext } from "../core/index.ts";
import { diagnostics, invoke, maxCalls, type RunBatch, text } from "./invoke.ts";

async function answer(
  { name, args = {} }: CodemodeHostCall,
  api: ToolExecutionApi,
  ctx: ToolContext,
): Promise<CodemodeOutcome> {
  try {
    const result = await invoke(name, args, api, ctx);
    if (!result.isError) return { ok: true, value: result.structuredOutput };
    const message = [diagnostics(result), text(result.structuredOutput)].filter(Boolean).join("\n");
    return { ok: false, message: message || `${name} failed` };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
}

export async function runScript(
  code: string,
  api: ToolExecutionApi,
  ctx: ToolContext,
  batch: RunBatch,
): Promise<ToolExecutionResult> {
  const { callable } = await api.agent(ctx);
  const sandbox = new CodemodeSandbox({ ...assets(), memoryLimitBytes: 64 * 1024 * 1024 });
  const pending: (() => Promise<void>)[] = [];
  let tail = Promise.resolve();
  const failure = Promise.withResolvers<never>();
  try {
    const run = sandbox.start(code, {
      startedAt: Date.now(),
      seed: randomInt(2 ** 32),
      timeoutMs: 60000,
      ...(ctx.abortSignal && { signal: ctx.abortSignal }),
      tools: callable.map(({ name }: ToolRegistration): CodemodeDeclaredTool => ({ name })),
      onCall(call: CodemodeHostCall): void {
        // Use call order as the VM reply order, including local argument errors.
        if (call.id > maxCalls) {
          run.deliver(call.id, Date.now(), call.id, {
            ok: false,
            message: `Maximum of ${maxCalls} tool calls per script.`,
          });
          return;
        }
        pending.push(async (): Promise<void> => {
          if (run.finished) return;
          const outcome = await answer(call, api, ctx);
          run.deliver(call.id, Date.now(), call.id, outcome);
        });
      },
      // The VM has drained its jobs and needs a result to continue. This includes
      // every call issued together, even across microtasks in Promise.all.
      onIdle(): void {
        if (!pending.length) return;
        const calls = pending.splice(0);
        tail = tail
          .then(async (): Promise<void> => {
            if (!run.finished) await batch(api.taskId, calls);
          })
          .catch(failure.reject);
      },
    });
    const result = await Promise.race([run.result, failure.promise]);
    const output = result.output;
    if (!result.ok) output.push({ type: "text", text: result.error.message });
    else if (result.value !== undefined) output.push({ type: "text", text: text(result.value) });
    return { output, isError: !result.ok };
  } finally {
    await sandbox.close();
  }
}
