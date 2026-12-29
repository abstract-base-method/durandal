import assert from "node:assert/strict";
import { test } from "node:test";
import type { Message } from "@earendil-works/pi-ai";
import {
  removeHistoricalPromptGuidance,
  sanitizePromptGuidance,
} from "../src/chat/prompt-sections.ts";

test("prompt sanitation replaces stale guidance across every system message", (): void => {
  const messages: Message[] = [
    {
      role: "system",
      content: "base instructions",
      sections: {
        developer: "old root guidance",
        skills: "old skill catalog",
        "trusted-project": "old trusted root",
        "trusted-skills": "old trusted skill",
        tools: "keep tool instructions",
      },
      timestamp: 1,
      toolsAdded: [],
    },
    {
      role: "system",
      content: [{ type: "text", text: "secondary system" }],
      sections: { developer: "stale child guidance", keep: "untouched" },
      timestamp: 2,
    },
    { role: "user", content: "hello", timestamp: 3 },
  ];
  const trusted = sanitizePromptGuidance(messages, "current root", "current skill");
  const first = trusted[0];
  assert.ok(first?.role === "system");
  assert.deepEqual(first.sections, {
    tools: "keep tool instructions",
    "project-instructions": "<project-instructions>\ncurrent root\n</project-instructions>",
    "skill-catalog": "<skill-catalog>\ncurrent skill\n</skill-catalog>",
  });
  const second = trusted[1];
  assert.ok(second?.role === "system");
  assert.deepEqual(second.sections, { keep: "untouched" });
  const untrusted = sanitizePromptGuidance(trusted, undefined, undefined);
  assert.ok(untrusted[0]?.role === "system");
  assert.deepEqual(untrusted[0].sections, { tools: "keep tool instructions" });
  const redacted = removeHistoricalPromptGuidance([
    {
      role: "system",
      content: "host redacted this",
      sections: first.sections,
      timestamp: first.timestamp,
      ...(first.toolsAdded && { toolsAdded: first.toolsAdded }),
    },
  ]);
  assert.ok(redacted[0]?.role === "system");
  assert.equal(redacted[0].content, "host redacted this");
  assert.equal(
    redacted[0].sections?.["project-instructions"],
    "<project-instructions>\ncurrent root\n</project-instructions>",
  );
});
