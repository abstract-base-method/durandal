import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import type { JsonObject, ToolHookCall } from "@earendil-works/pi-durable";
import { eligibleForIntelligentReview } from "../src/chat/permission-eligibility.ts";

test("automatic review is limited to ordinary local built-in operations", (): void => {
  const base = join(process.cwd(), "project");
  function eligible(name: string, args: JsonObject, builtIn: boolean = true): boolean {
    const call: ToolHookCall = { type: "toolCall", id: "test", name, arguments: args };
    return eligibleForIntelligentReview(call, base, builtIn);
  }
  assert.equal(eligible("read_file", { path: join(base, "notes.txt") }), true);
  assert.equal(eligible("read_file", { path: join(base, ".env") }), false);
  assert.equal(eligible("read_file", { path: join(base, ".config", "settings") }), false);
  assert.equal(eligible("write_file", { path: join(base, "durandal.toml") }), false);
  assert.equal(eligible("write_file", { path: join(base, "..", "other.txt") }), false);
  assert.equal(eligible("read_file", { path: join(base, "notes.txt") }, false), false);
  assert.equal(eligible("web_search", { query: "test" }), false);
  assert.equal(eligible("exec_container", { container: "example", command: ["pwd"] }), false);
  assert.equal(eligible("search_directory", { path: base, target: "content" }), false);
  assert.equal(eligible("list_directory", { path: base, recursive: true }), false);
  assert.equal(eligible("list_directory", { path: base, maxDepth: 2 }), false);
  assert.equal(eligible("search_directory", { path: base, target: "name" }), true);
  assert.equal(eligible("list_directory", { path: base }), true);
});
