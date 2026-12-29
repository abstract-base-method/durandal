import { permissionModes, toolRules } from "@durandal/hooks";
import { defaultTheme, themes } from "../ui/theme/themes.ts";

export type Flag = {
  readonly short?: string;
  readonly description: string;
  readonly details?: readonly string[];
  readonly synopsis?: "optional" | "standalone";
} & (
  | { readonly type: "string"; readonly argument: string; readonly multiple?: boolean }
  | { readonly type: "boolean"; readonly fallback?: boolean }
);

export const defaultMaxConcurrentCompletions = 10;

// parseArgs defaults would override settings loaded from configuration files.
export const flags = {
  help: { type: "boolean", short: "h", description: "Print this help" },
  list: { type: "boolean", synopsis: "standalone", description: "List available models" },
  "trust-project": {
    type: "boolean",
    description: "Trust project configuration",
    details: ["Load project durandal.toml, including permission rules and custom palettes."],
  },
  model: {
    type: "string",
    short: "m",
    argument: "<provider/id>",
    synopsis: "optional",
    description: "Choose the initial model",
  },
  session: {
    type: "string",
    short: "s",
    argument: "<name>",
    synopsis: "optional",
    description: "Start or resume a named session",
  },
  theme: {
    type: "string",
    argument: "<name>",
    description: `Choose a theme (default ${defaultTheme})`,
    details: [
      `Built-in themes include ${[...themes.keys()].join(", ")}.`,
      "You can also use a custom name from [themes.<name>].",
    ],
  },
  "launch-logo": {
    type: "boolean",
    fallback: true,
    description: "Show logo for two seconds",
  },
  notifications: {
    type: "boolean",
    fallback: true,
    description: "Send terminal notifications",
  },
  "max-concurrent-completions": {
    type: "string",
    argument: "<count>",
    description: `Limit parallel model calls (default ${defaultMaxConcurrentCompletions})`,
  },
  "decision-model": {
    type: "string",
    argument: "<provider/id>",
    description: "Choose a model for permission reviews",
    details: [
      "OpenAI and GitHub Copilot prompt for a decision model when omitted.",
      "ChatGPT uses subscription models. OpenAI API keys use the Decisions API.",
    ],
  },
  permissions: {
    type: "string",
    argument: "<mode>",
    description: "Set the tool permission mode",
    details: [
      `Choose from ${permissionModes.join(", ")}.`,
      "Defaults allow file and directory operations within the launch directory,",
      "time and timer tools, questions and subagents. Other calls require approval.",
      "Explicit by-tool mode asks for any tool without a configured rule.",
      "allow-from-base approves paths within the launch directory and asks otherwise.",
      "intelligent approves low-risk calls and asks otherwise. Durandal exits if the session provider cannot supply a decision model in this mode.",
    ],
  },
  tool: {
    type: "string",
    argument: "<name>=<rule>",
    multiple: true,
    description: "Set a rule in by-tool mode",
    details: [`Choose from ${toolRules.join(", ")}.`],
  },
} satisfies Record<string, Flag>;
