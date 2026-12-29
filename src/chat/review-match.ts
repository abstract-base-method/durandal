import { homedir } from "node:os";
import { isAbsolute, relative, sep } from "node:path";
import { runInNewContext } from "node:vm";
export type Match = boolean | "unknown";
type Test = (value: unknown) => Match;
export function all(results: Match[]): Match {
  return results.includes(false) ? false : results.includes("unknown") ? "unknown" : true;
}
export function anyMatch(results: Match[]): Match {
  return results.includes(true) ? true : results.includes("unknown") ? "unknown" : false;
}
function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function scalar(value: unknown): value is string | boolean | number {
  return typeof value === "string" || typeof value === "boolean" || typeof value === "number";
}
export function glob(pattern: string, sensitive: boolean, base?: string): Test {
  const home = base !== undefined && pattern.startsWith("~/");
  const root = home ? homedir() : base !== undefined && !isAbsolute(pattern) ? base : undefined;
  if (base !== undefined && pattern.split("/").includes(".."))
    throw new Error("Parent traversal in rule pattern");
  const parts = (home ? pattern.slice(2) : pattern.replace(/^\.\//, "")).split("/");
  // Match components with a bounded frontier. A sequence of globstars cannot
  // create exponentially many backtracking paths.
  return (value: unknown): Match => {
    if (typeof value !== "string") return false;
    const path = root === undefined ? value : relative(root, value);
    if (root !== undefined && (path === ".." || path.startsWith(".." + sep) || isAbsolute(path)))
      return false;
    const segments = path.split("/");
    let frontier = new Set([0]);
    let budget = 1_000_000;
    for (const part of parts) {
      const next = new Set<number>();
      for (const index of frontier) {
        if (part === "**") {
          for (let p = index; p <= segments.length; p++) {
            if (--budget < 0) return "unknown";
            next.add(p);
          }
          break;
        }
        const segment = segments[index];
        if (segment === undefined) continue;
        const mask = sensitive ? part : part.toLowerCase();
        const text = sensitive ? segment : segment.toLowerCase();
        let i = 0,
          j = 0,
          star = -1,
          retry = 0;
        while (i < text.length) {
          if (--budget < 0) return "unknown";
          if (mask[j] === "*") {
            star = j++;
            retry = i;
          } else if (mask[j] === "?" || mask[j] === text[i]) {
            i++;
            j++;
          } else if (star !== -1) {
            j = star + 1;
            i = ++retry;
          } else break;
        }
        while (mask[j] === "*") j++;
        if (i === text.length && j === mask.length) next.add(index + 1);
      }
      if (!next.size) return false;
      frontier = next;
    }
    return frontier.has(segments.length);
  };
}
const operators = new Set([
  "eq",
  "ne",
  "in",
  "notIn",
  "exists",
  "gt",
  "lt",
  "gte",
  "lte",
  "regex",
  "glob",
  "any",
  "all",
  "none",
  "count",
]);
function invalid(key: string): never {
  throw new Error("Invalid intelligent predicate: " + key);
}
function operation(key: string, operand: unknown, sensitive: boolean): Test {
  switch (key) {
    case "exists":
      if (typeof operand !== "boolean") return invalid(key);
      return (v: unknown): boolean => (v !== undefined) === operand;
    case "eq":
    case "ne":
      if (!scalar(operand)) return invalid(key);
      return (v: unknown): boolean =>
        typeof v === typeof operand && (key === "eq" ? v === operand : v !== operand);
    case "in":
    case "notIn":
      if (!Array.isArray(operand) || !operand.length || !operand.every(scalar)) return invalid(key);
      return (v: unknown): boolean => scalar(v) && operand.includes(v) === (key === "in");
    case "gt":
    case "gte":
    case "lt":
    case "lte":
      if (typeof operand !== "number") return invalid(key);
      return (v: unknown): boolean =>
        typeof v === "number" &&
        (key === "gt"
          ? v > operand
          : key === "gte"
            ? v >= operand
            : key === "lt"
              ? v < operand
              : v <= operand);
    case "glob":
      return typeof operand === "string" ? glob(operand, sensitive) : invalid(key);
    case "regex": {
      if (typeof operand !== "string") return invalid(key);
      const source = new RegExp(operand).source;
      return (v: unknown): Match => {
        if (typeof v !== "string") return false;
        try {
          return (
            runInNewContext("new RegExp(source).test(v)", { source, v }, { timeout: 100 }) === true
          );
        } catch {
          return "unknown";
        }
      };
    }
    case "count":
    case "any":
    case "all":
    case "none": {
      const test = predicate(operand, sensitive);
      return (v: unknown): Match => {
        if (!Array.isArray(v)) return false;
        if (key === "count") return test(v.length);
        const values = v.map(test);
        if (key === "all") return values.length > 0 && all(values);
        const some = anyMatch(values);
        return key === "any" || some === "unknown" ? some : !some;
      };
    }
    default:
      return invalid(key);
  }
}
export function predicate(condition: unknown, sensitive: boolean = true): Test {
  if (scalar(condition)) return operation("eq", condition, sensitive);
  if (Array.isArray(condition)) return operation("in", condition, sensitive);
  if (!record(condition) || !Object.keys(condition).length) return invalid("empty");
  const ops = Object.keys(condition).some((k: string): boolean => operators.has(k));
  const tests: Test[] = [];
  for (const [key, operand] of Object.entries(condition)) {
    if (ops) tests.push(operation(key, operand, sensitive));
    else {
      const child = predicate(operand, sensitive);
      tests.push(
        (v: unknown): Match => record(v) && child(Object.hasOwn(v, key) ? v[key] : undefined),
      );
    }
  }
  return (value: unknown): Match => all(tests.map((test: Test): Match => test(value)));
}

// Field names such as list_containers.all are not predicate operators.
export function compatibleField(schema: unknown, key: string, condition: unknown): boolean {
  if (!record(schema)) return false;
  const { properties } = schema;
  return (
    record(properties) && Object.hasOwn(properties, key) && compatible(properties[key], condition)
  );
}

// Check operators against Pi parameter schemas before accepting a rule. A
// union can support different conditions for shell text and literal argv.
function compatible(schema: unknown, condition: unknown): boolean {
  if (!record(schema)) return false;
  const { type, anyOf, items } = schema;
  if (Array.isArray(anyOf))
    return anyOf.some((branch: unknown): boolean => compatible(branch, condition));
  if (Array.isArray(condition))
    return condition.every((item: unknown): boolean => compatible(schema, item));
  if (scalar(condition)) {
    if (Array.isArray(schema["enum"])) return schema["enum"].includes(condition);
    return type === typeof condition || (type === "integer" && typeof condition === "number");
  }
  if (!record(condition)) return false;
  for (const [key, value] of Object.entries(condition)) {
    switch (key) {
      case "exists":
        break;
      case "eq":
      case "ne":
      case "in":
      case "notIn":
        if (!compatible(schema, value)) return false;
        break;
      case "glob":
      case "regex":
        if (type !== "string" && !Array.isArray(schema["enum"])) return false;
        break;
      case "gt":
      case "lt":
      case "gte":
      case "lte":
        if (type !== "integer" && type !== "number") return false;
        break;
      case "count":
        if (type !== "array" || !compatible({ type: "integer" }, value)) return false;
        break;
      case "any":
      case "all":
      case "none":
        if (type !== "array" || !compatible(items, value)) return false;
        break;
      default:
        if (!compatibleField(schema, key, value)) return false;
    }
  }
  return true;
}
