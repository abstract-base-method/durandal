import { isAbsolute, relative } from "node:path";
import type { JsonValue } from "@earendil-works/chord/json";
import type { JsonObject } from "@earendil-works/pi-durable";
import type { IntentSnapshot } from "./intent-ledger.ts";
import { type ReviewConfig, visibilityDefaults } from "./review-config.ts";

interface Evidence {
  snapshot: IntentSnapshot;
  config: ReviewConfig;
  operation: JsonObject;
  project: string | undefined;
  skills: ReadonlySet<string>;
  clean: (value: JsonValue) => JsonValue;
}

export function reviewContext({
  snapshot,
  config,
  operation,
  project,
  skills,
  clean,
}: Evidence): JsonObject | undefined {
  const visibility = { ...visibilityDefaults, ...config.disclosure };
  const limit = config.contextBytes ?? 131072;
  const visible = (level: string): boolean => level === "full" || level === "model-visible";
  if (!visible(visibility.userMessages) || !snapshot.userRequests.at(-1)?.trim()) return undefined;
  const transcript: JsonObject[] = [];
  const referenced = new Set(
    snapshot.transcript.map((item: JsonObject): JsonValue | undefined => item["precededBy"]),
  );
  const optional: JsonObject[] = [];
  for (const item of snapshot.transcript) {
    if (item["role"] === "assistant" && !visible(visibility.assistantMessages)) {
      if (visibility.assistantMessages === "metadata")
        transcript.push({ role: "assistant", id: item["id"] ?? null });
      continue;
    }
    if (
      item["precededBy"] &&
      !visible(visibility.assistantMessages) &&
      String(item["text"]).trim().length <= 12
    )
      return undefined;
    // Keep an exchange together. Unpaired assistant commentary is optional.
    if (item["role"] === "assistant" && !referenced.has(item["id"])) optional.push(item);
    else transcript.push(item);
  }
  const state: JsonObject = { ...operation, transcript, userRequests: [...snapshot.userRequests] };
  if (project && visibility.projectInstructions !== "none")
    state["projectInstructions"] = visible(visibility.projectInstructions)
      ? project
      : { bytes: Buffer.byteLength(project) };
  const history: JsonObject[] = [];
  state["history"] = history;
  const goal = transcript.findLast((entry: JsonObject): boolean => entry["source"] === "start");
  if (goal) state["latestGoalId"] = goal["id"] ?? null;
  let remaining = limit - Buffer.byteLength(JSON.stringify(state));
  if (remaining < 0) return undefined;
  for (const entry of optional.reverse()) {
    const bytes = Buffer.byteLength(JSON.stringify(entry)) + 1;
    if (bytes > remaining) continue;
    remaining -= bytes;
    transcript.push(entry);
  }
  transcript.sort((a: JsonObject, b: JsonObject): number => Number(a["id"]) - Number(b["id"]));
  const visibleResults = new Set<string>();
  for (const entry of snapshot.history)
    if (entry["role"] === "result" && typeof entry["text"] === "string")
      visibleResults.add(entry["text"]);
  const showLocal = (level: string, text: string): boolean =>
    level === "full" || (level === "model-visible" && visibleResults.has(text));
  // A use result can combine, truncate or transform multiple nested outputs.
  // Without source attribution it cannot prove that restricted text is absent.
  const showBatchResults =
    visible(visibility.skillInstructions) && visible(visibility.subagentMessages);
  for (const entry of snapshot.history.toReversed()) {
    const { role, text, args, ...metadata } = entry;
    const local = role === "local";
    // A todo delegation returns the nested subagent's answer verbatim.
    const agentOutput = metadata["name"] === "subagent" || metadata["name"] === "todo";
    const target =
      local && args && typeof args === "object" && !Array.isArray(args) ? args["path"] : undefined;
    const skill = typeof target === "string" && skills.has(target) ? target : undefined;
    const level =
      role === "agent"
        ? visibility.subagentMessages
        : local
          ? visibility.localResults
          : visibility.toolResults;
    if (level === "none" || (local && metadata["name"] === "use")) continue;
    const item: JsonObject = { ...metadata, role: role ?? null };
    if (skill && visibility.skillInstructions !== "none") {
      item["skill"] = skill;
      if (typeof operation["base"] === "string") {
        const path = relative(operation["base"], skill);
        item["origin"] = isAbsolute(path) || path.startsWith("../") ? "personal" : "project";
      }
    }
    if (
      typeof text === "string" &&
      (local ? showLocal(level, text) : visible(level)) &&
      (!skill || showLocal(visibility.skillInstructions, text)) &&
      (role !== "result" || showBatchResults) &&
      (!agentOutput || visible(visibility.subagentMessages))
    ) {
      item["text"] = text.slice(0, 4096);
      if (text.length > 4096) item["truncated"] = true;
      if (local && args !== undefined && visibility.unknownArguments === "full")
        item["arguments"] = args;
    }
    const size = Buffer.byteLength(JSON.stringify(item)) + 1;
    if (size > remaining) continue;
    remaining -= size;
    history.unshift(item);
  }
  const result = clean(state);
  if (
    !result ||
    typeof result !== "object" ||
    Array.isArray(result) ||
    Buffer.byteLength(JSON.stringify(result)) > limit
  )
    return undefined;
  return result;
}
