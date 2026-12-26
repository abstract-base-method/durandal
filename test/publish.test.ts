import assert from "node:assert/strict";
import { type SpawnSyncReturns, spawnSync } from "node:child_process";
import { hash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { fileURLToPath } from "node:url";
import { temporaryProject } from "./temporary-project.ts";

const script = fileURLToPath(new URL("../release/publish.ts", import.meta.url));

async function fixture(t: TestContext): Promise<string> {
  const cwd = await temporaryProject(t);
  mkdirSync(join(cwd, "assets"));
  writeFileSync(join(cwd, "assets", "durandal-npm.tgz"), "package");
  writeFileSync(join(cwd, "assets", "SHA256SUMS"), "checksums");
  writeFileSync(
    join(cwd, "gh"),
    `#!${process.execPath}
const fs = require("node:fs");
const [, , , command, ...args] = process.argv;
if (command === "view") {
  if (process.env.ERROR) {
    console.error(process.env.ERROR);
    process.exit(1);
  }
  console.log(process.env.RELEASE);
} else {
  console.log(command, ...args);
  if (command === "upload" && process.env.FAIL_UPLOAD) process.exit(1);
  if (args.includes("--notes-file")) fs.writeFileSync("notes", fs.readFileSync(0));
}
`,
    { mode: 0o755 },
  );
  writeFileSync(
    join(cwd, "git"),
    `#!${process.execPath}
console.log(process.argv[2] === "cat-file" ? process.env.TAG_TYPE : "Annotated notes");
`,
    { mode: 0o755 },
  );
  return cwd;
}

function publish(cwd: string, env: NodeJS.ProcessEnv): SpawnSyncReturns<string> {
  return spawnSync(process.execPath, [script], {
    cwd,
    encoding: "utf8",
    env: {
      PATH: cwd,
      GITHUB_SERVER_URL: "https://github.com",
      GITHUB_REPOSITORY: "owner/durandal",
      GITHUB_REF_NAME: "0.1.0",
      IMAGE: "ghcr.io/owner/durandal",
      VERSION: "0.1.0",
      ...env,
    },
  });
}

test("an existing release keeps its notes and gains missing downloads once", async (t: TestContext): Promise<void> => {
  const cwd = await fixture(t);
  const body = "Initial release of Durandal";
  const first = publish(cwd, { RELEASE: JSON.stringify({ body, assets: [] }) });
  assert.equal(first.status, 0, first.stderr);
  assert.equal(
    first.stdout.trim(),
    "upload -- 0.1.0 assets/SHA256SUMS assets/durandal-npm.tgz\nedit --notes-file - -- 0.1.0",
  );
  const notes = readFileSync(join(cwd, "notes"), "utf8");
  assert.ok(notes.startsWith(`${body}\n\n## Install`));
  assert.ok(notes.includes("/releases/download/0.1.0/SHA256SUMS"));

  const assets = [{ name: "durandal-npm.tgz", digest: `sha256:${hash("sha256", "package")}` }];
  const retry = publish(cwd, { RELEASE: JSON.stringify({ body: notes, assets }) });
  assert.equal(retry.status, 0, retry.stderr);
  assert.equal(retry.stdout.trim(), "upload -- 0.1.0 assets/SHA256SUMS");
  assert.equal(readFileSync(join(cwd, "notes"), "utf8"), notes);
});

test("lookup errors, asset conflicts and upload failures stop publication", async (t: TestContext): Promise<void> => {
  const cwd = await fixture(t);
  const failed = publish(cwd, { ERROR: "HTTP 403" });
  assert.match(failed.stderr, /HTTP 403/);
  assert.equal(failed.status, 1);
  assert.equal(failed.stdout, "");
  const assets = [{ name: "durandal-npm.tgz", digest: "sha256:other" }];
  const conflict = publish(cwd, { RELEASE: JSON.stringify({ body: "", assets }) });
  assert.match(conflict.stderr, /Refusing to replace/);
  assert.equal(conflict.status, 1);
  assert.equal(conflict.stdout, "");
  const upload = publish(cwd, {
    RELEASE: JSON.stringify({ body: "", assets: [] }),
    FAIL_UPLOAD: "1",
  });
  assert.equal(upload.status, 1);
  assert.equal(upload.stdout.trim(), "upload -- 0.1.0 assets/SHA256SUMS assets/durandal-npm.tgz");
});

test("new releases use tag notes or generated notes and retain prerelease handling", async (t: TestContext): Promise<void> => {
  const cwd = await fixture(t);
  const ERROR = "release not found";
  const annotated = publish(cwd, { ERROR, TAG_TYPE: "tag" });
  assert.equal(annotated.status, 0, annotated.stderr);
  assert.equal(
    annotated.stdout.trim(),
    "create --verify-tag --notes-file - -- 0.1.0 assets/SHA256SUMS assets/durandal-npm.tgz",
  );
  assert.match(readFileSync(join(cwd, "notes"), "utf8"), /^Annotated notes\n\n## Install/);
  const lightweight = publish(cwd, {
    ERROR,
    TAG_TYPE: "commit",
    VERSION: "0.1.0-rc.1",
    GITHUB_REF_NAME: "v0.1.0-rc.1",
  });
  assert.equal(lightweight.status, 0, lightweight.stderr);
  assert.ok(lightweight.stdout.includes("--prerelease --generate-notes -- v0.1.0-rc.1"));
  assert.match(readFileSync(join(cwd, "notes"), "utf8"), /^## Install/);
});
