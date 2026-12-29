import { parseArgs } from "node:util";
import type { Policy } from "@durandal/hooks/policy";
import type { WebConfig } from "@durandal/tools";
import { eligibility } from "../chat/permission-eligibility.ts";
import type { ReviewConfig } from "../chat/review-config.ts";
import { redactor } from "../chat/review-redaction.ts";
import { SessionStore } from "../chat/session-store.ts";
import type { TurnBudgetLimits } from "../chat/turn-budget.ts";
import type { Palette } from "../ui/theme/palette.ts";
import { defaultTheme, type ThemeOptions } from "../ui/theme/themes.ts";
import { loadConfig } from "./config.ts";
import { resolveThemes } from "./config-layer.ts";
import { defaultMaxConcurrentCompletions, flags } from "./flags.ts";
import { parsePolicy } from "./parse-policy.ts";

export interface Options extends ThemeOptions {
  help: boolean | undefined;
  list: boolean | undefined;
  session: string | undefined;
  model: string | undefined;
  defaultModel: string | undefined;
  decisionModel: string | undefined;
  intelligent?: ReviewConfig;
  permissions: Policy;
  theme: Palette | undefined;
  launchLogo: boolean;
  notifications: boolean;
  maxConcurrentCompletions: number;
  turnBudget?: Partial<TurnBudgetLimits>;
  web?: WebConfig;
}

export function parseOptions(
  args: string[] = process.argv.slice(2),
  env: NodeJS.ProcessEnv = process.env,
  cwd: string = process.cwd(),
): Options {
  const { values } = parseArgs({ args, allowNegative: true, options: flags });
  const { DURANDAL_THEME } = env;
  const trustProject = values["trust-project"] ?? false;
  const config = values.help ? {} : loadConfig(env, cwd, trustProject);
  if (config.intelligent) {
    eligibility(config.intelligent, cwd);
    redactor(config.intelligent);
  }
  const themes = resolveThemes(config.themes);
  const explicit = values.theme ?? DURANDAL_THEME ?? config.theme;
  const saved =
    explicit === undefined && !values.help && !values.list
      ? SessionStore.themePreference(cwd)
      : undefined;
  const themeName = explicit ?? (saved && themes.has(saved) ? saved : defaultTheme);
  if (!values.help && !themes.has(themeName))
    throw new Error(`Unknown theme. Choose one of ${[...themes.keys()].join(", ")}.`);
  const limit = Number(
    values["max-concurrent-completions"] ??
      config.maxConcurrentCompletions ??
      defaultMaxConcurrentCompletions,
  );
  if (!Number.isSafeInteger(limit) || limit < 1)
    throw new Error("--max-concurrent-completions requires a positive integer.");
  const decisionModel = values["decision-model"] ?? config.decisionModel;
  if (decisionModel !== undefined && !/^\S+$/.test(decisionModel))
    throw new Error("Use --decision-model with a model ID or provider/id.");
  return {
    ...(config.intelligent && { intelligent: config.intelligent }),
    ...(config.web && { web: config.web }),
    ...(config.turnBudget && { turnBudget: config.turnBudget }),
    maxConcurrentCompletions: limit,
    help: values.help,
    list: values.list,
    session: values.session ?? config.session,
    model: values.model,
    defaultModel: config.model,
    decisionModel,
    permissions: parsePolicy(values.permissions ?? config.permissions, values.tool, config.tools),
    theme: values.help ? undefined : themes.get(themeName),
    themeName,
    configuredTheme: config.theme,
    themes,
    launchLogo: values["launch-logo"] ?? config.launchLogo ?? flags["launch-logo"].fallback,
    notifications: values.notifications ?? config.notifications ?? flags.notifications.fallback,
  };
}
