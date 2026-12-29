import { randomUUID } from "node:crypto";
import type { InputSubmissionDraft } from "@earendil-works/pi-durable";
import { defineEntry } from "@earendil-works/pi-durable";
import { arr, compile, obj, type Static, str } from "@earendil-works/pi-schema";
import { type GoalReviewEvidence, goalReviewLimits } from "./goal-steering.ts";

export type SyntheticMode = "launch" | "direct" | "broadcast" | "review";

export interface SyntheticInput {
  readonly [key: string]: string;
  readonly payload: string;
  readonly from: string;
  readonly mode: SyntheticMode;
}

export const syntheticInputEvent = defineEntry<SyntheticInput>("durandal.synthetic");

const markerPrefix = "durandal.synthetic:";
export const maxPayloadCharacters = 16_384;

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

export function readSyntheticInput(
  value: unknown,
  field: "payload" | "text" = "payload",
): SyntheticInput | undefined {
  if (!isRecord(value)) return undefined;
  const payload = value[field];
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

const evidenceSchema = obj({
  goal: str(),
  steering: arr(str(), { maxItems: goalReviewLimits.requests - 1 }),
});
const evidenceValidator = compile(evidenceSchema);
export const goalReviewRequestEvent = defineEntry<Static<typeof evidenceSchema>>(
  "durandal.goal-review-request",
);

export function goalReviewContent(value: unknown): string {
  if (!evidenceValidator.check(value)) throw new Error("Invalid goal review evidence.");
  const { goal, steering } = value;
  const characters = steering.reduce(
    (sum: number, item: string): number => sum + item.length,
    goal.length,
  );
  if (characters > goalReviewLimits.characters)
    throw new Error("Goal review evidence is too large.");
  return JSON.stringify({ goal, steering });
}

export function createGoalReviewInput(evidence: GoalReviewEvidence): InputSubmissionDraft {
  const data = { goal: evidence.goal, steering: [...evidence.steering] };
  return {
    type: "input",
    content: goalReviewContent(data),
    entry: { kind: goalReviewRequestEvent.kind, data },
  };
}
