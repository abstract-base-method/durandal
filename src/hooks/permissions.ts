import { realpathSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import type { Context } from "@earendil-works/chord/context";
import { copyJson } from "@earendil-works/chord/json";
import type { HookApi, JsonObject, ToolHookCall } from "@earendil-works/pi-durable";
import type { Approvals } from "./approvals.ts";
import { canonicalPath } from "./canonical-path.ts";
import { type Containers, containerAccess } from "./container-access.ts";
import type { Approval } from "./decision.ts";
import { blanketModes, defaultPolicy, type Policy, permissionModes, policyRule } from "./policy.ts";
import { SessionGrants, type Target } from "./session-grants.ts";

export type PermissionDecision =
  | { kind: "deny"; block: string }
  | {
      kind: "allow";
      arguments: JsonObject;
      trackLaunch?: () => () => void;
      verify?: () => Promise<boolean>;
      pathsChanged(): Promise<boolean>;
      isCurrent(): boolean;
      basis: "policy" | "session" | "once" | "intelligent";
    };
export type ReviewDecision =
  | { kind: "ask"; reason?: string }
  | { kind: "allow"; isCurrent(): boolean; verify?: () => Promise<boolean> };

export class Permissions implements Approvals {
  private readonly base: string;
  private readonly initial: Policy;
  private policy: Policy;
  private grants = new SessionGrants();
  private policyRevision = 0;
  private readonly pending = new Map<string, Promise<void>>();
  containers?: Containers;
  prompt: Approvals["prompt"];
  onApproval?: (call: ToolHookCall, waiting: boolean) => void;
  review?: (
    call: ToolHookCall,
    api: HookApi,
    ctx: Context,
    details: JsonObject,
    supplied: JsonObject,
  ) => Promise<ReviewDecision>;
  changed?: () => void;
  checked?: (call: ToolHookCall, decision: PermissionDecision) => void;
  private readonly instructionRead: ((canonicalPath: string) => boolean) | undefined;

  constructor(
    policy: Policy = defaultPolicy(),
    base: string = process.cwd(),
    instructionRead?: (canonicalPath: string) => boolean,
  ) {
    this.base = realpathSync(base);
    this.initial = policy;
    this.policy = policy;
    this.instructionRead = instructionRead;
  }

  get mode(): Policy["mode"] {
    return this.policy.mode;
  }

  get usesDecisionModel(): boolean {
    return this.policy.mode === "intelligent";
  }

  get modes(): readonly Policy["mode"][] {
    return this.initial.mode === "by-tool" ? permissionModes : blanketModes;
  }

  resetSession(): void {
    this.containers?.reset();
    this.grants = new SessionGrants();
    if (this.policy !== this.initial) this.policyRevision += 1;
    this.policy = this.initial;
    this.changed?.();
  }

  setMode(mode: string): void {
    const selected = this.modes.find((value: Policy["mode"]): boolean => value === mode);
    if (!selected) throw new Error("Choose a mode from /permissions.");
    const overrides =
      this.initial.overrides ?? (this.initial.mode === "by-tool" ? this.initial.rules : undefined);
    const next =
      selected === "by-tool" ? this.initial : { mode: selected, ...(overrides && { overrides }) };
    if (next !== this.policy) this.policyRevision += 1;
    this.policy = next;
    this.changed?.();
  }

  enabled(name: string): boolean {
    return this.grants.decide(name, { kind: "none" }, policyRule(this.policy, name)) !== "deny";
  }

  private async waitForApproval<T>(call: ToolHookCall, wait: () => Promise<T>): Promise<T> {
    this.onApproval?.(call, true);
    try {
      return await wait();
    } finally {
      this.onApproval?.(call, false);
    }
  }

  private async target(path: unknown, pathGrants: boolean): Promise<Target> {
    if (typeof path !== "string") return { kind: "none" };
    const absolute = await canonicalPath(resolve(this.base, path));
    const name = relative(this.base, absolute);
    const outside = isAbsolute(name) || name === ".." || name.startsWith(`..${sep}`);
    return { kind: outside ? "external" : "local", path: absolute, pathGrants };
  }

  async check(
    call: ToolHookCall,
    api: HookApi,
    ctx: Context,
    displayArguments?: JsonObject,
  ): Promise<PermissionDecision> {
    const { name } = call;
    const blocked: PermissionDecision = { kind: "deny", block: `Permission denied for ${name}.` };
    if (policyRule(this.policy, name) === "deny") return blocked;
    const args = copyJson(call.arguments);
    if (!args || typeof args !== "object" || Array.isArray(args)) return blocked;
    if (displayArguments && Object.hasOwn(args, "authorizationDetails")) return blocked;
    const access = await containerAccess(this.containers, name, args, ctx.abortSignal);
    const { scope } = access;
    const instance = scope === "image" || scope === "container" ? access.id : undefined;
    const { path } = args;
    const transfer = name === "copy_to_container" || name === "extract_container_files";
    const target = await this.target(path, !transfer);
    const decide = (): "allow" | "deny" | "ask" =>
      this.grants.decide(name, target, policyRule(this.policy, name, access.automatic), instance);
    const effectiveArguments = (): JsonObject =>
      target.kind === "none" ? args : { ...args, path: target.path };
    const promptedArguments = (): JsonObject => {
      const result = structuredClone(effectiveArguments());
      const details = access.pinned ?? displayArguments;
      if (details) result["authorizationDetails"] = structuredClone(details);
      return result;
    };
    let trackLaunch: (() => () => void) | undefined;
    const allowed = (
      basis: "policy" | "session" | "once" | "intelligent",
      policySnapshot: Policy = this.policy,
      revision: number = this.policyRevision,
      reviewIsCurrent: () => boolean = (): boolean => true,
    ): PermissionDecision => ({
      kind: "allow",
      ...(trackLaunch && { trackLaunch }),
      pathsChanged,
      arguments: { ...effectiveArguments(), ...access.pinned },
      isCurrent: (): boolean =>
        this.policy === policySnapshot && this.policyRevision === revision && reviewIsCurrent(),
      basis,
    });
    // Do not let an alias discard an ignored component of the requested host path.
    if (
      (name === "copy_to_container" || name === "extract_container_files") &&
      (typeof path !== "string" ||
        target.kind === "none" ||
        resolve(this.base, path) !== target.path)
    )
      return blocked;
    async function pathsChanged(): Promise<boolean> {
      return target.kind !== "none" && (await canonicalPath(target.path)) !== target.path;
    }

    // Overlapping agents share grants. Re-evaluate the policy after every prompt.
    for (;;) {
      ctx.abortSignal?.throwIfAborted();
      const decision = decide();
      if (decision === "deny") return blocked;
      if (decision === "allow")
        return allowed(this.grants.explicitlyAllows(name, target, instance) ? "session" : "policy");
      if (
        (name === "read_file" || name === "read_content") &&
        target.kind !== "none" &&
        typeof path === "string" &&
        resolve(this.base, path) === target.path &&
        !this.usesDecisionModel &&
        this.instructionRead?.(target.path)
      )
        return allowed("policy");
      const prior = this.pending.get(name);
      if (!prior) break;
      await this.waitForApproval(call, (): Promise<void> => prior);
      if (await pathsChanged()) return blocked;
    }

    const pending = Promise.withResolvers<void>();
    this.pending.set(name, pending.promise);
    try {
      const policy = this.policy;
      const revision = this.policyRevision;
      let reason: string | undefined;
      if (policy.mode === "intelligent" && this.review) {
        const review = await this.review(
          { ...call, arguments: structuredClone(effectiveArguments()) },
          api,
          ctx,
          {
            ...displayArguments,
            ...access.pinned,
            ...(access.owned !== undefined && { externalContainer: !access.owned }),
          },
          args,
        );
        reason = review.kind === "ask" ? review.reason : "Review became stale";
        ctx.abortSignal?.throwIfAborted();
        if (await pathsChanged()) return blocked;
        ctx.abortSignal?.throwIfAborted();
        const decision = decide();
        if (decision === "deny") return blocked;
        if (decision === "allow")
          return allowed(
            this.grants.explicitlyAllows(name, target, instance) ? "session" : "policy",
          );
        // A verdict applies only to this call under the policy that requested it.
        if (
          review.kind === "allow" &&
          review.isCurrent() &&
          this.policy === policy &&
          this.policyRevision === revision
        )
          return {
            ...allowed("intelligent", policy, revision, review.isCurrent),
            ...(review.verify && { verify: review.verify }),
          };
      }
      const choice = await this.waitForApproval(
        call,
        async (): Promise<Approval | undefined> =>
          this.prompt?.(
            {
              ...call,
              arguments: promptedArguments(),
            },
            ctx.abortSignal,
            api.conversationId,
            target.kind === "local" && target.pathGrants ? this.base : undefined,
            scope,
            reason,
          ),
      );
      ctx.abortSignal?.throwIfAborted();
      if (!choice || (scope === "once" && choice !== "once")) return blocked;
      // A symlink or the session policy may have changed while awaiting approval.
      if (choice !== "deny" && choice !== "deny-session") {
        if (await pathsChanged()) return blocked;
        ctx.abortSignal?.throwIfAborted();
      }
      if (choice !== "deny-session" && policyRule(this.policy, name) === "deny") return blocked;
      if (choice === "session-tool" && scope) {
        const grants = this.grants;
        const containers = this.containers;
        if (instance) grants.grantInstance(name, instance);
        else if (scope === "image" && containers)
          trackLaunch = (): (() => void) =>
            containers.grantOnLaunch(api.taskId, (id: string): void =>
              grants.grantInstance(name, id),
            );
        else return blocked;
        return allowed("session", policy, revision);
      }
      const approved = this.grants.approve(name, target, choice);
      if (choice === "deny-session") this.changed?.();
      return approved ? allowed(choice === "once" ? "once" : "session", policy, revision) : blocked;
    } finally {
      this.pending.delete(name);
      pending.resolve();
    }
  }
}
