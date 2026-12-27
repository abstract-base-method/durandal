import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sandboxAssets } from "./sandbox-assets.ts";

const { npm_package_version, GITHUB_REPOSITORY, GITHUB_REF_NAME } = process.env;
const version = process.argv[2] ?? npm_package_version;
if (!version) throw new Error("Missing npm package version");
const directory = process.argv[3] ?? "dist/npm";
const repository = (GITHUB_REPOSITORY ?? "abstract-base-method/durandal").toLowerCase();
const url = `https://github.com/${repository}`;

// Bundle the private workspaces and their dependencies into a single Node CLI.
mkdirSync(directory, { recursive: true });
const executable = join(directory, "durandal.mjs");
execFileSync("bun", [
  "build",
  "--target=node",
  "--conditions=development",
  sandboxAssets(),
  "--banner=#!/usr/bin/env node",
  "--outfile",
  executable,
  "src/index.ts",
]);
chmodSync(executable, 0o755);
const manifest = {
  name: `@${repository}`,
  version,
  description: "A full-screen AI coding assistant for your terminal",
  repository: { type: "git", url: `git+${url}.git` },
  homepage: GITHUB_REF_NAME ? `${url}/releases/tag/${encodeURIComponent(GITHUB_REF_NAME)}` : url,
  publishConfig: { registry: "https://npm.pkg.github.com" },
  engines: { node: ">=24" },
  bin: { durandal: "durandal.mjs" },
  files: ["durandal.mjs"],
};
writeFileSync(join(directory, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`);
