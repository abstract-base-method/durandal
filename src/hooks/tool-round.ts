import { awaitWithContext, type Context } from "@earendil-works/chord/context";
import { type HookApi, LiveDoc, type TaskId, type ToolHookCall } from "@earendil-works/pi-durable";
import type { Approvals } from "./approvals.ts";

interface Slot {
  prepare: Promise<void>;
  prepared: PromiseWithResolvers<void>;
  execute: Promise<void>;
  finished: PromiseWithResolvers<void>;
  allowAll: boolean;
  pending?: { checked: PromiseWithResolvers<void>; execute: Promise<void> };
}

// Pi starts the discovery wrappers together. Each gets two turns in model order:
// first to submit its calls for approval, then to run them and return its result.
export class ToolRounds {
  private readonly slots = new Map<TaskId, Slot>();

  private readonly permissions: Approvals;

  constructor(permissions: Approvals) {
    this.permissions = permissions;
  }

  private async slot(api: HookApi, ctx: Context): Promise<Slot> {
    const existing = this.slots.get(api.taskId);
    if (existing) return existing;
    const live = await api.snapshot(LiveDoc, api.conversationId, ctx);
    // Another wrapper may have initialized the round during the read.
    const current = this.slots.get(api.taskId);
    if (current) return current;
    const allowAll = this.permissions.mode === "allow-all";
    const ready = Promise.withResolvers<void>();
    let prepare = Promise.resolve();
    let execute = allowAll ? Promise.resolve() : ready.promise;
    for (const tool of live?.tools ?? []) {
      if (tool.taskId === undefined || tool.status === "done") continue;
      const prepared = Promise.withResolvers<void>();
      const finished = Promise.withResolvers<void>();
      this.slots.set(tool.taskId, { prepare, prepared, execute, finished, allowAll });
      prepare = prepare.then((): Promise<void> => prepared.promise);
      execute = execute.then((): Promise<void> => finished.promise);
    }
    void prepare.then(ready.resolve);
    const slot = this.slots.get(api.taskId);
    if (!slot) throw new Error("Missing tool round.");
    return slot;
  }

  async start(call: ToolHookCall, api: HookApi, ctx: Context): Promise<void> {
    const slot = await this.slot(api, ctx);
    if (call.name === "use" && !slot.allowAll) {
      await awaitWithContext(slot.prepare, ctx);
    } else {
      slot.prepared.resolve();
      await awaitWithContext(slot.execute, ctx);
    }
  }

  async finish(api: HookApi, ctx: Context): Promise<void> {
    // Invalid requests and scripts that issue no calls also advance the round.
    const slot = await this.slot(api, ctx);
    slot.prepared.resolve();
    slot.finished.resolve();
    this.slots.delete(api.taskId);
  }

  // A nested task reaches this point after its permission check, or in afterTool
  // if Pi rejected it before the check. Only one task at a time is being prepared.
  async wait(call: ToolHookCall, ctx: Context): Promise<boolean> {
    const slot = call.parent && this.slots.get(call.parent.taskId);
    const pending = slot?.pending;
    if (!slot || !pending) return false;
    delete slot.pending;
    pending.checked.resolve();
    await awaitWithContext(pending.execute, ctx);
    return true;
  }

  readonly batch = async <T>(id: TaskId, calls: readonly (() => Promise<T>)[]): Promise<T[]> => {
    const slot = this.slots.get(id);
    if (!slot) throw new Error("Missing tool round.");
    if (slot.allowAll) {
      const results: T[] = [];
      for (const call of calls) results.push(await call());
      return results;
    }
    // A script may submit more batches after receiving earlier results.
    // Each batch needs its own barrier, even when the wrapper already had its turn.
    const prepared = Promise.withResolvers<void>();
    let execute = slot.execute.then((): Promise<void> => prepared.promise);
    const results: Promise<T>[] = [];
    try {
      for (const call of calls) {
        const checked = Promise.withResolvers<void>();
        slot.pending = { checked, execute };
        const result = call();
        results.push(result);
        // A local argument error or cancellation may never reach a Pi hook.
        const settle = (): void => checked.resolve();
        const finished = result.then(settle, settle);
        execute = execute.then((): Promise<void> => finished);
        await checked.promise;
        delete slot.pending;
      }
    } finally {
      slot.prepared.resolve();
      prepared.resolve();
    }
    return Promise.all(results);
  };
}
