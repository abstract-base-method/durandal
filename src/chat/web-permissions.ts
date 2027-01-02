import type { JsonObject } from "@earendil-works/pi-durable";
import type { ReviewConfig } from "./review-config.ts";
import { redactor } from "./review-redaction.ts";

function decoded(value: string): string {
  return value
    .replaceAll("+", " ")
    .replace(/(?:%[\da-f]{2})+/gi, (encoded: string): string =>
      Buffer.from(encoded.replaceAll("%", ""), "hex").toString("utf8"),
    );
}

export function inspectWeb(
  name: string,
  args: JsonObject,
  config: ReviewConfig,
): { preview?: JsonObject; details?: JsonObject } {
  if (name !== "web_get" && name !== "web_search") return {};
  const details =
    name === "web_get" && typeof args["query"] === "string"
      ? {
          disclosure:
            "A separate tool-free request sends the question, final URL and page excerpt to the calling agent's current model and may incur provider charges.",
        }
      : undefined;
  const fields = name === "web_get" ? ["url", "query", "page"] : ["query"];
  const original: string[] = [];
  const keys: string[] = [];
  for (const field of fields) {
    const value = args[field];
    if (typeof value !== "string") continue;
    keys.push(field);
    original.push(value);
  }
  // Recognize encoded credentials as well as the literal values. A match in a
  // decoded representation may not have a safe one-to-one replacement in the raw input.
  const expanded = original.map(decoded);
  const builtin = redactor({});
  const clean = redactor(config);
  const values = [...original, ...expanded];
  const mandatory = builtin(values);
  const sanitized = clean(values);
  if (!Array.isArray(mandatory) || !Array.isArray(sanitized))
    throw new Error("Web credential inspection failed.");
  let preview: JsonObject | undefined;
  for (const [index, field] of keys.entries()) {
    const value = original[index];
    const decodedValue = expanded[index];
    const builtinMasked = mandatory[index];
    const builtinExpanded = mandatory[index + original.length];
    const masked = sanitized[index];
    const maskedExpanded = sanitized[index + original.length];
    if (
      typeof value !== "string" ||
      typeof decodedValue !== "string" ||
      typeof builtinMasked !== "string" ||
      typeof builtinExpanded !== "string" ||
      typeof masked !== "string" ||
      typeof maskedExpanded !== "string"
    )
      throw new Error("Web credential inspection failed.");
    const rawMatches = builtinMasked !== value || masked !== value;
    const decodedMatches = builtinExpanded !== decodedValue || maskedExpanded !== decodedValue;
    if (!rawMatches && !decodedMatches) continue;
    preview ??= structuredClone(args);
    if (
      (decodedValue !== value && decodedMatches) ||
      (builtinMasked !== value && masked !== value && builtinMasked !== masked)
    ) {
      const url = field === "url" ? URL.parse(value) : undefined;
      const origin = url?.origin;
      preview[field] =
        origin && builtin(origin) === origin && clean(origin) === origin
          ? `${origin}/[REDACTED]`
          : "[REDACTED]";
    } else {
      preview[field] = builtinMasked !== value ? builtinMasked : masked;
    }
  }
  return { ...(details && { details }), ...(preview && { preview }) };
}
