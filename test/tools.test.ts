import assert from "node:assert/strict";
import { readFile, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { arr, compile, int, obj, opt, type Static, str } from "@earendil-works/pi-schema";
import { parsePolicy } from "../src/cli/parse-policy.ts";
import { temporaryProject } from "./temporary-project.ts";
import { toolFixture } from "./tool-fixture.ts";

test("file tools create, read and replace lines without disturbing CRLF or surrounding text", async (t: TestContext): Promise<void> => {
  const root = await temporaryProject(t);
  const { invoke } = await toolFixture(t, { permissions: parsePolicy("allow-all") });
  const folder = join(root, "nested", "child");
  const path = join(folder, "notes.txt");
  await invoke("create_directory", { path: folder, recursive: true });
  const content = "first\r\nsecond\r\nthird\r\nlast";
  await invoke("write_file", { path, content });
  assert.equal(await invoke("read_file", { path }), content);
  const range = { path, startLine: 2, endLine: 3 };
  assert.equal(await invoke("read_content", range), "second\r\nthird\r\n");
  await invoke("write_content", { ...range, content: "changed\nagain" });
  assert.equal(await readFile(path, "utf8"), "first\r\nchanged\r\nagain\r\nlast");
  await invoke("write_content", { ...range, content: "" });
  assert.match(await invoke("write_content", { ...range, content: "bad" }), /range/);
  assert.equal(await readFile(path, "utf8"), "first\r\nlast");
  await invoke("write_file", { path, content: "new" });
  assert.equal(await readFile(path, "utf8"), "new");
});

test("directory tools honor depth and return file metadata, regex hits and matching lines", async (t: TestContext): Promise<void> => {
  const path = await temporaryProject(t);
  const { invoke } = await toolFixture(t, { permissions: parsePolicy("allow-all") });
  await invoke("create_directory", { path: join(path, "src") });
  await writeFile(join(path, "src", "a.txt"), "match 1\nmatch 42\n");
  await writeFile(join(path, ".hidden"), "match 4\n");
  await symlink(path, join(path, "link"));
  const top = await invoke("list_directory", { path });
  assert.match(top, /"permissions":"[0-7]{4}"/);
  assert.match(top, /"sizeBytes":8/);
  assert.match(top, /symlink/);
  assert.doesNotMatch(top, /a\.txt/);
  assert.match(
    await invoke("list_directory", { path, recursive: true, maxDepth: 2 }),
    /src\/a\.txt/,
  );
  const names = { path, target: "name", pattern: "^(src|a\\.txt)$", maxDepth: 2 };
  const results = await invoke("search_directory", names);
  assert.match(results, /"type":"directory"/);
  assert.match(results, /a\.txt/);
  const query = { path, pattern: "match [0-9]+", target: "content" as const };
  assert.equal(await invoke("search_directory", { ...query, pattern: "absent" }), "[]");
  assert.match(
    await invoke("search_directory", { ...query, pattern: "[" }),
    /regex|regular expression/i,
  );
  const shallow = await invoke("search_directory", query);
  assert.match(shallow, /\.hidden/);
  assert.doesNotMatch(shallow, /a\.txt/);
  const hit = obj({
    path: str(),
    type: str(),
    permissions: str(),
    sizeBytes: int(),
    line: opt(int()),
    text: opt(str()),
  });
  type SearchResult = Static<typeof hit>;
  const resultSchema = compile(arr(hit));
  async function search(args: Parameters<typeof invoke>[1]): Promise<SearchResult[]> {
    const result: unknown = JSON.parse(await invoke("search_directory", args));
    assert.ok(resultSchema.check(result));
    return result.sort((a: SearchResult, b: SearchResult): number => a.path.localeCompare(b.path));
  }
  const hits = await search({ ...query, recursive: true });
  assert.equal(hits.length, 3);
  const matches = hits.filter((hit: SearchResult): boolean => hit.path === "src/a.txt");
  assert.equal(matches.length, 2);
  assert.partialDeepStrictEqual(matches[0], { line: 1, text: "match 1", sizeBytes: 17 });
  assert.deepEqual(matches[1], { ...matches[0], line: 2, text: "match 42" });
  const { PATH } = process.env;
  try {
    Object.assign(process.env, { PATH: path });
    assert.deepEqual(await search({ ...query, recursive: true }), hits);
    assert.equal((await search({ ...names, target: "name" })).length, 2);
  } finally {
    if (PATH === undefined) Reflect.deleteProperty(process.env, "PATH");
    else Object.assign(process.env, { PATH });
  }
});
