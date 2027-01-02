import type { JsonObject } from "@earendil-works/pi-durable";
import type { SessionScope } from "./approvals.ts";
import type { Target } from "./session-grants.ts";

export interface AccessChecks {
  custom?: boolean;
  sensitivePath(path: string): boolean;
  protectedWrite(path: string): boolean;
  checkWritePath(path: string, directory: boolean, signal?: AbortSignal): Promise<void>;
  inspectWeb(name: string, args: JsonObject): { preview?: JsonObject; details?: JsonObject };
}

export async function pathRestriction(
  checks: AccessChecks,
  name: string,
  target: Target,
  requested: string | undefined,
  signal?: AbortSignal,
): Promise<string | undefined> {
  if (target.kind === "none") return;
  if (!checks.custom) {
    const writes = name === "write_file" || name === "write_content" || name === "create_directory";
    const paths = new Set([target.path, requested ?? target.path]);
    if (writes) {
      for (const path of paths)
        await checks.checkWritePath(path, name === "create_directory", signal);
    }
    for (const path of paths) {
      if (checks.sensitivePath(path)) return "sensitive-files";
      if ((writes || name === "extract_container_files") && checks.protectedWrite(path))
        return "protected-writes";
    }
  }
  return target.kind === "external" ? "external-paths" : undefined;
}

export function webScope(args: JsonObject): { scope: SessionScope; id?: string } {
  const url = typeof args["url"] === "string" && URL.parse(args["url"]);
  if (!url || !["http:", "https:"].includes(url.protocol) || url.username || url.password)
    return { scope: "once" };
  const scope = typeof args["query"] === "string" ? "origin-query" : "origin";
  return { scope, id: JSON.stringify([scope, url.origin]) };
}
