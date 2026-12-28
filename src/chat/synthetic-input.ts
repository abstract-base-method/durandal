import { randomUUID } from "node:crypto";
import type { JsonValue } from "@earendil-works/chord/json";
import type { InputSubmissionDraft } from "@earendil-works/pi-durable";
import { defineEntry } from "@earendil-works/pi-durable";
import { goalReviewLimits } from "./goal-steering.ts";

export type SyntheticMode = "launch" | "direct" | "broadcast" | "review";

export interface SyntheticInput {
  readonly [key: string]: string;
  readonly payload: string;
  readonly from: string;
  readonly mode: SyntheticMode;
}

export const syntheticInputEvent = defineEntry<SyntheticInput>("durandal.synthetic");

const markerPrefix = "durandal.synthetic:";
const maxPayloadCharacters = 16_384;

export function syntheticMarker(value: string): boolean {
  return /^durandal\.synthetic:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value,
  );
}

export function createSyntheticInput(
  payload: string,
  from: string,
  mode: SyntheticMode,
): InputSubmissionDraft {
  if (payload.length > maxPayloadCharacters) throw new Error("Synthetic input is too long.");
  const data: SyntheticInput = { payload, from, mode };
  return {
    type: "input",
    content: `${markerPrefix}${randomUUID()}`,
    entry: { kind: syntheticInputEvent.kind, data },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function readSyntheticInput(value: unknown): SyntheticInput | undefined {
  if (!isRecord(value)) return undefined;
  const payload = value["payload"];
  const from = value["from"];
  const mode = value["mode"];
  if (
    typeof payload !== "string" ||
    payload.length > maxPayloadCharacters ||
    typeof from !== "string" ||
    !/^[a-zA-Z0-9_-]{1,128}$/.test(from) ||
    (mode !== "launch" && mode !== "direct" && mode !== "broadcast" && mode !== "review")
  )
    return undefined;
  return { payload, from, mode };
}

export interface GoalReviewPayload {
  readonly [key: string]: JsonValue;
  readonly goal: string;
  readonly steering: string[];
}

export const goalReviewRequestEvent = defineEntry<GoalReviewPayload>(
  "durandal.goal-review-request",
);

export function createGoalReviewInput(evidence: {
  readonly goal: string;
  readonly steering: readonly string[];
}): InputSubmissionDraft {
  const payload: GoalReviewPayload = { goal: evidence.goal, steering: [...evidence.steering] };
  const characters =
    payload.goal.length +
    payload.steering.reduce((sum: number, item: string): number => sum + item.length, 0);
  if (
    payload.steering.length + 1 > goalReviewLimits.requests ||
    characters > goalReviewLimits.characters
  )
    throw new Error("Goal review evidence is too large.");
  return {
    type: "input",
    content: JSON.stringify(payload),
    entry: { kind: goalReviewRequestEvent.kind, data: payload },
  };
}
