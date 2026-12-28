import type { Approval } from "./decision.ts";
import type { Rule } from "./policy.ts";

export type Target =
  { kind: "none" } | { kind: "local" | "external"; path: string; pathGrants: boolean };
type Grant = { scope: "allow" | "deny" } | { scope: "paths"; base: boolean; paths: Set<string> };

export class SessionGrants {
  private readonly grants = new Map<string, Grant>();

  explicitlyAllows(name: string, target: Target): boolean {
    const grant = this.grants.get(name);
    if (grant?.scope === "allow") return true;
    if (grant?.scope !== "paths" || target.kind === "none" || !target.pathGrants) return false;
    if (grant.base && target.kind === "local") return true;
    return grant.paths.has(target.path);
  }

  decide(name: string, target: Target, rule: Rule): "allow" | "deny" | "ask" {
    const grant = this.grants.get(name);
    if (rule === "deny" || grant?.scope === "deny") return "deny";
    if (rule === "allow" || rule === "allow-all" || grant?.scope === "allow") return "allow";
    if (target.kind === "none") return "ask";
    if (target.kind === "local" && rule === "allow-from-base") return "allow";
    if (grant?.scope !== "paths" || !target.pathGrants) return "ask";
    if (grant.base && target.kind === "local") return "allow";
    return grant.paths.has(target.path) ? "allow" : "ask";
  }

  approve(name: string, target: Target, choice: Approval): boolean {
    switch (choice) {
      case "deny":
        return false;
      case "deny-session":
        this.grants.set(name, { scope: "deny" });
        return false;
      case "once":
        return true;
      case "session-tool":
        this.grants.set(name, { scope: "allow" });
        return true;
      case "session-path":
      case "allow-from-base": {
        if (target.kind === "none") return false;
        if (!target.pathGrants) return false;
        if (choice === "allow-from-base" && target.kind !== "local") return false;
        const grant = this.grants.get(name) ?? {
          scope: "paths",
          base: false,
          paths: new Set<string>(),
        };
        if (grant.scope !== "paths") return false;
        if (choice === "allow-from-base") grant.base = true;
        else grant.paths.add(target.path);
        this.grants.set(name, grant);
        return true;
      }
    }
  }
}
