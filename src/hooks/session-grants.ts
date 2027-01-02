import type { Approval } from "./decision.ts";
import type { Rule } from "./policy.ts";

export type Target =
  { kind: "none" } | { kind: "local" | "external"; path: string; pathGrants: boolean };
type Grant = {
  all: boolean;
  base: boolean;
  paths: Set<string>;
  instances: Set<string>;
};

export class SessionGrants {
  private readonly denied = new Set<string>();
  private readonly grants = new Map<string, Grant>();

  clearApprovals(): void {
    this.grants.clear();
  }

  private forTool(name: string): Grant {
    let grant = this.grants.get(name);
    if (!grant) {
      grant = { all: false, base: false, paths: new Set(), instances: new Set() };
      this.grants.set(name, grant);
    }
    return grant;
  }

  decide(
    name: string,
    target: Target,
    rule: Rule,
    id?: string,
    restriction?: "exact" | "once",
  ): "session" | "policy" | "deny" | "ask" {
    if (rule === "deny" || this.denied.has(name)) return "deny";
    if (restriction === "once") return "ask";
    const grant = this.grants.get(name);
    if (grant) {
      if (id !== undefined && grant.instances.has(id)) return "session";
      if (target.kind !== "none" && target.pathGrants && grant.paths.has(target.path))
        return "session";
      if (
        !restriction &&
        (grant.all || (grant.base && target.kind === "local" && target.pathGrants))
      )
        return "session";
    }
    if (restriction) return "ask";
    if (rule === "allow" || rule === "allow-all") return "policy";
    if (target.kind === "local" && rule === "allow-from-base") return "policy";
    return "ask";
  }

  grantInstance(name: string, id: string): void {
    this.forTool(name).instances.add(id);
  }

  approve(name: string, target: Target, choice: Approval): boolean {
    switch (choice) {
      case "deny":
        return false;
      case "deny-session":
        this.denied.add(name);
        this.grants.delete(name);
        return false;
      case "once":
        return true;
      case "session-tool":
        this.forTool(name).all = true;
        return true;
      case "session-path":
      case "allow-from-base": {
        if (target.kind === "none" || !target.pathGrants) return false;
        if (choice === "allow-from-base" && target.kind !== "local") return false;
        const grant = this.forTool(name);
        if (choice === "allow-from-base") grant.base = true;
        else grant.paths.add(target.path);
        return true;
      }
    }
  }
}
