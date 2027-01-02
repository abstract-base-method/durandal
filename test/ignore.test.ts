import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { parsePolicy } from "../src/cli/parse-policy.ts";
import { temporaryProject } from "./temporary-project.ts";
import { toolFixture } from "./tool-fixture.ts";

test("read tools honor Git ignore rules and content searches omit sensitive files with or without Git and ripgrep", async (t: TestContext): Promise<void> => {
  const path = await temporaryProject(t);
  await mkdir(join(path, "src"));
  await mkdir(join(path, "private"));
  await mkdir(join(path, ".AWS"));
  await writeFile(join(path, ".gitignore"), "private/\n*.key\n!important.key\n/root-only\n");
  await writeFile(join(path, "src", ".gitignore"), "nested.txt\n!allowed.key\n");
  for (const name of [".ignore", ".rgignore", ".hgignore", ".svnignore"]) {
    await writeFile(join(path, name), "extra.txt\n");
  }
  for (const file of [
    "private/secret.txt",
    "private/.gitignore",
    "src/nested.txt",
    "plain.key",
    "root-only",
    "extra.txt",
    "important.key",
    "src/allowed.key",
    "src/root-only",
    ".visible",
    ".env.local",
    ".env.example",
    ".AWS/config",
  ]) {
    await writeFile(join(path, file), "sentinel");
  }
  await writeFile(join(path, "large.PEM"), "sentinel".repeat(150_000));
  await symlink(join(path, "private", "secret.txt"), join(path, "alias"));
  const { invoke } = await toolFixture(t, { permissions: parsePolicy("allow-all") });
  const { PATH: original } = process.env;
  try {
    for (const bin of [original, path]) {
      if (bin !== undefined) Object.assign(process.env, { PATH: bin });
      for (const file of ["private/secret.txt", "src/nested.txt", "alias"]) {
        assert.match(await invoke("read_file", { path: join(path, file) }), /ignore rules/);
      }
      assert.match(
        await invoke("read_content", { path: join(path, "plain.key"), startLine: 1, endLine: 1 }),
        /ignore rules/,
      );
      assert.match(await invoke("list_directory", { path: join(path, "private") }), /ignore rules/);
      assert.equal(await invoke("read_file", { path: join(path, "important.key") }), "sentinel");
      assert.equal(await invoke("read_file", { path: join(path, "extra.txt") }), "sentinel");
      const args = { path, recursive: true };
      for (const output of [
        await invoke("list_directory", args),
        await invoke("search_directory", { ...args, pattern: ".", target: "name" }),
      ]) {
        assert.doesNotMatch(output, /private|plain\.key|nested\.txt|"root-only"/);
        for (const file of [
          "src/allowed.key",
          "important.key",
          "src/root-only",
          ".visible",
          "extra.txt",
          ".env.local",
          ".env.example",
          ".AWS/config",
          "large.PEM",
        ])
          assert.ok(output.includes(file), output);
      }
      const content = await invoke("search_directory", {
        ...args,
        pattern: "sentinel",
        target: "content",
      });
      assert.doesNotMatch(
        content,
        /private|plain\.key|nested\.txt|"root-only"|allowed\.key|important\.key|\.env\.local|\.AWS|large\.PEM/,
      );
      for (const file of ["src/root-only", ".visible", "extra.txt", ".env.example"])
        assert.ok(content.includes(file), content);
      assert.equal(
        await invoke("search_directory", {
          path: join(path, ".AWS"),
          pattern: "sentinel",
          target: "content",
        }),
        "[]",
      );
    }
  } finally {
    if (original === undefined) Reflect.deleteProperty(process.env, "PATH");
    else Object.assign(process.env, { PATH: original });
  }
});

test("Git worktrees honor repository excludes and nested negations", async (t: TestContext): Promise<void> => {
  const path = await temporaryProject(t);
  try {
    execFileSync("git", ["init", "--quiet", path]);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT")
      return t.skip("Git unavailable");
    throw error;
  }
  await mkdir(join(path, "sub"));
  await writeFile(join(path, ".git", "info", "exclude"), "*.local\n");
  await writeFile(join(path, "sub", ".gitignore"), "!keep.local\n");
  await writeFile(join(path, "sub", "keep.local"), "visible");
  await writeFile(join(path, "sub", "secret.local"), "sensitive");
  const { invoke } = await toolFixture(t, { permissions: parsePolicy("allow-all") });
  assert.match(
    await invoke("read_file", { path: join(path, "sub", "secret.local") }),
    /ignore rules/,
  );
  assert.equal(await invoke("read_file", { path: join(path, "sub", "keep.local") }), "visible");
  for (const [name, args] of [
    ["write_file", { path: join(path, "sub", "secret.local"), content: "changed" }],
    [
      "write_content",
      { path: join(path, "sub", "secret.local"), startLine: 1, endLine: 1, content: "changed" },
    ],
    ["create_directory", { path: join(path, "blocked.local", "child"), recursive: true }],
  ] as const) {
    assert.match(await invoke(name, args), /ignore rules/);
  }
  assert.equal(await readFile(join(path, "sub", "secret.local"), "utf8"), "sensitive");
  const output = await invoke("list_directory", { path, recursive: true });
  assert.doesNotMatch(output, /secret\.local|"\.git"/);
  assert.match(output, /keep\.local/);
  const config = join(path, ".git", "config");
  const contents = "[core]\n\tbare = false\n";
  assert.match(await invoke("write_file", { path: config, content: contents }), /Wrote/);
  assert.equal(await readFile(config, "utf8"), contents);
  assert.match(await invoke("read_file", { path: config }), /ignore rules/);
  const hooks = join(path, ".git", "custom-hooks");
  assert.match(await invoke("create_directory", { path: hooks }), /Directory ready/);
  assert.doesNotMatch(
    await invoke("list_directory", { path, recursive: true }),
    /\.git\/|custom-hooks/,
  );
});
