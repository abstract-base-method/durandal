import { realpathSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import type { Context } from "@earendil-works/chord/context";
import { copyJson } from "@earendil-works/chord/json";
import type { HookApi, JsonObject, ToolHookCall } from "@earendil-works/pi-durable";
import { type AccessChecks, pathRestriction, webScope } from "./access-checks.ts";
import type { Approvals, SessionScope } from "./approvals.ts";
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

export interface PermissionReviewer {
  review(
    call: ToolHookCall,
    api: HookApi,
    ctx: Context,
    details: JsonObject,
    supplied: JsonObject,
  ): Promise<ReviewDecision>;
  checked(call: ToolHookCall, decision: PermissionDecision): void;
}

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
  reviewer?: PermissionReviewer;
  changed?: () => void;
  private readonly checks: AccessChecks;

  constructor(
    checks: AccessChecks,
    policy: Policy = defaultPolicy(),
    base: string = process.cwd(),
  ) {
    this.base = realpathSync(base);
    this.initial = policy;
    this.policy = policy;
    this.checks = checks;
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
    this.policyRevision += 1;
    this.policy = this.initial;
    this.changed?.();
  }

  setMode(mode: string): void {
    const selected = this.modes.find((value: Policy["mode"]): boolean => value === mode);
    if (!selected) throw new Error("Choose a mode from /permissions.");
    if (selected === "ask" && this.policy.mode !== "ask") this.grants.clearApprovals();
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

  async confirm(call: ToolHookCall, api: HookApi, ctx: Context, reason: string): Promise<void> {
    const choice = await this.waitForApproval(
      call,
      async (): Promise<Approval | undefined> =>
        this.prompt?.(
          structuredClone(call),
          ctx.abortSignal,
          api.conversationId,
          undefined,
          "once",
          reason,
        ),
    );
    ctx.abortSignal?.throwIfAborted();
    if (choice !== "once") throw new Error(`Permission denied for ${call.name}.`);
  }

  inspectWeb(args: JsonObject): JsonObject | undefined {
    return this.checks.inspectWeb("web_get", args).preview;
  }

  async check(
    call: ToolHookCall,
    api: HookApi,
    ctx: Context,
    displayArguments?: JsonObject,
  ): Promise<PermissionDecision> {
    const { name } = call;
    const session = this.grants;
    const blocked: PermissionDecision = { kind: "deny", block: `Permission denied for ${name}.` };
    if (!this.enabled(name)) return blocked;
    const args = copyJson(call.arguments);
    if (!args || typeof args !== "object" || Array.isArray(args)) return blocked;
    const { path } = args;
    const transfer = name === "copy_to_container" || name === "extract_container_files";
    const target = await this.target(path, !transfer);
    const requested = typeof path === "string" ? resolve(this.base, path) : undefined;
    if (transfer && (target.kind === "none" || requested !== target.path)) return blocked;
    const effective = target.kind === "none" ? args : { ...args, path: target.path };
    const pathReason = await pathRestriction(this.checks, name, target, requested, ctx.abortSignal);
    const access = await containerAccess(this.containers, name, effective, ctx.abortSignal);
    const web = !this.checks.custom && (name === "web_get" || name === "web_search");
    const inspection = web ? this.checks.inspectWeb(name, effective) : undefined;
    const origin = web && name === "web_get" ? webScope(effective) : undefined;
    const mandatory = inspection?.preview
      ? "sensitive-outbound"
      : access.owned === false
        ? "external-containers"
        : pathReason;
    const scope: SessionScope | undefined = inspection?.preview
      ? "once"
      : (origin?.scope ?? access.scope ?? (pathReason ? "path" : undefined));
    const instance = access.scope ? access.id : origin?.id;
    const details = access.pinned ?? inspection?.details ?? displayArguments;
    if (details && Object.hasOwn(args, "authorizationDetails")) return blocked;
    const decide = (): ReturnType<SessionGrants["decide"]> => {
      const rule = policyRule(this.policy, name, access.automatic, this.checks.custom);
      const restriction =
        this.mode === "allow-all" || !mandatory ? undefined : scope === "once" ? "once" : "exact";
      return this.grants.decide(name, target, rule, instance, restriction);
    };
    const promptedArguments = (): JsonObject => {
      const result = structuredClone(inspection?.preview ?? effective);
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
      arguments: { ...effective, ...access.pinned },
      isCurrent: (): boolean =>
        this.policy === policySnapshot && this.policyRevision === revision && reviewIsCurrent(),
      basis,
    });
    async function pathsChanged(): Promise<boolean> {
      return target.kind !== "none" && (await canonicalPath(target.path)) !== target.path;
    }

    // Overlapping agents share grants. Re-evaluate the policy after every prompt.
    for (;;) {
      ctx.abortSignal?.throwIfAborted();
      const decision = decide();
      if (session !== this.grants || decision === "deny") return blocked;
      if (decision !== "ask") return allowed(decision);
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
      let reason = mandatory ? "Manual approval: " + mandatory : undefined;
      if (!mandatory && policy.mode === "intelligent" && this.reviewer) {
        const review = await this.reviewer.review(
          { ...call, arguments: structuredClone(effective) },
          api,
          ctx,
          {
            ...displayArguments,
            ...inspection?.details,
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
        if (session !== this.grants || decision === "deny") return blocked;
        if (decision !== "ask") return allowed(decision);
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
            target.kind === "local" && target.pathGrants && !scope ? this.base : undefined,
            scope,
            reason,
          ),
      );
      ctx.abortSignal?.throwIfAborted();
      if (!choice || (scope === "once" && choice !== "once")) return blocked;
      if (scope === "path" && (choice === "session-tool" || choice === "allow-from-base"))
        return blocked;
      if (scope && scope !== "path" && (choice === "session-path" || choice === "allow-from-base"))
        return blocked;
      // A symlink or the session policy may have changed while awaiting approval.
      if (choice !== "deny" && choice !== "deny-session") {
        if (await pathsChanged()) return blocked;
        ctx.abortSignal?.throwIfAborted();
      }
      if (session !== this.grants) return blocked;
      if (choice === "once" && this.enabled(name)) return allowed("once");
      if (choice !== "deny-session" && (!this.enabled(name) || this.policyRevision !== revision))
        return blocked;
      if (choice === "session-tool" && scope) {
        const grants = this.grants;
        const containers = this.containers;
        if (instance) grants.grantInstance(name, instance);
        else if (scope === "image" && containers)
          trackLaunch = (): (() => void) =>
            containers.grantOnLaunch(api.taskId, (id: string): void => {
              if (this.policyRevision === revision) grants.grantInstance(name, id);
            });
        else return blocked;
        return allowed("session", policy, revision);
      }
      const approved = this.grants.approve(name, target, choice);
      if (choice === "deny-session") this.changed?.();
      return approved ? allowed("session", policy, revision) : blocked;
    } finally {
      this.pending.delete(name);
      pending.resolve();
    }
  }
}
