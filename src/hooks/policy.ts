export const blanketModes = [
  "ask",
  "intelligent",
  "allow-from-base",
  "deny-all",
  "allow-all",
] as const;
export const permissionModes = [...blanketModes, "by-tool"] as const;
export const toolRules = ["allow", "allow-all", "allow-from-base", "deny", "ask"] as const;

export type Rule = (typeof toolRules)[number];
type ToolPolicy = {
  overrides?: ReadonlyMap<string, Rule>;
  mode: "by-tool";
  rules: ReadonlyMap<string, Rule>;
  containerDefaults?: ReadonlySet<string>;
};
export type Policy =
  { mode: (typeof blanketModes)[number]; overrides?: ReadonlyMap<string, Rule> } | ToolPolicy;

export function defaultPolicy(overrides: ReadonlyMap<string, Rule> = new Map()): ToolPolicy {
  return {
    mode: "by-tool",
    overrides,
    containerDefaults: new Set(
      ["list_containers", "stop_container"].filter((name: string): boolean => !overrides.has(name)),
    ),
    rules: new Map<string, Rule>([
      ["read_file", "allow-from-base"],
      ["write_file", "allow-from-base"],
      ["read_content", "allow-from-base"],
      ["write_content", "allow-from-base"],
      ["list_directory", "allow-from-base"],
      ["search_directory", "allow-from-base"],
      ["create_directory", "allow-from-base"],
      ["get_time", "allow"],
      ["start_timer", "allow"],
      ["list_timers", "allow"],
      ["stop_timer", "allow"],
      ["question", "allow"],
      ["subagent", "allow"],
      ["web_search", "ask"],
      ["web_get", "ask"],
      ["list_containers", "ask"],
      ["launch_container", "ask"],
      ["exec_container", "ask"],
      ["copy_to_container", "ask"],
      ["extract_container_files", "ask"],
      ["stop_container", "ask"],
      ...overrides,
    ]),
  };
}

export function policyRule(policy: Policy, name: string, automatic: boolean = false): Rule {
  // Reserved planner; delegated work is checked separately as subagent.
  if (name === "todo") return "allow";
  const override = policy.overrides?.get(name);
  if (override === "deny") return "deny";
  switch (policy.mode) {
    case "intelligent":
      return override ?? "ask";
    case "allow-all":
    case "allow-from-base":
    case "ask":
      return policy.mode;
    case "deny-all":
      return "deny";
    case "by-tool":
      if (automatic && policy.containerDefaults?.has(name)) return "allow";
      return policy.rules.get(name) ?? "ask";
  }
}
