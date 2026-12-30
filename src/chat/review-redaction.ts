import { runInNewContext } from "node:vm";
import type { JsonValue } from "@earendil-works/chord/json";
import type { JsonObject } from "@earendil-works/pi-durable";
import { mergeRules, type RedactionRule, type ReviewConfig } from "./review-config.ts";

export const redactionDefaults: Record<string, RedactionRule> = {
  "private-key": {
    regex: String.raw`-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)`,
    replacement: "[PRIVATE_KEY]",
  },
  tokens: {
    regex: String.raw`\b(?:(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-|AKIA)[\w-]{10,}|eyJ[\w-]+\.[\w-]+\.[\w-]+)`,
    replacement: "[TOKEN]",
  },
  credentials: {
    keys: [
      "password",
      "passwd",
      "secret",
      "token",
      "api_key",
      "apikey",
      "client_secret",
      "authorization",
      "cookie",
      "access_token",
      "refresh_token",
    ],
    replacement: "[CREDENTIAL]",
  },
  headers: {
    regex: String.raw`\b(?:authorization|cookie|set-cookie)\s*:\s*[^\r\n]+|\bbearer\s+\S+`,
    replacement: "[AUTH_HEADER]",
  },
  urls: { regex: String.raw`\b[a-z][\w+.-]*:\/\/[^/\s?#@]+@`, replacement: "[URL_CREDENTIALS]" },
};

export function redactor(config: ReviewConfig): (input: JsonValue) => JsonValue {
  const section = config.redaction;
  const rules = mergeRules(
    section?.builtinRules === false ? {} : redactionDefaults,
    section?.rules,
  );
  const patterns = new Map<string, string>();
  const keys = new Map<string, string>();
  for (const [name, rule] of Object.entries(rules)) {
    if (!rule.keys && !rule.regex) throw new Error("Missing redaction pattern: " + name);
    const replacement = rule.replacement ?? "[REDACTED]";
    if (rule.regex) {
      const regex = new RegExp(rule.regex, "gi");
      if (regex.test("")) throw new Error("Empty redaction pattern: " + name);
      if (rule.enabled !== false) patterns.set(rule.regex, replacement);
    }
    if (rule.enabled === false) continue;
    for (const key of rule.keys ?? []) {
      if (!/^[\w.-]+$/.test(key)) throw new Error("Invalid redaction key: " + key);
      keys.set(key.toLowerCase(), replacement);
    }
  }
  for (const replacement of new Set(keys.values())) {
    const alternatives: string[] = [];
    for (const [key, label] of keys)
      if (label === replacement) alternatives.push(key.replaceAll(".", "\\."));
    patterns.set(
      String.raw`\b(?:[\w.-]*[_-])?(?:${alternatives.join("|")})["']?\s*[:=]\s*(?:"(?:\\.|[^"\\])*"|'[^']*'|[^\s,;&}]+)`,
      replacement,
    );
  }
  return (input: JsonValue): JsonValue => {
    const strings = new Map<string, string>();
    function transform(value: JsonValue, collect: boolean): JsonValue {
      function clean(text: string): string {
        if (collect) strings.set(text, text);
        return strings.get(text) ?? text;
      }
      if (typeof value === "string") return clean(value);
      if (Array.isArray(value))
        return value.map((v: JsonValue): JsonValue => transform(v, collect));
      if (!value || typeof value !== "object") return value;
      const result: JsonObject = {};
      for (const [key, item] of Object.entries(value)) {
        const label =
          keys.get(key.toLowerCase()) ??
          [...keys].find(([name]: [string, string]): boolean =>
            key.toLowerCase().endsWith("_" + name),
          )?.[1];
        Object.defineProperty(result, clean(key), {
          enumerable: true,
          configurable: true,
          value: label ?? transform(item, collect),
        });
      }
      return result;
    }
    transform(input, true);
    // Only static code runs in this context. Patterns and text are data.
    if (patterns.size) {
      const values = [...strings.keys()];
      const output: unknown = runInNewContext(
        `
 const tests=patterns.map(([source,label])=>[new RegExp(source,"gi"),label]);
 values.map(value=>{
 for(const [pattern,label] of tests)value=value.replace(pattern,label);
 return value;
 })`,
        { values, patterns: [...patterns] },
        { timeout: 150 },
      );
      if (!Array.isArray(output)) throw new Error("Redaction failed");
      for (const [index, text] of values.entries()) {
        const clean: unknown = output[index];
        if (typeof clean !== "string") throw new Error("Redaction failed");
        strings.set(text, clean);
      }
    }
    return transform(input, false);
  };
}
