import { validateWebConfig, webSchema } from "@durandal/tools";
import {
  bool,
  compile,
  int,
  map,
  obj,
  oneOf,
  opt,
  type Static,
  str,
  type ValidationError,
} from "@earendil-works/pi-schema";
import { intelligentSchema, mergeReview } from "../chat/review-config.ts";
import { sessionNamePattern } from "../chat/session-store.ts";
import type { TurnBudgetLimits } from "../chat/turn-budget.ts";
import type { Palette } from "../ui/theme/palette.ts";
import { themes } from "../ui/theme/themes.ts";
import { permissionModeSchema, toolNames, toolRuleSchema } from "./parse-policy.ts";

const color = opt(str({ pattern: "^#[0-9a-fA-F]{6}$" }));
const colors = {
  background: color,
  panel: color,
  foreground: color,
  muted: color,
  line: color,
  red: color,
  green: color,
  yellow: color,
  blue: color,
  magenta: color,
  cyan: color,
} satisfies Record<keyof Palette, typeof color>;
const customTheme = obj({
  base: opt(oneOf([...themes.keys()].filter((name: string): boolean => name !== "system"))),
  ...colors,
});
const budgetLimit = opt(int({ minimum: 1, maximum: 2_147_483_647 }));
const turnBudget = obj({
  goalReviews: budgetLimit,
} satisfies Record<keyof TurnBudgetLimits, typeof budgetLimit>);

const schema = obj({
  intelligent: opt(intelligentSchema),
  decisionModel: opt(str({ pattern: "^\\S+$" })),
  model: opt(str({ pattern: "^[^/\\s]+/\\S+$" })),
  session: opt(str({ pattern: sessionNamePattern.source })),
  theme: opt(str({ minLength: 1 })),
  themes: opt(map(customTheme)),
  launchLogo: opt(bool()),
  notifications: opt(bool()),
  maxConcurrentCompletions: opt(int({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER })),
  turnBudget: opt(turnBudget),
  permissions: opt(permissionModeSchema),
  tools: opt(map(toolRuleSchema)),
  web: opt(webSchema),
});
export type Config = Omit<Static<typeof schema>, "themes"> & {
  themes?: ReadonlyMap<string, Static<typeof customTheme>>;
};
const validator = compile(schema);

export function overlay(base: Config, value: unknown, project: boolean = false): Config {
  const result = validator.validate(value);
  if (!result.ok)
    throw new Error(
      result.errors.map((e: ValidationError): string => `${e.path} ${e.message}`).join(", "),
    );
  const { tools, themes: custom, ...settings } = result.value;
  const { tools: inherited, ...previous } = base;
  const merged = { ...previous, ...settings, themes: new Map(base.themes) };
  if (settings.intelligent) {
    if (project && (settings.intelligent.redaction || settings.intelligent.disclosure))
      throw new Error(
        "Project configuration cannot set intelligent.redaction or intelligent.disclosure.",
      );
    merged.intelligent = mergeReview(base.intelligent, settings.intelligent);
  }
  if (settings.turnBudget) merged.turnBudget = { ...base.turnBudget, ...settings.turnBudget };
  if (settings.web) {
    validateWebConfig(settings.web);
    merged.web = { ...base.web, ...settings.web };
  }
  for (const [name, palette] of Object.entries(custom ?? {})) {
    if (!/^[a-zA-Z0-9_-]+$/.test(name) || themes.has(name))
      throw new Error(`Invalid or reserved custom theme name: ${name}.`);
    merged.themes.set(name, { ...merged.themes.get(name), ...palette });
  }
  if (settings.theme && !themes.has(settings.theme) && !merged.themes.has(settings.theme))
    throw new Error(`Unknown theme: ${settings.theme}.`);
  for (const name of Object.keys(tools ?? {})) {
    if (!toolNames.has(name)) throw new Error(`Unknown tool: ${name}.`);
  }
  if (
    merged.permissions === undefined ||
    merged.permissions === "by-tool" ||
    merged.permissions === "intelligent"
  )
    return { ...merged, tools: { ...inherited, ...tools } };
  if (tools) throw new Error('tools requires permissions = "by-tool" or "intelligent".');
  // A change to a blanket policy discards earlier grants, even if a later layer switches back.
  return merged;
}

export function resolveThemes(custom: Config["themes"]): typeof themes {
  const palettes = new Map(themes);
  for (const [name, { base = "eldritch", ...overrides }] of custom ?? []) {
    const palette = themes.get(base);
    if (!palette) throw new Error(`Unknown base theme: ${base}.`);
    palettes.set(name, { ...palette, ...overrides });
  }
  return palettes;
}
