import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { parse } from "smol-toml";
import { type Config, overlay } from "./config-layer.ts";

type Source = { kind: "file"; path: string; optional: boolean } | { kind: "inline"; json: string };

function readLayer(base: Config, source: Source, project: boolean = false): Config {
  const label = source.kind === "inline" ? "DURANDAL_CONFIG" : source.path;
  try {
    const content = source.kind === "inline" ? source.json : readFileSync(source.path, "utf8");
    const json =
      source.kind === "inline" ||
      source.path.endsWith(".json") ||
      content.trimStart().startsWith("{");
    const value: unknown = json ? JSON.parse(content) : parse(content);
    return overlay(base, value, project);
  } catch (error) {
    if (
      source.kind === "file" &&
      source.optional &&
      error instanceof Error &&
      "code" in error &&
      error.code === "ENOENT"
    )
      return base;
    throw new Error(`${label}: ${error instanceof Error ? error.message : error}`, {
      cause: error,
    });
  }
}

export function loadConfig(
  env: NodeJS.ProcessEnv,
  cwd: string,
  trustProject: boolean = false,
): Config {
  const { XDG_CONFIG_HOME, HOME, DURANDAL_CONFIG } = env;
  const root =
    XDG_CONFIG_HOME && isAbsolute(XDG_CONFIG_HOME)
      ? XDG_CONFIG_HOME
      : join(HOME || homedir(), ".config");
  const user = readLayer(
    {},
    { kind: "file", path: join(root, "durandal", "durandal.toml"), optional: true },
  );
  const projectSource = { kind: "file", path: join(cwd, "durandal.toml"), optional: true } as const;
  const local = trustProject ? readLayer(user, projectSource, true) : user;
  if (!DURANDAL_CONFIG) return local;
  return DURANDAL_CONFIG.trimStart().startsWith("{")
    ? readLayer(local, { kind: "inline", json: DURANDAL_CONFIG })
    : readLayer(local, { kind: "file", path: resolve(cwd, DURANDAL_CONFIG), optional: false });
}
