import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { hash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";

const { GITHUB_REF_NAME: tag, GITHUB_REPOSITORY, GITHUB_SERVER_URL, IMAGE, VERSION } = process.env;
if (!tag || !GITHUB_REPOSITORY || !GITHUB_SERVER_URL || !IMAGE || !VERSION) {
  throw new Error("Missing release metadata");
}

const repo = `${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}`;
const name = GITHUB_REPOSITORY.split("/")[1];
if (!name) throw new Error("Missing GitHub repository name");
const download = `${repo}/releases/download/${encodeURIComponent(tag)}`;
const install = `## Install

- [Container image](${repo}/pkgs/container/${name}) · \`docker run --rm -it -v "$PWD:/work" ${IMAGE}:${VERSION}\`
- [npm package](${repo}/pkgs/npm/${name}) · \`npm install -g "${download}/durandal-npm.tgz"\`
- Linux · [x64](${download}/durandal-linux-amd64.tar.gz) · [ARM64](${download}/durandal-linux-arm64.tar.gz)
- macOS · [Intel](${download}/durandal-darwin-amd64.tar.gz) · [Apple silicon](${download}/durandal-darwin-arm64.tar.gz)
- [SHA-256 checksums](${download}/SHA256SUMS)`;

function publishNotes(args: string[], body: string): void {
  execFileSync("gh", ["release", ...args], {
    input: body ? `${body}\n\n${install}\n` : `${install}\n`,
    stdio: ["pipe", "inherit", "inherit"],
  });
}

function missingAssets(assets: readonly unknown[], files: string[]): string[] {
  const digests = new Map<string, string | null>();
  for (const asset of assets) {
    assert(asset && typeof asset === "object" && "name" in asset && typeof asset.name === "string");
    const digest = "digest" in asset && typeof asset.digest === "string" ? asset.digest : null;
    digests.set(asset.name, digest);
  }
  return files.filter((file: string): boolean => {
    if (!digests.has(file)) return true;
    if (digests.get(file) !== `sha256:${hash("sha256", readFileSync(`assets/${file}`))}`) {
      throw new Error(`Refusing to replace release asset ${file} with a different checksum`);
    }
    return false;
  });
}

const files = readdirSync("assets");
const assetPath = (file: string): string => `assets/${file}`;
const view = spawnSync("gh", ["release", "view", "--json", "body,assets", "--", tag], {
  encoding: "utf8",
});
if (view.error) throw view.error;
if (view.status === 0) {
  // Publishing through GitHub can create the tag and release together.
  const release: unknown = JSON.parse(view.stdout);
  assert(release && typeof release === "object");
  assert("body" in release && typeof release.body === "string");
  assert("assets" in release && Array.isArray(release.assets));
  const missing = missingAssets(release.assets, files);
  if (missing.length) {
    execFileSync("gh", ["release", "upload", "--", tag, ...missing.map(assetPath)], {
      stdio: "inherit",
    });
  }
  if (!release.body.replaceAll("\r\n", "\n").includes(install)) {
    publishNotes(["edit", "--notes-file", "-", "--", tag], release.body);
  }
} else {
  if (view.stderr.trim() !== "release not found") throw new Error(view.stderr);
  const options = ["--verify-tag", "--notes-file", "-"];
  if (VERSION.includes("-")) options.push("--prerelease");
  const ref = `refs/tags/${tag}`;
  let body = "";
  if (execFileSync("git", ["cat-file", "-t", ref], { encoding: "utf8" }).trim() === "tag") {
    body = execFileSync(
      "git",
      ["for-each-ref", "--format=%(contents:subject)%0a%0a%(contents:body)", ref],
      {
        encoding: "utf8",
      },
    ).trimEnd();
  } else {
    options.push("--generate-notes");
  }
  publishNotes(["create", ...options, "--", tag, ...files.map(assetPath)], body);
}
