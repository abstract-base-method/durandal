import assert from "node:assert/strict";
import { test } from "node:test";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import type { ToolLine } from "../src/chat/line.ts";
import { toolRows } from "../src/ui/tool-line.ts";

const read: ToolLine = {
  role: "tool",
  order: 1,
  agent: "root",
  name: "read_file",
  args: { path: "notes" },
  text: 'first\r\n\r\n  "quoted"\\n\r\tlast\n',
  status: "done",
};

function body(line: ToolLine): string[] {
  return toolRows(line, 60, true)
    .slice(2, -1)
    .map(stripTerminalSequences)
    .map((row: string): string => row.replace(/^ +│ | +│$/g, ""));
}

test("expanded file reads preserve lines, indentation and literal escapes", (): void => {
  assert.deepEqual(body(read), ["notes", "first", "", '  "quoted"\\n', "   last"]);
  assert.equal(toolRows(read, 60, false).length, 1);
});

test("range reads show the requested lines without parsing JSON content", (): void => {
  const line: ToolLine = {
    ...read,
    name: "read_content",
    args: { path: "data.json", startLine: 4, endLine: 5 },
    text: '{"x":1,  "y":2}\n\n',
  };
  assert.deepEqual(body(line), ["data.json:4–5", '{"x":1,  "y":2}', ""]);
});

test("empty, pending and failed reads remain distinguishable", (): void => {
  assert.deepEqual(body({ ...read, text: "" }), ["notes", "(empty)"]);
  assert.deepEqual(body({ ...read, status: "running", text: "" }), ["notes", "…"]);
  assert.deepEqual(body({ ...read, status: "error", text: "Failed\nNot found" }), [
    "notes",
    "Failed",
    "Not found",
  ]);
});

test("file reads sanitize terminal controls and wrap to the available width", (): void => {
  const line: ToolLine = { ...read, text: "\x1b[2J世界世界世界世界世界世界" };
  for (const width of [1, 6, 12, 20]) {
    for (const row of toolRows(line, width, true)) {
      assert.ok(visibleWidth(row) <= width);
      assert.ok(!row.includes("\x1b[2J"));
    }
  }
});
