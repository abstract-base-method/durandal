import { defaultPolicy, permissionModes, toolRules } from "@durandal/hooks";
import type { Policy, Rule } from "@durandal/hooks/policy";
import { toolNames } from "@durandal/tools";
import { compile, oneOf } from "@earendil-works/pi-schema";

export const permissionModeSchema = oneOf(permissionModes);
export const toolRuleSchema = oneOf(toolRules);
const modeValidator = compile(permissionModeSchema);
const ruleValidator = compile(toolRuleSchema);

export { toolNames };

export function parsePolicy(
  mode?: string,
  entries: string[] = [],
  defaults: Record<string, Rule> = {},
): Policy {
  if (mode !== undefined && !modeValidator.check(mode))
    throw new Error(`Use --permissions with one of ${permissionModes.join(", ")}.`);
  if (mode !== undefined && mode !== "by-tool" && mode !== "intelligent") {
    if (entries.length) throw new Error("--tool requires --permissions by-tool or intelligent.");
    return Object.keys(defaults).length
      ? { mode, overrides: new Map(Object.entries(defaults)) }
      : { mode };
  }
  const rules = new Map<string, Rule>();
  for (const entry of entries) {
    const [name, rule, ...extra] = entry.split("=");
    if (!name || !toolNames.has(name) || extra.length || !ruleValidator.check(rule))
      throw new Error(`Invalid tool policy: ${entry}. Expected tool_name=${toolRules.join("|")}.`);
    if (rules.has(name)) throw new Error(`Duplicate tool policy for ${name}.`);
    rules.set(name, rule);
  }
  // Explicit by-tool policies keep asking for every unlisted tool.
  const overrides = new Map([...Object.entries(defaults), ...rules]);
  if (mode === "intelligent") return overrides.size ? { mode, overrides } : { mode };
  return mode === undefined ? defaultPolicy(overrides) : { mode: "by-tool", rules: overrides };
}
