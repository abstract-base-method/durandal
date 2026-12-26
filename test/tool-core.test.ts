import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { createTools } from "@durandal/tools";
import { type OnRead, registerTool, type ToolModule } from "@durandal/tools/core";
import { obj, type Static, str } from "@earendil-works/pi-schema";
import { temporaryProject } from "./temporary-project.ts";
import { toolFixture } from "./tool-fixture.ts";

test("registering one module twice keeps its services and errors local to each session", async (t: TestContext): Promise<void> => {
  const schema = obj({ key: str() });
  type Values = ReadonlyMap<string, string>;
  const lookup: ToolModule<typeof schema, Values> = {
    name: "lookup",
    description: "Look up a value.",
    parameters: schema,
    async execute({ key }: Static<typeof schema>, values: Values): Promise<string> {
      const value = values.get(key);
      if (value === undefined) throw new Error("Unknown key.");
      return value;
    },
  };
  const first = await toolFixture(t, {
    permissions: { mode: "allow-all" },
    tools: [registerTool(lookup, new Map([["key", "first"]]))],
  });
  const second = await toolFixture(t, {
    permissions: { mode: "allow-all" },
    tools: [registerTool(lookup, new Map([["key", "second"]]))],
  });
  assert.match(await first.invoke("lookup", { key: "missing" }), /Unknown key/);
  assert.equal(await second.invoke("lookup", { key: "key" }), "second");
  assert.equal(await first.invoke("lookup", { key: "key" }), "first");
});

test("file and range tools notify the reader only after a successful selection", async (t: TestContext): Promise<void> => {
  const path = join(await temporaryProject(t), "notes");
  await writeFile(path, "one\ntwo");
  const reads: string[] = [];
  const onRead: OnRead = async (file) => {
    reads.push(file);
  };
  const { invoke } = await toolFixture(t, {
    permissions: { mode: "allow-all" },
    tools: createTools(undefined, undefined, onRead),
  });
  assert.match(await invoke("read_content", { path, startLine: 2, endLine: 3 }), /range/);
  assert.deepEqual(reads, []);
  assert.equal(await invoke("read_content", { path, startLine: 2, endLine: 2 }), "two");
  assert.equal(await invoke("read_file", { path }), "one\ntwo");
  assert.deepEqual(reads, [path, path]);
});
