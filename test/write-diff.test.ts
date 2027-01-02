import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import type { Line, ToolLine } from "../src/chat/line.ts";
import { writeDiff } from "../src/chat/write-diff.ts";
import { toolRows } from "../src/ui/tool-line.ts";
import { temporaryProject } from "./temporary-project.ts";
import { toolFixture } from "./tool-fixture.ts";

function expanded(line: ToolLine): string {
  const rows = toolRows(line, 80, true).map(stripTerminalSequences);
  assert.match(rows[1] ?? "", /╭─+╮$/);
  assert.match(rows.at(-1) ?? "", /╰─+╯$/);
  for (const row of rows.slice(1)) assert.equal(visibleWidth(row), 80);
  return rows.join("\n");
}

test("write diffs record each successful edit without changing the model's result", async (t: TestContext): Promise<void> => {
  const path = join(await temporaryProject(t), "notes");
  const { chat, invoke } = await toolFixture(t, { permissions: { mode: "allow-all" } });
  const first = "one\r\ntwo\r\nthree\r\n";
  await invoke("write_file", { path, content: first });
  const range = { path, startLine: 2, endLine: 2 };
  assert.equal(
    await invoke("write_content", { ...range, content: "second\nextra" }),
    `Replaced lines 2–2 in ${path}`,
  );
  await invoke("write_content", { ...range, content: "" });
  assert.equal(await readFile(path, "utf8"), "one\r\nextra\r\nthree\r\n");
  const content = "one\r\n2\r\nthree\r\n";
  assert.equal(
    await invoke("write_file", { path, content }),
    `Wrote ${Buffer.byteLength(content)} bytes to ${path}`,
  );
  await invoke("write_file", { path, content });
  const [created, edited, deleted, overwritten, same] = (await chat.history()).filter(
    (line: Line): line is ToolLine => line.role === "tool",
  );
  assert.ok(created && edited && deleted && overwritten && same);
  assert.match(expanded(created), /│ \+one .*\n.*│ \+two .*\n.*│ \+three /);
  assert.match(expanded(edited), /│ -two .*\n.*│ \+second .*\n.*│ \+extra /);
  assert.doesNotMatch(expanded(edited), /[+-](one|three)|"arguments"|\\r/);
  assert.match(expanded(deleted), /│ -second /);
  assert.doesNotMatch(expanded(deleted), /│ \+/);
  assert.match(expanded(overwritten), /│ -extra .*\n.*│ \+2 /);
  assert.match(expanded(same), /No changes/);
  assert.equal(toolRows(edited, 80, false).length, 1);
});

test("failed and ignored writes do not claim a diff or disclose old ignored text", async (t: TestContext): Promise<void> => {
  const dir = await temporaryProject(t);
  const path = join(dir, "ignored");
  const ordinary = join(dir, "ordinary");
  await writeFile(join(dir, ".gitignore"), "ignored\n");
  await writeFile(path, "not for display\n");
  await writeFile(ordinary, "one\n");
  const { chat, invoke } = await toolFixture(t, { permissions: { mode: "allow-all" } });
  await invoke("write_content", { path: ordinary, startLine: 2, endLine: 2, content: "bad" });
  await invoke("write_file", { path, content: "new" });
  const [failed, ignored] = (await chat.history()).filter(
    (line: Line): line is ToolLine => line.role === "tool",
  );
  assert.ok(failed && ignored);
  assert.equal(failed.status, "error");
  assert.match(expanded(failed), /inclusive line range/);
  assert.doesNotMatch(expanded(failed), /\+bad/);
  assert.equal(ignored.status, "error");
  assert.equal(ignored.diff, undefined);
  assert.match(expanded(ignored), /ignore rules/);
  assert.doesNotMatch(JSON.stringify([failed, ignored]), /not for display/);
  assert.equal(await readFile(path, "utf8"), "not for display\n");
});

test("small edits in long files retain their line numbers but large rewrites are bounded", (): void => {
  const prefix = "same\n".repeat(3000);
  const patch = writeDiff(`${prefix}old\n`, `${prefix}new\n`);
  assert.match(patch ?? "", /@@ -3000,2 \+3000,2 @@\n same\n-old\n\+new/);
  assert.equal(writeDiff(prefix, "new\n".repeat(3000)), undefined);
});

test("expanded writes show additions in green and removals and errors in red", (t: TestContext): void => {
  const env = { ...process.env, FORCE_COLOR: "1" };
  Reflect.deleteProperty(env, "NO_COLOR");
  t.mock.property(process, "env", env);
  const line: ToolLine = {
    role: "tool",
    name: "write_file",
    agent: "root",
    order: 1,
    args: { path: "test", content: "new" },
    status: "done",
    text: "Wrote to test",
  };
  const diff = toolRows({ ...line, diff: "-old\n+new" }, 80, true).join("\n");
  assert.ok(diff.includes("\x1b[32m+new"));
  assert.ok(diff.includes("\x1b[31m-old"));
  const failed = toolRows({ ...line, status: "error", text: "Write failed" }, 80, true);
  assert.ok(failed.join("\n").includes("\x1b[31mWrite failed"));
});

test("write frames sanitize controls and wrap wide changes at narrow widths", (): void => {
  const line: ToolLine = {
    role: "tool",
    name: "write_file",
    agent: "root",
    order: 1,
    args: { path: "test", content: "新しい行" },
    status: "done",
    text: "Wrote to test",
    diff: "-\x1b[2Jold\n+新しい行",
  };
  for (const width of [1, 6, 12, 30]) {
    const rows = toolRows(line, width, true);
    for (const row of rows) {
      assert.ok(visibleWidth(row) <= width);
      assert.ok(!row.includes("\x1b[2J"));
    }
  }
});
