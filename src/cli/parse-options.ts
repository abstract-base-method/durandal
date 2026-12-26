import { parseArgs } from "node:util";
import type { Policy } from "@durandal/hooks/policy";
import type { Palette } from "../ui/theme/palette.ts";
import { loadConfig } from "./config.ts";
import { resolveTheme } from "./config-layer.ts";
import { parsePolicy } from "./parse-policy.ts";

export interface Options {
  help: boolean | undefined;
  list: boolean | undefined;
  session: string | undefined;
  model: string | undefined;
  defaultModel: string | undefined;
  permissions: Policy;
  theme: Palette | undefined;
  launchLogo: boolean;
  notifications: boolean;
  maxConcurrentCompletions: number;
}

export function parseOptions(
  args: string[] = process.argv.slice(2),
  env: NodeJS.ProcessEnv = process.env,
  cwd: string = process.cwd(),
): Options {
  const { values } = parseArgs({
    args,
    allowNegative: true,
    options: {
      theme: { type: "string" },
      "max-concurrent-completions": { type: "string" },
      "launch-logo": { type: "boolean" },
      notifications: { type: "boolean" },
      model: { type: "string", short: "m" },
      session: { type: "string", short: "s" },
      list: { type: "boolean" },
      permissions: { type: "string" },
      tool: { type: "string", multiple: true },
      help: { type: "boolean", short: "h" },
    },
  });
  const { DURANDAL_THEME } = env;
  const config = values.help ? {} : loadConfig(env, cwd);
  const theme = values.theme ?? DURANDAL_THEME ?? config.theme ?? "eldritch";
  const limit = Number(
    values["max-concurrent-completions"] ?? config.maxConcurrentCompletions ?? 10,
  );
  if (!Number.isSafeInteger(limit) || limit < 1)
    throw new Error("--max-concurrent-completions requires a positive integer.");
  return {
    maxConcurrentCompletions: limit,
    help: values.help,
    list: values.list,
    session: values.session ?? config.session,
    model: values.model,
    defaultModel: config.model,
    permissions: parsePolicy(values.permissions ?? config.permissions, values.tool, config.tools),
    theme: values.help ? undefined : resolveTheme(theme, config.themes),
    launchLogo: values["launch-logo"] ?? config.launchLogo ?? true,
    notifications: values.notifications ?? config.notifications ?? true,
  };
}
