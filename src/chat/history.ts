import { type AssistantMessage, contentText } from "@earendil-works/pi-ai";
import { AssistantEntry, type ContextView, UserEntry } from "@earendil-works/pi-durable";
import { agentId } from "./agent-id.ts";
import { instructionEvent } from "./instructions.ts";
import type { Line, ToolLine } from "./line.ts";
import { readSyntheticInput, syntheticInputEvent } from "./synthetic-input.ts";
import { goalEvent, messageEvent, serviceLaunchEvent, toolEvent } from "./timeline.ts";

function hasMultipleCalls(message: AssistantMessage): boolean {
  let count = 0;
  for (const part of message.content) {
    if (part.type === "toolCall" && ++count === 2) return true;
  }
  return false;
}

export function history({ entries }: ContextView): Line[] {
  const lines: Line[] = [];
  const tools = new Map<number, ToolLine>();
  let group: number | undefined;
  for (const entry of entries) {
    if (syntheticInputEvent.is(entry)) {
      const data = readSyntheticInput(entry.data);
      if (data?.mode === "launch" || data?.mode === "review")
        lines.push({
          role: "agent",
          from: data.from,
          recipients: [agentId(entry.conversationId)],
          mode: data.mode,
          text: data.payload,
        });
      continue;
    }
    if (messageEvent.is(entry) || instructionEvent.is(entry) || serviceLaunchEvent.is(entry)) {
      lines.push(entry.data);
      continue;
    }
    if (toolEvent.is(entry)) {
      const { task, ...fields } = entry.data;
      const existing = tools.get(task);
      if (existing) {
        existing.status = fields.status;
        existing.text = fields.text;
        if (fields.diff !== undefined) existing.diff = fields.diff;
      } else {
        const line: ToolLine = { role: "tool", order: tools.size + 1, ...fields };
        if (group !== undefined && fields.agent === agentId(entry.conversationId))
          line.group = group;
        tools.set(task, line);
        lines.push(line);
      }
      continue;
    }
    const goal = goalEvent.is(entry) ? entry.data.goal : undefined;
    if (!goal && !UserEntry.is(entry) && !AssistantEntry.is(entry)) continue;
    for (const message of entry.model ?? []) {
      if (message.role !== "user" && message.role !== "assistant") continue;
      // A tool-only reply still starts a new group, even without visible text.
      group =
        message.role === "assistant" && hasMultipleCalls(message) ? entry.byTaskId : undefined;
      const text = contentText(message.content);
      if (!text) continue;
      if (message.role === "user" && goal) lines.push({ role: "user", text, goal });
      else lines.push({ role: message.role, text });
    }
  }
  return lines;
}
