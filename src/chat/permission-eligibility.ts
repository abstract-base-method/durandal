import { toolSchemas } from "@durandal/tools";
import type { JsonObject } from "@earendil-works/pi-durable";
import { bool, int, obj, str } from "@earendil-works/pi-schema";
import { type EligibilityRule, mergeRules, type ReviewConfig } from "./review-config.ts";
import { all, anyMatch, compatible, glob, type Match, predicate } from "./review-match.ts";

export const builtinRules: Record<string, EligibilityRule> = {
  "custom-tools": { facts: { customTool: true }, action: "ask" },
  "external-paths": { facts: { externalPath: true }, action: "ask" },
  "sensitive-files": {
    paths: [
      "/**/.env",
      "/**/.env.*",
      "/**/.ssh",
      "/**/.aws",
      "/**/.ssh/**",
      "/**/.aws/**",
      "/**/credentials",
      "/**/credentials/**",
      "/**/secrets",
      "/**/secrets/**",
      "/**/secret",
      "/**/id_rsa",
      "/**/id_ed25519",
      "/**/*.pem",
      "/**/*.key",
      "/**/*.p12",
      "/**/*.pfx",
    ],
    action: "ask",
  },
  "protected-writes": {
    tools: ["write_file", "write_content", "extract_container_files"],
    paths: ["/**/AGENTS.md", "/**/SKILL.md", "/**/durandal.toml", "/**/.git/**"],
    action: "ask",
  },
  "external-containers": { facts: { externalContainer: true }, action: "ask" },
  "sensitive-outbound": {
    tools: ["web_get", "web_search"],
    facts: { sensitiveContentDetected: true },
    action: "ask",
  },
};
const factSchemas = new Map<string, object>();
for (const name of [
  "externalPath",
  "hiddenPath",
  "directory",
  "overwrite",
  "recursive",
  "customTool",
  "fileExists",
  "externalContainer",
  "sensitiveContentDetected",
  "shell",
  "removeOnExit",
  "localExecution",
  "argumentsModified",
  "sessionOnly",
])
  factSchemas.set(name, bool());
for (const name of [
  "fileSize",
  "depth",
  "contentBytes",
  "portsPublished",
  "effectiveLimit",
  "questionCount",
])
  factSchemas.set(name, int());
for (const name of [
  "canonicalPath",
  "relativePath",
  "container",
  "image",
  "host",
  "protocol",
  "endpoint",
  "disclosure",
  "action",
  "transferDirection",
  "agent",
])
  factSchemas.set(name, str());
factSchemas.set(
  "service",
  obj({
    runtime: str(),
    image: str(),
    name: str(),
    publish: str(),
    tmpfs: str(),
    entrypoint: str(),
    command: str(),
  }),
);
type Input = { name: string; args: JsonObject; facts: JsonObject; unknown: Set<string> };
type Decision = { action: "ask" | "review"; rule?: string; uncertain?: boolean };
type Check = (input: Input) => Match;
function compile(
  rule: EligibilityRule,
  base: string,
  schemas: ReadonlyMap<string, unknown>,
): Check {
  const checks: Check[] = [];
  const sensitive = rule.caseSensitive ?? rule.action === "review";
  if (rule.tools) {
    const tools = new Set(rule.tools);
    for (const tool of tools)
      if (!schemas.has(tool)) throw new Error(`Unknown tool in intelligent rule: ${tool}`);
    checks.push(({ name }: Input): boolean => tools.has(name));
  }
  if (rule.paths) {
    const paths = rule.paths.map((p: string): ReturnType<typeof glob> => glob(p, sensitive, base));
    checks.push(
      ({ facts }: Input): Match =>
        anyMatch(paths.map((test: ReturnType<typeof glob>): Match => test(facts["canonicalPath"]))),
    );
  }
  for (const [key, condition] of Object.entries(rule.arguments ?? {})) {
    const applicable = new Set<string>();
    for (const name of rule.tools ?? schemas.keys()) {
      const schema = schemas.get(name);
      if (
        schema &&
        typeof schema === "object" &&
        "properties" in schema &&
        schema.properties &&
        typeof schema.properties === "object" &&
        Object.hasOwn(schema.properties, key) &&
        compatible(schema, { [key]: condition })
      )
        applicable.add(name);
    }
    if (!applicable.size) throw new Error(`Unknown argument in intelligent rule: ${key}`);
    checks.push(({ name }: Input): boolean => applicable.has(name));
    const test = predicate(condition, key === "path" ? sensitive : true);
    checks.push(({ args }: Input): Match => test(Object.hasOwn(args, key) ? args[key] : undefined));
  }
  for (const [key, condition] of Object.entries(rule.facts ?? {})) {
    if (!compatible(factSchemas.get(key), condition))
      throw new Error(`Invalid review fact or predicate: ${key}`);
    const test = predicate(condition, key.endsWith("Path") ? sensitive : true);
    checks.push(
      ({ facts, unknown }: Input): Match =>
        unknown.has(key) ? "unknown" : Object.hasOwn(facts, key) && test(facts[key]),
    );
  }
  return (input: Input): Match => all(checks.map((test: Check): Match => test(input)));
}
export function eligibility(
  config: ReviewConfig,
  base: string,
  schemas: ReadonlyMap<string, unknown> = toolSchemas,
): (input: Input) => Decision {
  const rules = mergeRules(config.builtinRules === false ? {} : builtinRules, config.rules);
  const compiled: { name: string; priority: number; action: "ask" | "review"; check: Check }[] = [];
  for (const [name, rule] of Object.entries(rules)) {
    if (!rule.action) throw new Error("Missing action for rule " + name);
    const check = compile(rule, base, schemas);
    if (rule.enabled !== false)
      compiled.push({ name, priority: rule.priority ?? 0, action: rule.action, check });
  }
  return (input: Input): Decision => {
    let winner = -Infinity;
    let possible = -Infinity;
    let uncertain: string | undefined;
    let decision: Decision = { action: config.default ?? "review" };
    for (const { name, priority, action, check } of compiled) {
      const match = check(input);
      if (match === "unknown" && action === "ask" && priority > possible) {
        possible = priority;
        uncertain = name;
      }
      if (match === true && (priority > winner || (priority === winner && action === "ask"))) {
        winner = priority;
        decision = { action, rule: name };
      }
    }
    if (decision.action === "review" && uncertain && possible >= winner)
      return { action: "ask", rule: uncertain, uncertain: true };
    return decision;
  };
}
