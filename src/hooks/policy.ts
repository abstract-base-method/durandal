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
};
export type Policy =
  { mode: (typeof blanketModes)[number]; overrides?: ReadonlyMap<string, Rule> } | ToolPolicy;

const utilities = new Set([
  "get_time",
  "start_timer",
  "list_timers",
  "stop_timer",
  "question",
  "subagent",
]);

export function defaultPolicy(overrides: ReadonlyMap<string, Rule> = new Map()): ToolPolicy {
  return {
    mode: "by-tool",
    overrides,
    rules: new Map<string, Rule>([
      ["read_file", "allow-from-base"],
      ["write_file", "allow-from-base"],
      ["read_content", "allow-from-base"],
      ["write_content", "allow-from-base"],
      ["list_directory", "allow-from-base"],
      ["search_directory", "allow-from-base"],
      ["create_directory", "allow-from-base"],
      ...Array.from(utilities, (tool: string): [string, Rule] => [tool, "allow"]),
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

export function policyRule(
  policy: Policy,
  name: string,
  automatic: boolean = false,
  custom: boolean = false,
): Rule {
  // Reserved planner; delegated work is checked separately as subagent.
  if (name === "todo") return "allow";
  const override = policy.overrides?.get(name);
  if (override === "deny") return "deny";
  switch (policy.mode) {
    case "intelligent":
      return override ?? (!custom && (utilities.has(name) || automatic) ? "allow" : "ask");
    case "allow-all":
    case "allow-from-base":
    case "ask":
      return policy.mode;
    case "deny-all":
      return "deny";
    case "by-tool":
      // An embedded catalog must opt into allowances, even for familiar names.
      if (custom) return (policy.overrides ?? policy.rules).get(name) ?? "ask";
      if (automatic && policy.overrides && !override) return "allow";
      return policy.rules.get(name) ?? "ask";
  }
}
