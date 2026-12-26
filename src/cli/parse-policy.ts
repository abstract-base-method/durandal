import { permissionModes, toolRules } from "@durandal/hooks";
import type { Policy, Rule } from "@durandal/hooks/policy";
import { toolNames } from "@durandal/tools";
import { compile, oneOf } from "@earendil-works/pi-schema";

export const permissionModeSchema = oneOf(permissionModes);
export const toolRuleSchema = oneOf(toolRules);
const modeValidator = compile(permissionModeSchema);
const ruleValidator = compile(toolRuleSchema);

export { toolNames };

export function parsePolicy(
  mode: string = "ask",
  entries: string[] = [],
  defaults: Record<string, Rule> = {},
): Policy {
  if (!modeValidator.check(mode))
    throw new Error(`Use --permissions with one of ${permissionModes.join(", ")}.`);
  if (mode !== "by-tool") {
    if (entries.length) throw new Error("--tool requires --permissions by-tool.");
    return { mode };
  }
  const rules = new Map<string, Rule>();
  for (const entry of entries) {
    const [name, rule, ...extra] = entry.split("=");
    if (!name || !toolNames.has(name) || extra.length || !ruleValidator.check(rule))
      throw new Error(`Invalid tool policy: ${entry}. Expected tool_name=${toolRules.join("|")}.`);
    if (rules.has(name)) throw new Error(`Duplicate tool policy for ${name}.`);
    rules.set(name, rule);
  }
  return { mode, rules: new Map([...Object.entries(defaults), ...rules]) };
}
