import {
  arr,
  bool,
  int,
  map,
  num,
  obj,
  oneOf,
  opt,
  type Static,
  str,
} from "@earendil-works/pi-schema";

const names = arr(str({ minLength: 1 }), { minItems: 1 });
const action = oneOf(["ask", "review"]);
const conditions = obj({}, { open: true });
const rule = obj({
  enabled: opt(bool()),
  priority: opt(int()),
  action: opt(action),
  caseSensitive: opt(bool()),
  tools: opt(names),
  paths: opt(names),
  arguments: opt(conditions),
  facts: opt(conditions),
});
const redactionRule = obj({
  enabled: opt(bool()),
  keys: opt(names),
  regex: opt(str({ minLength: 1 })),
  replacement: opt(str({ pattern: "^\\[[A-Z_0-9]+\\]$" })),
});
const visibility = opt(oneOf(["none", "metadata", "model-visible", "full"]));
const disclosure = obj({
  userMessages: visibility,
  assistantMessages: visibility,
  projectInstructions: visibility,
  skillInstructions: visibility,
  subagentMessages: visibility,
  toolResults: visibility,
  localResults: visibility,
  unknownArguments: visibility,
  scriptSource: visibility,
});
const positive = int({ minimum: 1, maximum: 2147483647 });
export const intelligentSchema = obj({
  builtinRules: opt(bool()),
  default: opt(action),
  rules: opt(map(rule)),
  threshold: opt(num({ minimum: 0.01, maximum: 1 })),
  timeoutMs: opt(positive),
  contextBytes: opt(positive),
  disclosure: opt(disclosure),
  redaction: opt(obj({ builtinRules: opt(bool()), rules: opt(map(redactionRule)) })),
});
export type ReviewConfig = Static<typeof intelligentSchema>;
export type EligibilityRule = Static<typeof rule>;
export type RedactionRule = Static<typeof redactionRule>;
export const visibilityDefaults = {
  userMessages: "full",
  assistantMessages: "full",
  projectInstructions: "full",
  skillInstructions: "model-visible",
  subagentMessages: "full",
  toolResults: "model-visible",
  localResults: "metadata",
  unknownArguments: "metadata",
  scriptSource: "full",
} satisfies Required<Static<typeof disclosure>>;

export function mergeRules<T extends object>(
  base: Record<string, T> = {},
  layer: Record<string, T> = {},
): Record<string, T> {
  const merged = { ...base };
  for (const [name, fields] of Object.entries(layer)) {
    if (!/^[a-zA-Z0-9_-]+$/.test(name) || Object.hasOwn(Object.prototype, name))
      throw new Error(`Invalid rule name: ${name}`);
    merged[name] = { ...base[name], ...fields };
  }
  return merged;
}
export function mergeReview(base: ReviewConfig = {}, layer: ReviewConfig = {}): ReviewConfig {
  return {
    ...base,
    ...layer,
    rules: mergeRules(base.rules, layer.rules),
    disclosure: { ...base.disclosure, ...layer.disclosure },
    redaction: {
      ...base.redaction,
      ...layer.redaction,
      rules: mergeRules(base.redaction?.rules, layer.redaction?.rules),
    },
  };
}
