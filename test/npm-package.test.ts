import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { setupHint } from "../src/chat/setup-hint.ts";
import { temporaryProject } from "./temporary-project.ts";

test("the npm tarball installs a working CLI offline", async (t: TestContext): Promise<void> => {
  const cwd = await temporaryProject(t);
  const directory = join(cwd, "package");
  const env = {
    ...process.env,
    npm_config_cache: join(cwd, "cache"),
    npm_config_update_notifier: "false",
    npm_config_offline: "true",
  };
  execFileSync("npm", ["run", "build:npm", "--", "1.2.3-rc.1", directory], { env });
  const tarball = execFileSync("npm", ["pack", directory, "--silent"], {
    cwd,
    env,
    encoding: "utf8",
  }).trim();
  assert.match(tarball, /-1\.2\.3-rc\.1\.tgz$/);
  execFileSync("npm", ["install", "--global", "--prefix", cwd, "--ignore-scripts", tarball], {
    cwd,
    env,
  });

  const executable = join(cwd, "bin", "durandal");
  const { PATH } = process.env;
  const options = { cwd, env: { HOME: cwd, PATH, PI_OFFLINE: "1" } };
  const help = execFileSync(executable, ["--help"], options).toString();
  assert.match(help, /^durandal --list$/m);
  assert.doesNotMatch(help, /npm run/);
  const list = spawnSync(executable, ["--list"], { ...options, encoding: "utf8" });
  assert.equal(list.status, 0, list.stderr);
  assert.ok(list.stderr.includes(setupHint), list.stderr);
  const invalid = spawnSync(executable, ["--max-concurrent-completions", "0"], {
    ...options,
    encoding: "utf8",
  });
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /requires a positive integer/);
});
