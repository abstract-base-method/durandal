import { isAbsolute, relative, sep } from "node:path";
import type { ToolHookCall } from "@earendil-works/pi-durable";

const localTools = new Set([
  "read_file",
  "read_content",
  "write_file",
  "write_content",
  "list_directory",
  "search_directory",
  "create_directory",
]);

const sensitiveNames = new Set([
  "credentials",
  "secrets",
  "secret",
  "id_rsa",
  "id_ed25519",
  "durandal.toml",
  "agents.md",
]);

export function eligibleForIntelligentReview(
  call: ToolHookCall,
  base: string,
  builtIn: boolean,
): boolean {
  if (!builtIn) return false;
  if (call.name === "question") return true;
  if (!localTools.has(call.name)) return false;
  if (call.name === "search_directory" && call.arguments["target"] !== "name") return false;
  if (call.name === "search_directory" || call.name === "list_directory") {
    const { recursive, maxDepth } = call.arguments;
    if (recursive === true || (recursive !== false && maxDepth !== undefined)) return false;
  }
  const path = call.arguments["path"];
  if (typeof path !== "string") return false;
  const fromBase = relative(base, path);
  if (isAbsolute(fromBase) || fromBase === ".." || fromBase.startsWith(`..${sep}`)) return false;
  const parts = fromBase.toLowerCase().split(sep);
  return !parts.some(
    (part: string): boolean =>
      part.startsWith(".") || sensitiveNames.has(part) || /\.(?:pem|key|p12|pfx)$/.test(part),
  );
}
