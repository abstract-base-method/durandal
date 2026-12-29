import type { Approval } from "./decision.ts";
import type { Rule } from "./policy.ts";

export type Target =
  { kind: "none" } | { kind: "local" | "external"; path: string; pathGrants: boolean };
type Grant =
  | { scope: "instances"; ids: Set<string> }
  | { scope: "allow" | "deny" }
  | { scope: "paths"; base: boolean; paths: Set<string> };

export class SessionGrants {
  private readonly grants = new Map<string, Grant>();

  private explicitlyAllows(name: string, target: Target, id?: string): boolean {
    const grant = this.grants.get(name);
    if (grant?.scope === "instances") return id !== undefined && grant.ids.has(id);
    if (grant?.scope === "allow") return true;
    if (grant?.scope !== "paths" || target.kind === "none" || !target.pathGrants) return false;
    if (grant.base && target.kind === "local") return true;
    return grant.paths.has(target.path);
  }

  decide(
    name: string,
    target: Target,
    rule: Rule,
    id?: string,
  ): "session" | "policy" | "deny" | "ask" {
    const grant = this.grants.get(name);
    if (rule === "deny" || grant?.scope === "deny") return "deny";
    if (this.explicitlyAllows(name, target, id)) return "session";
    if (rule === "allow" || rule === "allow-all") return "policy";
    if (target.kind === "local" && rule === "allow-from-base") return "policy";
    return "ask";
  }

  grantInstance(name: string, id: string): void {
    const grant = this.grants.get(name) ?? { scope: "instances", ids: new Set<string>() };
    if (grant.scope !== "instances") return;
    grant.ids.add(id);
    this.grants.set(name, grant);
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
