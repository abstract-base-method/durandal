import type { Palette } from "./palette.ts";

export interface ThemeOptions {
  themeName: string;
  configuredTheme: string | undefined;
  themes: ReadonlyMap<string, Palette | undefined>;
}

export const defaultTheme = "marathon";

const marathon: Palette = {
  background: "#090b0d",
  panel: "#191d20",
  foreground: "#f1f4ec",
  muted: "#a1acb3",
  line: "#46515c",
  red: "#ff572d",
  green: "#d2ff00",
  yellow: "#ffbc46",
  blue: "#819aff",
  magenta: "#ff66b5",
  cyan: "#41e6f5",
};

// Palette references: eldritch-theme/eldritch.nvim and folke/tokyonight.nvim (extras/lua).
const eldritch: Palette = {
  background: "#212337",
  panel: "#171928",
  foreground: "#ebfafa",
  muted: "#abb4da",
  line: "#5866a2",
  red: "#f16c75",
  green: "#37f499",
  yellow: "#f1fc79",
  blue: "#a48cf2",
  magenta: "#f265b5",
  cyan: "#04d1f9",
};
const storm: Palette = {
  background: "#24283b",
  panel: "#1f2335",
  foreground: "#c0caf5",
  muted: "#a9b1d6",
  line: "#565f89",
  red: "#f7768e",
  green: "#9ece6a",
  yellow: "#e0af68",
  blue: "#7aa2f7",
  magenta: "#bb9af7",
  cyan: "#7dcfff",
};
const night: Palette = { ...storm, background: "#1a1b26", panel: "#16161e" };
const moon: Palette = {
  background: "#222436",
  panel: "#1e2030",
  foreground: "#c8d3f5",
  muted: "#828bb8",
  line: "#636da6",
  red: "#ff757f",
  green: "#c3e88d",
  yellow: "#ffc777",
  blue: "#82aaff",
  magenta: "#c099ff",
  cyan: "#86e1fc",
};
const day: Palette = {
  background: "#e1e2e7",
  panel: "#d0d5e3",
  foreground: "#3760bf",
  muted: "#6172b0",
  line: "#848cb5",
  red: "#f52a65",
  green: "#587539",
  yellow: "#8c6c3e",
  blue: "#2e7de9",
  magenta: "#9854f1",
  cyan: "#007197",
};

export const themes: ReadonlyMap<string, Palette | undefined> = new Map([
  [defaultTheme, marathon],
  ["system", undefined],
  ["eldritch", eldritch],
  ["tokyonight", moon],
  ["tokyonight-moon", moon],
  ["tokyonight-storm", storm],
  ["tokyonight-night", night],
  ["tokyonight-day", day],
]);
