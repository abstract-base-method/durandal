export const blanketModes = [
  "ask",
  "intelligent",
  "allow-from-base",
  "deny-all",
  "allow-all",
] as const;
export const permissionModes = [...blanketModes, "by-tool"] as const;
export const toolRules = [
  "allow",
  "allow-all",
  "allow-from-base",
  "deny",
  "ask",
  "intelligent",
] as const;

export type Rule = (typeof toolRules)[number];
type ToolPolicy = { mode: "by-tool"; rules: ReadonlyMap<string, Rule> };
export type Policy = { mode: (typeof blanketModes)[number] } | ToolPolicy;

export function defaultPolicy(): ToolPolicy {
  return {
    mode: "by-tool",
    rules: new Map<string, Rule>([
      ["read_file", "allow-from-base"],
      ["read_content", "allow-from-base"],
      ["list_directory", "allow-from-base"],
      ["search_directory", "allow-from-base"],
      ["question", "allow"],
    ]),
  };
}

export function policyRule(policy: Policy, name: string): Rule {
  switch (policy.mode) {
    case "intelligent":
    case "allow-all":
    case "allow-from-base":
    case "ask":
      return policy.mode;
    case "deny-all":
      return "deny";
    case "by-tool":
      return policy.rules.get(name) ?? "ask";
  }
}
