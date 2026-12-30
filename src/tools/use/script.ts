import { randomInt } from "node:crypto";
import { withAbortSignal } from "@earendil-works/chord/context";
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
import { ScriptDeadline } from "./script-deadline.ts";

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
  let accepting = true;
  const controller = new AbortController();
  const signal = ctx.abortSignal
    ? AbortSignal.any([ctx.abortSignal, controller.signal])
    : controller.signal;
  const callContext = withAbortSignal(signal, ctx);
  let outstanding = 0;
  let delivered = false;
  const submitted: CodemodeHostCall[] = [];
  const failure = Promise.withResolvers<never>();
  const deadline = new ScriptDeadline(controller);
  try {
    const run = sandbox.start(code, {
      startedAt: Date.now(),
      seed: randomInt(2 ** 32),
      signal,
      tools: callable.map(({ name }: ToolRegistration): CodemodeDeclaredTool => ({ name })),
      onCall(call: CodemodeHostCall): void {
        if (!accepting) {
          return;
        }
        // Use call order as the VM reply order, including local argument errors.
        if (call.id > maxCalls) {
          run.deliver(call.id, Date.now(), call.id, {
            ok: false,
            message: `Maximum of ${maxCalls} tool calls per script.`,
          });
          return;
        }
        submitted.push(call);
        pending.push(async (): Promise<void> => {
          if (!accepting || run.finished) return;
          outstanding++;
          deadline.startCall(call.id, call.name);
          try {
            const outcome = await answer(call, api, callContext);
            delivered = true;
            if (accepting && !run.finished) run.deliver(call.id, Date.now(), call.id, outcome);
          } finally {
            deadline.finishCall(call.id);
            outstanding--;
          }
        });
      },
      // The VM has drained its jobs and needs a result to continue. This includes
      // every call issued together, even across microtasks in Promise.all.
      onIdle(sequence: number): void {
        deadline.idle(sequence);
        if (!pending.length) return;
        const calls = pending.splice(0);
        const evidence = { code, calls: submitted.splice(0), local: delivered };
        tail = tail
          .then(async (): Promise<void> => {
            if (!run.finished) await batch(api.taskId, calls, deadline.approval, evidence);
          })
          .catch(failure.reject);
      },
    });
    const result = await Promise.race([run.result, failure.promise]);
    const incomplete = outstanding > 0 || pending.length > 0;
    accepting = false;
    pending.length = 0;
    controller.abort(new Error("Script finished while tool calls were pending."));
    await tail;
    const output = result.output;
    if (!result.ok) output.push({ type: "text", text: result.error.message });
    else if (result.value !== undefined) output.push({ type: "text", text: text(result.value) });
    if (incomplete)
      output.push({
        type: "text",
        text: "Script finished with outstanding tool calls; some effects may have occurred.",
      });
    return { output, isError: !result.ok || incomplete };
  } finally {
    accepting = false;
    deadline.close();
    controller.abort(new Error("Script ended."));
    try {
      await tail;
    } finally {
      await sandbox.close();
    }
  }
}
