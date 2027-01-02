import { lstat } from "node:fs/promises";
import { isAbsolute, relative, sep } from "node:path";
import { protectedWrite, sensitivePath, traversalDepth } from "@durandal/tools";
import type { ToolHookCall } from "@earendil-works/pi-durable";
import { bool, compile, int, obj, opt, type Static, str } from "@earendil-works/pi-schema";

export const factSchema = obj({
  externalPath: opt(bool()),
  sensitivePath: opt(bool()),
  protectedPath: opt(bool()),
  hiddenPath: opt(bool()),
  directory: opt(bool()),
  overwrite: opt(bool()),
  recursive: opt(bool()),
  customTool: opt(bool()),
  fileExists: opt(bool()),
  externalContainer: opt(bool()),
  sensitiveContentDetected: opt(bool()),
  shell: opt(bool()),
  removeOnExit: opt(bool()),
  localExecution: opt(bool()),
  argumentsModified: opt(bool()),
  sessionOnly: opt(bool()),
  fileSize: opt(int()),
  depth: opt(int()),
  contentBytes: opt(int()),
  portsPublished: opt(int()),
  effectiveLimit: opt(int()),
  questionCount: opt(int()),
  canonicalPath: opt(str()),
  relativePath: opt(str()),
  container: opt(str()),
  image: opt(str()),
  host: opt(str()),
  protocol: opt(str()),
  endpoint: opt(str()),
  disclosure: opt(str()),
  action: opt(str()),
  transferDirection: opt(str()),
  agent: opt(str()),
  service: opt(
    obj({
      runtime: str(),
      image: str(),
      name: str(),
      publish: str(),
      tmpfs: str(),
      entrypoint: str(),
      command: str(),
    }),
  ),
});

const validator = compile(factSchema);

export interface Inspection {
  facts: Static<typeof factSchema>;
  unknown: Set<string>;
  missing?: string;
}
export async function inspectOperation(
  call: ToolHookCall,
  base: string,
  initial: unknown,
): Promise<Inspection> {
  if (!validator.check(initial)) throw new Error("Invalid review facts.");
  const facts = { ...initial };
  const unknown = new Set<string>();
  const result: Inspection = { facts, unknown };
  const { name, arguments: args } = call;
  const { path, content, recursive, maxDepth, container, url, command, questions } = args;
  if (typeof path === "string") {
    const fromBase = relative(base, path);
    const external = isAbsolute(fromBase) || fromBase === ".." || fromBase.startsWith(".." + sep);
    facts.canonicalPath = path;
    facts.sensitivePath = sensitivePath(path);
    facts.protectedPath = protectedWrite(path);
    facts.externalPath = external;
    if (!external) facts.relativePath = fromBase;
    facts.hiddenPath = (external ? path : fromBase)
      .split(sep)
      .some((part: string): boolean => part.startsWith("."));
    const writes = ["write_file", "write_content", "extract_container_files"].includes(name);
    try {
      const stat = await lstat(path);
      facts.fileExists = true;
      facts.fileSize = stat.size;
      facts.directory = stat.isDirectory();
      if (writes) facts.overwrite = true;
    } catch (error: unknown) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") {
        facts.fileExists = false;
        if (writes) facts.overwrite = false;
      } else {
        for (const key of ["fileExists", "fileSize", "directory", "overwrite"]) unknown.add(key);
        if (writes) result.missing = "Cannot determine overwrite status";
      }
    }
  }
  if (typeof content === "string") facts.contentBytes = Buffer.byteLength(content);
  if (name === "list_directory" || name === "search_directory") {
    const depth = traversalDepth(
      typeof recursive === "boolean" ? recursive : undefined,
      typeof maxDepth === "number" ? maxDepth : undefined,
    );
    facts.depth = depth;
    facts.recursive = depth > 1;
  }
  if (name === "create_directory") facts.recursive = recursive === true;
  if (typeof url === "string") {
    const target = new URL(url);
    facts.host = target.hostname;
    facts.protocol = target.protocol;
  }
  if (name === "web_search") {
    facts.effectiveLimit = typeof args["limit"] === "number" ? args["limit"] : 5;
    if (!facts.endpoint && !facts.service) result.missing = "Search destination unavailable";
  }
  if (command !== undefined) facts.shell = typeof command === "string";
  if (name === "launch_container") {
    if (typeof facts.image !== "string") unknown.add("image");
    facts.portsPublished = Array.isArray(args["ports"]) ? args["ports"].length : 0;
    facts.removeOnExit = args["removeOnExit"] === true;
  }
  if (typeof container === "string" && facts.externalContainer === undefined) {
    unknown.add("externalContainer");
    result.missing = "Container ownership unavailable";
  }
  if (name === "list_containers") facts.sessionOnly = args["all"] !== true;
  if (name === "copy_to_container" || name === "extract_container_files")
    facts.transferDirection = name === "copy_to_container" ? "upload" : "download";
  if (name === "subagent")
    facts.action = typeof args["action"] === "string" ? args["action"] : "unknown";
  if (Array.isArray(questions)) facts.questionCount = questions.length;
  return result;
}
