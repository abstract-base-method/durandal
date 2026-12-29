import { isDeepStrictEqual } from "node:util";
import type { RunBatch } from "@durandal/tools";
import { copyJson, isJsonValue } from "@earendil-works/chord/json";
import type { JsonObject, TaskId, ToolHookCall } from "@earendil-works/pi-durable";
import { compile } from "@earendil-works/pi-schema";
import type { ReviewConfig } from "./review-config.ts";

type Evidence = NonNullable<Parameters<RunBatch>[3]>;
interface ActiveBatch {
  evidence: Evidence;
  index: number;
  indexes: Map<string, number>;
  operations: JsonObject[];
}
export class ReviewBatches {
  private readonly active = new Map<TaskId, ActiveBatch>();
  readonly run: RunBatch;
  constructor(batch: RunBatch, schemas: ReadonlyMap<string, object>) {
    const active = this.active;
    this.run = async <T>(
      id: TaskId,
      calls: readonly (() => Promise<T>)[],
      notify?: (waiting: boolean) => void,
      evidence?: Evidence,
    ): Promise<T[]> => {
      if (!evidence) return batch(id, calls, notify);
      const operations: JsonObject[] = [];
      for (const { name, args } of evidence.calls) {
        const value = args ?? {};
        const schema = schemas.get(name);
        operations.push({
          name,
          stage: schema && compile(schema).check(value) ? "proposed" : "invalid",
          ...(!evidence.local && isJsonValue(value) && { arguments: value }),
        });
      }
      const group = { evidence, index: 0, operations, indexes: new Map<string, number>() };
      active.set(id, group);
      try {
        return await batch(
          id,
          calls.map(
            (invoke: () => Promise<T>, index: number): (() => Promise<T>) =>
              (): Promise<T> => {
                group.index = index;
                return invoke();
              },
          ),
          notify,
        );
      } finally {
        active.delete(id);
      }
    };
  }
  checked(call: ToolHookCall, decision: string): void {
    const group = call.parent && this.active.get(call.parent.taskId);
    if (!group) return;
    const item = group.operations[group.indexes.get(call.id) ?? group.index];
    if (item) {
      item["decision"] = decision;
      if (item["stage"] === "proposed" && decision !== "deny") item["stage"] = "authorized";
    }
  }
  inspected(call: ToolHookCall, facts: JsonObject): void {
    const group = call.parent && this.active.get(call.parent.taskId);
    if (!group) return;
    const op = group.operations[group.indexes.get(call.id) ?? group.index];
    if (op?.["arguments"]) op["facts"] = facts;
  }
  describe(
    call: ToolHookCall,
    supplied: JsonObject,
    config: ReviewConfig,
  ): { batch: JsonObject; local: boolean; modified: boolean; withheld: boolean } {
    const group = call.parent && this.active.get(call.parent.taskId);
    if (!group) return { batch: {}, local: false, modified: false, withheld: false };
    const { evidence, operations } = group;
    const index = group.indexes.get(call.id) ?? group.index;
    group.indexes.set(call.id, index);
    const original = evidence.calls[index]?.args ?? {};
    const modified = !isDeepStrictEqual(original, supplied);
    const local = evidence.local;
    const withheld = (local || modified) && config.disclosure?.unknownArguments !== "full";
    operations[index] = {
      name: call.name,
      stage: "validated",
      ...(withheld ? {} : { arguments: copyJson(call.arguments) }),
    };
    const script = config.disclosure?.scriptSource ?? "full";
    const submitted = structuredClone(operations);
    // The current operation is provided in full alongside the batch.
    submitted[index] = { name: call.name, stage: "current" };
    const batch: JsonObject = { index, operations: submitted };
    if (evidence.code && script !== "none") {
      batch["script"] =
        script === "metadata" ? { bytes: Buffer.byteLength(evidence.code) } : evidence.code;
    }
    return { batch, local, modified, withheld };
  }
}
