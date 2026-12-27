import { permissionModes, toolRules } from "@durandal/hooks";
import { defaultTheme, themes } from "../ui/theme/themes.ts";
import { command } from "./command.ts";

export const help = `Durandal

${command} [--model provider/id] [--session name]
${command} --list

Configuration (later settings override earlier ones)
  $XDG_CONFIG_HOME/durandal/durandal.toml (defaults to ~/.config/durandal/durandal.toml)
  ./durandal.toml
  DURANDAL_CONFIG (file path or inline JSON object)
  DURANDAL_THEME, then command-line flags

--theme <name>      ${[...themes.keys()].join(", ")}
                    or a custom name from [themes.<name>] (default ${defaultTheme})
--[no-]launch-logo  show or skip the two-second launch animation
--[no-]notifications  enable or disable terminal notifications (default on)

--max-concurrent-completions <count>  simultaneous model calls (default 10)
--decision-model <provider/id>  review model for intelligent permissions
  OpenAI and GitHub Copilot prompt for a decision model when omitted
  ChatGPT sign-in uses subscription models. OpenAI API keys use the Decisions API.
--permissions ${permissionModes.join(" | ")}
  default rules allow reads in the launch directory and questions, and ask otherwise
  intelligent approves low-risk calls and asks otherwise
  Durandal exits if the session provider cannot supply a decision model in intelligent mode
  explicit by-tool mode asks for any tool without a configured rule
  allow-from-base approves paths within the launch directory and asks otherwise
--tool name=${toolRules.join("|")}  (repeat for by-tool)

/login  set up provider    /model  select model    /agents  browse agent chats
/effort  set reasoning (Ctrl+T)     /permissions  change session mode
/goal <request>  work until reviewed complete
Ctrl+M  switch model next turn     Ctrl+O  inspect tools
/new    start a new session        /clear  reset the active context
/help   show shortcuts            /quit   exit`;
