import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { fileURLToPath } from "node:url";
import { releaseVersion } from "../release/version.ts";
import { temporaryProject } from "./temporary-project.ts";

test("release versions accept stable and prerelease tags with an optional v", (): void => {
  assert.equal(releaseVersion("v1.2.3", undefined), "1.2.3");
  assert.equal(releaseVersion("0.10.0-rc.1", "123"), "0.10.0-rc.1");
  assert.equal(releaseVersion("v1.0.0-01beta.0", "123"), "1.0.0-01beta.0");
  const longest = `1.0.0-${"x".repeat(122)}`;
  assert.equal(releaseVersion(`v${longest}`, "123"), longest);
});

test("other tags get a unique prerelease version for npm and the image", (): void => {
  for (const tag of ["nightly", "v01.0.0", "1.0.0-01", "1.0.0+build", `1.0.0-${"x".repeat(123)}`]) {
    assert.equal(releaseVersion(tag, "456"), "0.0.0-tag.456", tag);
  }
  assert.throws((): string => releaseVersion("nightly", undefined), /run ID/);
  assert.throws((): string => releaseVersion("nightly", "oops"), /run ID/);
});

test("release archives contain only a CLI that passed the help check", async (t: TestContext): Promise<void> => {
  const cwd = await temporaryProject(t);
  const script = fileURLToPath(new URL("../release/assets.ts", import.meta.url));
  const dist = join(cwd, "dist");
  const binary = join(dist, "durandal");
  mkdirSync(dist);
  writeFileSync(binary, `#!${process.execPath}\nconsole.log("wrong help");\n`, { mode: 0o755 });
  const failed = spawnSync(process.execPath, [script], { cwd, encoding: "utf8" });
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /Unexpected standalone CLI help/);
  assert.equal(existsSync(join(dist, "assets")), false);

  writeFileSync(binary, `#!${process.execPath}\nconsole.log("durandal --list");\n`);
  execFileSync(process.execPath, [script], { cwd });
  const arch = process.arch === "x64" ? "amd64" : process.arch;
  const archive = join(dist, "assets", `durandal-${process.platform}-${arch}.tar.gz`);
  assert.equal(execFileSync("tar", ["-tzf", archive], { encoding: "utf8" }).trim(), "durandal");
});
