import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { chmod, link, mkdir, readFile, rename, stat, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import type { Directory, DirectoryEntry } from "@durandal/tools/core";
import { localDirectories, SequentialFileWriter, textFile } from "@durandal/tools/core";
import { DirectoryResults } from "../src/tools/core/directory-results.ts";
import { gitPatterns } from "../src/tools/core/ignore-patterns.ts";
import { protectedWrite, sensitivePath } from "../src/tools/core/protected-path.ts";
import { nativeSearch } from "../src/tools/search-directory/native.ts";
import { temporaryProject } from "./temporary-project.ts";

test("file tools reject hard links and bound whole-file reads and writes", async (t: TestContext): Promise<void> => {
  const root = await temporaryProject(t);
  const original = join(root, "original");
  const alias = join(root, "alias");
  await writeFile(original, "secret");
  await link(original, alias);
  await assert.rejects(textFile.read(alias), /singly linked regular file/);
  await assert.rejects(textFile.write(alias, "changed"), /singly linked regular file/);
  assert.equal(await readFile(original, "utf8"), "secret");

  const large = join(root, "large");
  await writeFile(large, "x".repeat(1024 * 1024 + 1));
  await assert.rejects(textFile.read(large), /1048576 byte read limit/);
  await assert.rejects(
    textFile.write(large, "y".repeat(1024 * 1024 + 1)),
    /1048576 byte write limit/,
  );
  assert.equal((await readFile(large)).length, 1024 * 1024 + 1);
});

test("writes preserve permissions, reject stale transformed content, and reject a queued parent swap", async (t: TestContext): Promise<void> => {
  const root = await temporaryProject(t);
  const file = join(root, "file");
  await writeFile(file, "before");
  await chmod(file, 0o640);
  const original = await stat(file);
  const writer = new SequentialFileWriter();
  await writer.write(file, "after");
  assert.equal(await readFile(file, "utf8"), "after");
  assert.equal((await stat(file)).mode & 0o777, 0o640);
  const replacement = await stat(file);
  assert.equal(replacement.uid, original.uid);
  assert.equal(replacement.gid, original.gid);
  const stale = writer.write(file, (current: string): string => {
    assert.equal(current, "after");
    writeFileSync(file, "external");
    return "stale";
  });
  await assert.rejects(stale, /changed while the write was queued/);
  assert.equal(await readFile(file, "utf8"), "external");

  const safe = join(root, "safe");
  const moved = join(root, "moved");
  await mkdir(safe);
  await writeFile(join(safe, "target"), "old");
  const pending = writer.write(join(safe, "target"), "new");
  await rename(safe, moved);
  await symlink(moved, safe);
  await assert.rejects(pending, /symbolic link|ENOENT/);
  assert.equal(await readFile(join(moved, "target"), "utf8"), "old");
});

test("content search isolates catastrophic regular expressions in a timed worker", async (t: TestContext): Promise<void> => {
  const root = await temporaryProject(t);
  await writeFile(join(root, "input"), `${"a".repeat(100_000)}!\n`);
  const directory = localDirectories.open({ path: root, recursive: true });
  await assert.rejects(
    nativeSearch(directory, { target: "content", pattern: "(a+)+$" }),
    /Regex match exceeded 100 ms/,
  );
});

test("atomic writes respect existing write permissions and reserve live session storage", async (t: TestContext): Promise<void> => {
  const root = await temporaryProject(t);
  const readOnly = join(root, "read-only");
  await writeFile(readOnly, "keep");
  await chmod(readOnly, 0o444);
  if (process.getuid?.() !== 0) {
    await assert.rejects(textFile.write(readOnly, "changed"));
    assert.equal(await readFile(readOnly, "utf8"), "keep");
  }
  const runtime = join(root, ".durandal");
  const database = join(runtime, "sessions.db");
  await mkdir(runtime);
  await writeFile(database, "runtime-data");
  await assert.rejects(textFile.read(database), /reserved/);
  await assert.rejects(textFile.write(database, "changed"), /reserved/);
  await assert.rejects(localDirectories.create(join(runtime, "other"), true), /reserved/);
  const entries: string[] = [];
  for await (const name of localDirectories.open({ path: root, recursive: true }).entries())
    entries.push(name);
  assert.ok(!entries.some((name: string): boolean => name.includes(".durandal")));
  assert.equal(await readFile(database, "utf8"), "runtime-data");
});

test("sensitive and protected paths are classified independently of case", (): void => {
  for (const name of [
    ".ENV",
    ".env.local",
    ".aws/config",
    "nested/.SSH/key",
    "Credentials/config",
    "secrets/.env.example",
    ".env.local/.env.example",
    "secret",
    "ID_RSA",
    "id_ed25519",
    "config.PEM",
    "config.key",
    "file.p12",
    "file.pfx",
  ])
    assert.ok(sensitivePath(join("/project", name)), name);
  for (const name of [
    ".ENV.EXAMPLE",
    ".env.example/example",
    "credentials.txt",
    "secretary",
    ".ssh-config",
    "id_rsa.pub",
  ])
    assert.equal(sensitivePath(join("/project", name)), false, name);
  for (const name of [
    "AGENTS.md",
    "nested/skill.MD",
    "durandal.toml",
    ".gitignore",
    ".git",
    ".Git/config",
  ])
    assert.ok(protectedWrite(join("/project", name)), name);
  assert.equal(protectedWrite("/project/src/main.ts"), false);
});

test("file and directory mutations reject Git-ignored destinations before changing files", async (t: TestContext): Promise<void> => {
  const root = await temporaryProject(t);
  const rules = join(root, ".gitignore");
  await writeFile(rules, "ignored.txt\nblocked/\nnested/hidden/\n");
  const existing = join(root, "ignored.txt");
  await writeFile(existing, "unchanged");
  const writer = new SequentialFileWriter();
  await assert.rejects(writer.write(existing, "changed"), /ignore rules/);
  await assert.rejects(
    writer.write(existing, (_current: string): string => {
      assert.fail("An ignored file must not be read for a range edit.");
    }),
    /ignore rules/,
  );
  assert.equal(await readFile(existing, "utf8"), "unchanged");
  await assert.rejects(localDirectories.create(join(root, "blocked"), false), /ignore rules/);
  await assert.rejects(
    localDirectories.create(join(root, "nested", "hidden"), true),
    /ignore rules/,
  );
  await assert.rejects(stat(join(root, "blocked")), /ENOENT/);
  await assert.rejects(stat(join(root, "nested")), /ENOENT/);

  const late = join(root, "late.txt");
  const changed = writer.write(rules, "late.txt\n");
  const queued = writer.write(late, "must not be created");
  await changed;
  await assert.rejects(queued, /ignore rules/);
  await assert.rejects(stat(late), /ENOENT/);
});

test("fallback search skips non-UTF-8 input and rejects invalid patterns even without files", async (t: TestContext): Promise<void> => {
  const root = await temporaryProject(t);
  const directory = localDirectories.open({ path: root });
  await assert.rejects(nativeSearch(directory, { target: "content", pattern: "[" }));
  await writeFile(join(root, "binary"), Buffer.from([0xff, 0xfe, 0xfd]));
  await writeFile(join(root, "text"), "target\n");
  assert.deepEqual(await nativeSearch(directory, { target: "content", pattern: "target" }), [
    { path: "text", line: 1, text: "target" },
  ]);
});

test("bounded range reads preserve LF, CRLF, and standalone CR separators", async (t: TestContext): Promise<void> => {
  const root = await temporaryProject(t);
  const path = join(root, "lines");
  for (const separator of ["\n", "\r\n", "\r"]) {
    await writeFile(path, `one${separator}two${separator}three`);
    assert.equal(await textFile.readRange(path, 2, 2), `two${separator}`);
  }
});

test("directory traversal and fallback search return explicit limit errors", async (t: TestContext): Promise<void> => {
  const root = await temporaryProject(t);
  const crowded = join(root, "crowded");
  await mkdir(crowded);
  await Promise.all(
    Array.from(
      { length: 4_097 },
      (_value: undefined, index: number): Promise<void> =>
        writeFile(join(crowded, `f${index}`), ""),
    ),
  );
  const directory = localDirectories.open({ path: crowded });
  await assert.rejects(async (): Promise<void> => {
    for await (const _entry of directory.entries()) void _entry;
  }, /more than 4096 entries/);

  const manyNames: Directory = {
    root,
    async *entries(_signal?: AbortSignal, _kind?: "all" | "files"): AsyncGenerator<string> {
      for (let index = 0; index < 1_001; index++) yield `file-${index}`;
    },
    async describe(path: string): Promise<DirectoryEntry> {
      return { path, type: "file", permissions: "0644", sizeBytes: 0 };
    },
  };
  await assert.rejects(nativeSearch(manyNames, { target: "name", pattern: ".*" }), /1000 matches/);
});

test("directory result limits account for JSON escaping before accumulation", (): void => {
  const results = new DirectoryResults();
  const row: DirectoryEntry = { path: "a\nfile", type: "file", permissions: "0644", sizeBytes: 0 };
  results.append(row);
  assert.deepEqual(JSON.parse(results.json()), [row]);
  const escaped = { ...row, path: "\0".repeat(700_000) };
  assert.throws((): void => results.append(escaped), /serialized bytes/);
  assert.deepEqual(JSON.parse(results.json()), [row]);
});

test("nested ignore files have an aggregate rule budget", async (t: TestContext): Promise<void> => {
  let root = await temporaryProject(t);
  const rules = Array.from(
    { length: 4_095 },
    (_value: undefined, index: number): string => `unmatched-${index}`,
  ).join("\n");
  for (let index = 0; index < 5; index++) {
    await writeFile(join(root, ".gitignore"), rules);
    root = join(root, "nested");
    await mkdir(root);
  }
  const directory = localDirectories.open({ path: root });
  await assert.rejects(async (): Promise<void> => {
    for await (const _entry of directory.entries()) void _entry;
  }, /aggregate rules/);
});

test("oversized ignore patterns fail before synchronous glob evaluation", (): void => {
  assert.throws(
    (): unknown => gitPatterns(process.cwd(), `${" ".repeat(250_000)}a`),
    /Ignore pattern exceeds 4096 characters/,
  );
});
