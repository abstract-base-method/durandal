import {
  arr,
  bool,
  compile,
  num,
  obj,
  opt,
  type Static,
  str,
  union,
} from "@earendil-works/pi-schema";
import type { Question } from "./question.ts";

const text = str({ pattern: "\\S" });
const choices = arr(text);
const standard = obj({ answer: union([text, num(), bool(), choices]) });
const custom = obj({ other: text, answer: opt(choices) });
const validator = compile(union([standard, custom]));

export type Answer = (Static<typeof standard> & { other?: never }) | Static<typeof custom>;

export function matchesQuestion(question: Question, value: unknown): value is Answer {
  if (!validator.check(value)) return false;
  const { answer } = value;
  if ("other" in value && answer === undefined) return true;
  switch (question.type) {
    case "boolean":
      return typeof answer === "boolean";
    case "number":
      return typeof answer === "number" && Number.isFinite(answer);
    case "text":
      return typeof answer === "string";
    case "multi-choice":
      return typeof answer === "string" && question.options.includes(answer);
    case "multi-select":
      return (
        Array.isArray(answer) &&
        (answer.length > 0 || "other" in value) &&
        new Set(answer).size === answer.length &&
        answer.every((label: string): boolean => question.options.includes(label))
      );
  }
}
