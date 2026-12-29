import { awaitWithContext, type Context } from "@earendil-works/chord/context";
import { type HookApi, LiveDoc, type TaskId, type ToolHookCall } from "@earendil-works/pi-durable";

interface Slot {
  approvals: Map<TaskId, (waiting: boolean) => void>;
  prepare: Promise<void>;
  prepared: PromiseWithResolvers<void>;
  execute: Promise<void>;
  finished: PromiseWithResolvers<void>;
  pending?: {
    checked: PromiseWithResolvers<void>;
    finished: PromiseWithResolvers<void>;
    execute: Promise<void>;
    admitted: boolean;
  };
}

// Pi starts the discovery wrappers together. Each gets two turns in model order:
// first to submit its calls for approval, then to run them and return its result.
export class ToolRounds {
  private readonly slots = new Map<TaskId, Slot>();

  private readonly waitForTerminal: (id: TaskId) => Promise<void>;

  constructor(waitForTerminal: (id: TaskId) => Promise<void>) {
    this.waitForTerminal = waitForTerminal;
  }

  private async slot(api: HookApi, ctx: Context): Promise<Slot> {
    const existing = this.slots.get(api.taskId);
    if (existing) return existing;
    const live = await api.snapshot(LiveDoc, api.conversationId, ctx);
    // Another wrapper may have initialized the round during the read.
    const current = this.slots.get(api.taskId);
    if (current) return current;
    const ready = Promise.withResolvers<void>();
    const approvals: Slot["approvals"] = new Map();
    let prepare = Promise.resolve();
    let execute = ready.promise;
    for (const tool of live?.tools ?? []) {
      if (tool.taskId === undefined || tool.status === "done") continue;
      const prepared = Promise.withResolvers<void>();
      const finished = Promise.withResolvers<void>();
      const id = tool.taskId;
      const slot = { prepare, prepared, execute, finished, approvals };
      this.slots.set(id, slot);
      const release = (): void => {
        approvals.delete(id);
        prepared.resolve();
        finished.resolve();
        if (this.slots.get(id) === slot) this.slots.delete(id);
      };
      // The task is terminal only after Pi joins its owned nested calls.
      void this.waitForTerminal(id).then(release, release);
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
    if (call.name === "use") {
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
  }

  // A nested task reaches this point after its permission check, or in afterTool
  // if Pi rejected it before the check. Only one task at a time is being prepared.
  async wait(call: ToolHookCall, api: HookApi, ctx: Context): Promise<boolean> {
    const slot = call.parent && this.slots.get(call.parent.taskId);
    const pending = slot?.pending;
    if (!slot || !pending) return false;
    delete slot.pending;
    pending.admitted = true;
    void this.waitForTerminal(api.taskId).then(pending.finished.resolve, pending.finished.resolve);
    pending.checked.resolve();
    await awaitWithContext(pending.execute, ctx);
    return true;
  }

  // Every wrapper in the round is blocked until the last approval is collected.
  readonly approval = (call: ToolHookCall, waiting: boolean): void => {
    const slot = call.parent && this.slots.get(call.parent.taskId);
    if (!slot) return;
    for (const notify of slot.approvals.values()) notify(waiting);
  };

  readonly batch = async <T>(
    id: TaskId,
    calls: readonly (() => Promise<T>)[],
    onApproval?: (waiting: boolean) => void,
  ): Promise<T[]> => {
    const slot = this.slots.get(id);
    if (!slot) throw new Error("Missing tool round.");
    if (onApproval) slot.approvals.set(id, onApproval);
    // A script may submit more batches after receiving earlier results.
    // Each batch needs its own barrier, even when the wrapper already had its turn.
    const prepared = Promise.withResolvers<void>();
    let execute = slot.execute.then((): Promise<void> => prepared.promise);
    const results: Promise<T>[] = [];
    try {
      for (const call of calls) {
        const checked = Promise.withResolvers<void>();
        const finished = Promise.withResolvers<void>();
        const pending = { checked, finished, execute, admitted: false };
        slot.pending = pending;
        const result = call();
        results.push(result);
        // A local argument error or cancellation may never reach a Pi hook.
        const settle = (): void => {
          if (!pending.admitted) finished.resolve();
          checked.resolve();
        };
        void result.then(settle, settle);
        execute = execute.then((): Promise<void> => finished.promise);
        await checked.promise;
        delete slot.pending;
      }
    } finally {
      slot.prepared.resolve();
      prepared.resolve();
    }
    const settled = await Promise.allSettled(results);
    return settled.map((result: PromiseSettledResult<T>): T => {
      if (result.status === "rejected") throw result.reason;
      return result.value;
    });
  };
}
