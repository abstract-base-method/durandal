export const blanketModes = ["ask", "allow-from-base", "deny-all", "allow-all"] as const;
export const permissionModes = [...blanketModes, "by-tool"] as const;
export const toolRules = ["allow", "allow-from-base", "deny", "ask"] as const;

export type Rule = (typeof toolRules)[number];
export type Policy =
  { mode: (typeof blanketModes)[number] } | { mode: "by-tool"; rules: ReadonlyMap<string, Rule> };

export function policyRule(policy: Policy, name: string): Rule {
  switch (policy.mode) {
    case "allow-from-base":
    case "ask":
      return policy.mode;
    case "allow-all":
      return "allow";
    case "deny-all":
      return "deny";
    case "by-tool":
      return policy.rules.get(name) ?? "ask";
  }
}
