import assert from "node:assert/strict";
import { test } from "node:test";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import type { ToolLine } from "../src/chat/line.ts";
import { toolRows } from "../src/ui/tool-line.ts";

const exec: ToolLine = {
  role: "tool",
  order: 1,
  agent: "root",
  name: "exec_container",
  args: { container: "dev", workdir: "/app", command: "pwd\necho hello" },
  text: "docker exec exited with code 0.\n/app\n\nhello\n",
  status: "done",
};

test("expanded container calls show a framed shell transcript instead of JSON", (): void => {
  const [heading, ...box] = toolRows(exec, 60, true).map(stripTerminalSequences);
  assert.match(heading ?? "", /▾ #1 root · exec_container done/);
  assert.match(box[0] ?? "", /╭─+╮$/);
  assert.match(box.at(-1) ?? "", /╰─+╯$/);
  for (const row of box) assert.equal(visibleWidth(row), 60);
  assert.deepEqual(
    box.slice(1, -1).map((row: string): string => row.replace(/^ +│ | +│$/g, "")),
    [
      "# container=dev workdir=/app",
      "$ pwd",
      "> echo hello",
      "/app",
      "",
      "hello",
      "docker exec exited with code 0.",
    ],
  );
});

test("literal launch arguments stay distinct and failures retain output and status", (): void => {
  const line: ToolLine = {
    ...exec,
    name: "launch_container",
    args: { image: "alpine", command: ["echo", "two words", "$HOME", "it's", ""] },
    status: "error",
    text: "podman run exited with code 27.\nstderr text",
  };
  const text = toolRows(line, 80, true).map(stripTerminalSequences).join("\n");
  assert.ok(text.includes("# image=alpine"));
  assert.ok(text.includes("$ echo 'two words' '$HOME' 'it'\\''s' ''"));
  assert.match(text, /stderr text.*\n.*podman run exited with code 27\./);
});

test("container calls without commands show the invocation while running", (): void => {
  const line: ToolLine = {
    ...exec,
    name: "list_containers",
    args: { all: true },
    status: "running",
    text: "",
  };
  const text = toolRows(line, 60, true).map(stripTerminalSequences).join("\n");
  assert.match(text, /│ \$ list_containers all=true.*\n.*│ …/);
});

test("terminal controls are removed and wide output wraps inside the outline", (): void => {
  const line: ToolLine = {
    ...exec,
    args: { command: "echo \x1b[2Jhello" },
    text: "\x1b[2J世界世界世界世界世界世界\r\n",
  };
  for (const width of [1, 5, 6, 18, 40]) {
    const rows = toolRows(line, width, true);
    for (const row of rows) {
      assert.ok(visibleWidth(row) <= width);
      assert.ok(!row.includes("\x1b[2J"));
    }
    if (width >= 6) {
      const body = rows.slice(2, -1).map(stripTerminalSequences);
      for (const row of body) assert.match(row, /│.*│$/);
      assert.equal(body.join("").replace(/[^世界]/g, ""), "世界世界世界世界世界世界");
    }
  }
});

test("collapsed containers and expanded non-container tools keep their existing formats", (): void => {
  const collapsed = toolRows(exec, 100, false);
  assert.equal(collapsed.length, 1);
  assert.match(stripTerminalSequences(collapsed[0] ?? ""), /▸ .*exec_container done .* → /);
  const other = toolRows({ ...exec, name: "other" }, 80, true).join("\n");
  assert.match(other, /"arguments"/);
  assert.match(other, /"result"/);
});
