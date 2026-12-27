import { realpathSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import type { Context } from "@earendil-works/chord/context";
import { copyJson } from "@earendil-works/chord/json";
import type { HookApi, JsonObject, ToolHookCall } from "@earendil-works/pi-durable";
import type { Approvals } from "./approvals.ts";
import { canonicalPath } from "./canonical-path.ts";
import { blanketModes, defaultPolicy, type Policy, permissionModes, policyRule } from "./policy.ts";
import { SessionGrants, type Target } from "./session-grants.ts";

type Decision =
  | { block: string }
  | { arguments: JsonObject; pathsChanged(): Promise<boolean>; intelligentlyApproved?: true };

export class Permissions implements Approvals {
  private readonly base: string;
  private readonly initial: Policy;
  private policy: Policy;
  private grants = new SessionGrants();
  private readonly pending = new Map<string, Promise<void>>();
  prompt: Approvals["prompt"];
  review?: (call: ToolHookCall, api: HookApi, ctx: Context) => Promise<boolean>;
  changed?: () => void;

  constructor(policy: Policy = defaultPolicy(), base: string = process.cwd()) {
    this.base = realpathSync(base);
    this.initial = policy;
    this.policy = policy;
  }

  get mode(): Policy["mode"] {
    return this.policy.mode;
  }

  get modes(): readonly Policy["mode"][] {
    return this.initial.mode === "by-tool" ? permissionModes : blanketModes;
  }

  resetSession(): void {
    this.grants = new SessionGrants();
    this.policy = this.initial;
    this.changed?.();
  }

  setMode(mode: string): void {
    const selected = this.modes.find((value: Policy["mode"]): boolean => value === mode);
    if (!selected) throw new Error("Choose a mode from /permissions.");
    this.policy = selected === "by-tool" ? this.initial : { mode: selected };
    this.changed?.();
  }

  enabled(name: string): boolean {
    return this.grants.decide(name, { kind: "none" }, policyRule(this.policy, name)) !== "deny";
  }

  private async target(path: unknown): Promise<Target> {
    if (typeof path !== "string") return { kind: "none" };
    const absolute = await canonicalPath(resolve(this.base, path));
    const name = relative(this.base, absolute);
    const outside = isAbsolute(name) || name === ".." || name.startsWith(`..${sep}`);
    return { kind: outside ? "external" : "local", path: absolute };
  }

  async check(call: ToolHookCall, api: HookApi, ctx: Context): Promise<Decision> {
    const { name } = call;
    const blocked = { block: `Permission denied for ${name}.` };
    if (policyRule(this.policy, name) === "deny") return blocked;
    const args = copyJson(call.arguments);
    if (!args || typeof args !== "object" || Array.isArray(args)) return blocked;
    const { path } = args;
    const target = await this.target(path);
    const allowed = {
      pathsChanged,
      arguments: target.kind === "none" ? args : { ...args, path: target.path },
    };
    const paths = target.kind === "none" ? [] : [target.path];
    // Show the actual host directories at approval time. A launch is still
    // a tool-level operation, even if every mount is under the project root.
    const { mounts } = args;
    if (name === "launch_container" && Array.isArray(mounts)) {
      for (const mount of mounts) {
        if (!mount || typeof mount !== "object" || Array.isArray(mount)) return blocked;
        const { source } = mount;
        if (typeof source !== "string") return blocked;
        const absolute = await canonicalPath(resolve(this.base, source));
        Object.assign(mount, { source: absolute });
        paths.push(absolute);
      }
    }
    async function pathsChanged(): Promise<boolean> {
      for (const path of paths) if ((await canonicalPath(path)) !== path) return true;
      return false;
    }

    // Overlapping agents share grants. Re-evaluate the policy after every prompt.
    for (;;) {
      ctx.abortSignal?.throwIfAborted();
      const decision = this.grants.decide(name, target, policyRule(this.policy, name));
      if (decision === "deny") return blocked;
      if (decision === "allow") return allowed;
      const prior = this.pending.get(name);
      if (!prior) break;
      await prior;
      if (await pathsChanged()) return blocked;
    }

    const pending = Promise.withResolvers<void>();
    this.pending.set(name, pending.promise);
    try {
      const policy = this.policy;
      if (policy.mode === "intelligent" && this.review) {
        const lowRisk = await this.review(
          { ...call, arguments: structuredClone(allowed.arguments) },
          api,
          ctx,
        );
        ctx.abortSignal?.throwIfAborted();
        if (await pathsChanged()) return blocked;
        ctx.abortSignal?.throwIfAborted();
        const decision = this.grants.decide(name, target, policyRule(this.policy, name));
        if (decision === "deny") return blocked;
        if (decision === "allow") return allowed;
        // A verdict applies only to this call under the policy that requested it.
        if (lowRisk && this.policy === policy) return { ...allowed, intelligentlyApproved: true };
      }
      const choice = await this.prompt?.(
        { ...call, arguments: structuredClone(allowed.arguments) },
        ctx.abortSignal,
        api.conversationId,
        target.kind === "local" ? this.base : undefined,
      );
      ctx.abortSignal?.throwIfAborted();
      if (!choice) return blocked;
      // A symlink or the session policy may have changed while awaiting approval.
      if (choice !== "deny" && choice !== "deny-session") {
        if (await pathsChanged()) return blocked;
        ctx.abortSignal?.throwIfAborted();
      }
      if (choice !== "deny-session" && policyRule(this.policy, name) === "deny") return blocked;
      const approved = this.grants.approve(name, target, choice);
      if (choice === "deny-session") this.changed?.();
      return approved ? allowed : blocked;
    } finally {
      this.pending.delete(name);
      pending.resolve();
    }
  }
}
