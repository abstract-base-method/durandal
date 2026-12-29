import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { setupHint } from "../src/chat/setup-hint.ts";

test("the standalone CLI works outside the checkout without a runtime", (t: TestContext): void => {
  const cwd = mkdtempSync(join(tmpdir(), "durandal-build-"));
  t.after((): void => rmSync(cwd, { recursive: true, force: true }));
  const executable = join(cwd, "durandal");
  execFileSync("npm", ["run", "compile", "--", "--outfile", executable]);
  const options = {
    cwd,
    env: { HOME: cwd, PATH: "", PI_OFFLINE: "1" },
    timeout: 10000,
  };

  const help = execFileSync(executable, ["--help"], options).toString();
  assert.match(help, /^durandal --list$/m);
  assert.match(help, /^durandal clean$/m);
  assert.doesNotMatch(help, /npm run/);

  const clean = execFileSync(executable, ["clean"], {
    ...options,
    env: { ...options.env, DURANDAL_CONFIG: "{invalid" },
  });
  assert.match(clean.toString(), /No running Durandal SearXNG container/);

  writeFileSync(join(cwd, ".env"), "DURANDAL_THEME=unknown\n");
  const list = spawnSync(executable, ["--list"], { ...options, encoding: "utf8" });
  assert.equal(list.status, 0, list.stderr);
  assert.equal(list.stderr.trim(), setupHint);

  const invalid = spawnSync(executable, ["--max-concurrent-completions", "0"], {
    ...options,
    encoding: "utf8",
  });
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /requires a positive integer/);
});
