import { execFileSync } from "node:child_process";
import { mkdirSync, renameSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { releaseVersion } from "./version.ts";

const { values } = parseArgs({ options: { npm: { type: "boolean" } } });
const { arch, platform } = process;
if ((platform !== "darwin" && platform !== "linux") || (arch !== "x64" && arch !== "arm64")) {
  throw new Error(`Unsupported release platform: ${platform}-${arch}`);
}
const target = `${platform}-${arch === "x64" ? "amd64" : arch}`;
const assets = "dist/assets";
const help = execFileSync("./dist/durandal", ["--help"], { encoding: "utf8" });
if (!/^durandal --list$/m.test(help)) throw new Error("Unexpected standalone CLI help");

mkdirSync(assets, { recursive: true });
execFileSync("tar", ["-czf", join(assets, `durandal-${target}.tar.gz`), "-C", "dist", "durandal"]);

if (values.npm) {
  const { GITHUB_REF_NAME, GITHUB_RUN_ID } = process.env;
  const args = GITHUB_REF_NAME ? ["--", releaseVersion(GITHUB_REF_NAME, GITHUB_RUN_ID)] : [];
  execFileSync("npm", ["run", "build:npm", ...args], { stdio: "inherit" });
  const tarball = execFileSync(
    "npm",
    ["pack", "./dist/npm", "--pack-destination", assets, "--silent"],
    { encoding: "utf8" },
  ).trim();
  renameSync(join(assets, tarball), join(assets, "durandal-npm.tgz"));
}
