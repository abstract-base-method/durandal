import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { defaultPolicy, permissionModes, toolRules } from "@durandal/hooks";
import { toolNames } from "@durandal/tools";
import { builtinRules } from "../src/chat/permission-eligibility.ts";
import { visibilityDefaults } from "../src/chat/review-config.ts";
import { redactionDefaults } from "../src/chat/review-redaction.ts";
import { SessionStore } from "../src/chat/session-store.ts";
import { defaultTurnBudget } from "../src/chat/turn-budget.ts";
import { loadConfig } from "../src/cli/config.ts";
import type { Config } from "../src/cli/config-layer.ts";
import { type Options, parseOptions } from "../src/cli/parse-options.ts";
import { themes } from "../src/ui/theme/themes.ts";

interface Fixture {
  home: string;
  cwd: string;
  options(env?: NodeJS.ProcessEnv, args?: string[]): Options;
  user(text: string, root?: string): void;
  local(text: string): void;
}

function fixture(t: TestContext): Fixture {
  const home = mkdtempSync(join(tmpdir(), "durandal-config-"));
  t.after((): void => rmSync(home, { recursive: true, force: true }));
  const cwd = join(home, "project");
  mkdirSync(cwd);
  return {
    home,
    cwd,
    options: (env: NodeJS.ProcessEnv = {}, args: string[] = []): Options =>
      parseOptions(args, { HOME: home, ...env }, cwd),
    user(text: string, root: string = join(home, ".config")): void {
      const directory = join(root, "durandal");
      mkdirSync(directory, { recursive: true });
      writeFileSync(join(directory, "durandal.toml"), text);
    },
    local: (text: string): void => writeFileSync(join(cwd, "durandal.toml"), text),
  };
}

test("defaults, DURANDAL_THEME and CLI overrides work without config files", (t: TestContext): void => {
  const { options } = fixture(t);
  const defaults = options();
  assert.equal(defaults.theme, themes.get("marathon"));
  assert.equal(defaults.theme?.background, "#090b0d");
  assert.equal(options({}, ["--theme", "eldritch"]).theme?.background, "#212337");
  assert.equal(defaults.launchLogo, true);
  assert.deepEqual(defaults.permissions, defaultPolicy());
  const env = { DURANDAL_THEME: "tokyonight-day" };
  assert.equal(options(env).theme?.background, "#e1e2e7");
  const system = options(env, ["--theme", "system", "--no-launch-logo"]);
  assert.equal(system.theme, undefined);
  assert.equal(system.launchLogo, false);
  assert.equal(options(env, ["--theme", "tokyonight"]).theme, themes.get("tokyonight-moon"));
  assert.throws((): Options => options(env, ["--theme", "no-such-theme"]), /Unknown theme/);
});

test("terminal notifications default on and CLI flags override configuration", (t: TestContext): void => {
  const { options, local } = fixture(t);
  assert.equal(options().notifications, true);
  assert.equal(options({}, ["--no-notifications"]).notifications, false);
  local("notifications = false");
  assert.equal(options().notifications, true);
  assert.equal(options({}, ["--trust-project"]).notifications, false);
  assert.equal(options({}, ["--notifications"]).notifications, true);
});

test("theme overrides win over the stored name, and missing custom themes fall back", (t: TestContext): void => {
  const { cwd, options, user, local } = fixture(t);
  const store = new SessionStore("a", cwd);
  store.rememberTheme("dusk");
  assert.equal(options().themeName, "marathon");
  user('[themes.dusk]\ncyan = "#112233"');
  assert.equal(options().theme?.cyan, "#112233");
  assert.equal(options({ DURANDAL_THEME: "eldritch" }).themeName, "eldritch");
  assert.equal(options({}, ["--theme", "system"]).theme, undefined);
  local('theme = "system"');
  assert.notEqual(options().theme, undefined);
  assert.equal(options({}, ["--trust-project"]).theme, undefined);
  local('[themes.dusk]\ncyan = "#445566"');
  assert.notEqual(options().theme?.cyan, "#445566");
  assert.equal(options({}, ["--trust-project"]).theme?.cyan, "#445566");
  store.rememberTheme("system");
  assert.equal(options().themeName, "system");
  assert.equal(options().theme, undefined);
});

test("absolute XDG config replaces ~/.config and only the startup directory is searched", (t: TestContext): void => {
  const { home, options, user } = fixture(t);
  user('theme = "system"');
  const root = join(home, "xdg");
  user('theme = "tokyonight"', root);
  writeFileSync(join(home, "durandal.toml"), 'theme = "tokyonight-day"');
  assert.equal(options().theme, undefined);
  assert.equal(options({ XDG_CONFIG_HOME: "relative" }).theme, undefined);
  assert.equal(options({ XDG_CONFIG_HOME: root }).theme, themes.get("tokyonight"));
});

test("user, project, inline JSON, theme environment and CLI merge settings per tool", (t: TestContext): void => {
  const { options, user, local } = fixture(t);
  user(`model = "p/user"
session = "notes"
theme = "system"
permissions = "by-tool"
[tools]
question = "allow"
read_file = "deny"
write_file = "ask"`);
  local(`model = "p/project/chat"
launchLogo = false
[tools]
read_file = "ask"
write_file = "deny"`);
  assert.equal(options().defaultModel, "p/user");
  assert.equal(options({}, ["--trust-project"]).defaultModel, "p/project/chat");
  const env = {
    DURANDAL_CONFIG: '  {"model":"p/env","theme":"tokyonight","tools":{"read_file":"allow"}}',
  };
  const merged = options(env, ["--trust-project"]);
  assert.equal(merged.defaultModel, "p/env");
  assert.equal(merged.session, "notes");
  assert.equal(merged.launchLogo, false);
  assert.equal(merged.theme, themes.get("tokyonight"));
  assert.deepEqual(merged.permissions, {
    mode: "by-tool",
    rules: new Map([
      ["question", "allow"],
      ["read_file", "allow"],
      ["write_file", "deny"],
    ]),
  });
  const cli = options({ ...env, DURANDAL_THEME: "system" }, [
    "--trust-project",
    "-m",
    "p/cli",
    "-s",
    "new",
    "--launch-logo",
    "--tool",
    "read_file=deny",
  ]);
  assert.equal(cli.model, "p/cli");
  assert.equal(cli.session, "new");
  assert.equal(cli.launchLogo, true);
  assert.equal(cli.theme, undefined);
  assert.equal(cli.permissions.mode, "by-tool");
  assert.equal(cli.permissions.rules.get("read_file"), "deny");
  assert.equal(cli.permissions.rules.get("question"), "allow");
  assert.equal(options(env, ["--permissions", "ask"]).permissions.mode, "ask");
  assert.throws(
    (): Options => options(env, ["--tool", "question=ask", "--tool", "question=deny"]),
    /Duplicate/,
  );
});

test("DURANDAL_CONFIG accepts relative TOML and absolute JSON paths", (t: TestContext): void => {
  const { cwd, local, options } = fixture(t);
  local('session = "local"\nlaunchLogo = false');
  writeFileSync(join(cwd, "custom.toml"), "launchLogo = true");
  const toml = options({ DURANDAL_CONFIG: "custom.toml" });
  assert.equal(toml.session, undefined);
  assert.equal(toml.launchLogo, true);
  const json = join(cwd, "custom.json");
  writeFileSync(json, '{"session":"override"}');
  assert.equal(options({ DURANDAL_CONFIG: json }).session, "override");
});

test("project config is ignored unless trusted, and explicit relative config stays trusted", (t: TestContext): void => {
  const { cwd, local, options } = fixture(t);
  local(
    'theme = "unknown"\nmodel = "bad model"\npermissions = 27\nmaxConcurrentCompletions = "many"',
  );
  assert.equal(options().theme, themes.get("marathon"));
  assert.equal(options().defaultModel, undefined);
  assert.equal(options().permissions.mode, "by-tool");
  assert.equal(options().maxConcurrentCompletions, 10);
  assert.throws((): Options => options({}, ["--trust-project"]), /durandal.toml/);
  writeFileSync(join(cwd, "override.toml"), 'session = "trusted"\npermissions = "deny-all"');
  assert.equal(options({ DURANDAL_CONFIG: "override.toml" }).session, "trusted");
  assert.equal(options({ DURANDAL_CONFIG: "override.toml" }).permissions.mode, "deny-all");
});

test("an untrusted project config link is never opened", (t: TestContext): void => {
  const { home, cwd, options } = fixture(t);
  const target = join(home, "malformed.toml");
  writeFileSync(target, "theme = ");
  symlinkSync(target, join(cwd, "durandal.toml"));
  assert.equal(options().theme, themes.get("marathon"));
  assert.throws((): Options => options({}, ["--trust-project"]), /durandal.toml/);
});

test("custom palettes merge per color and can be selected like built-ins", (t: TestContext): void => {
  const { options, user, local } = fixture(t);
  user(`theme = "dusk"
[themes.dusk]
base = "tokyonight-night"
background = "#111222"
panel = "#112233"
[themes.frost]
cyan = "#ABCDEF"`);
  local(`[themes.dusk]
panel = "#222333"
red = "#ff9988"`);
  const env = { DURANDAL_CONFIG: '{"themes":{"dusk":{"red":"#ff6677"}}}' };
  assert.deepEqual(options(env, ["--trust-project"]).theme, {
    ...themes.get("tokyonight-night"),
    background: "#111222",
    panel: "#222333",
    red: "#ff6677",
  });
  const frost = { ...themes.get("eldritch"), cyan: "#ABCDEF" };
  assert.deepEqual(options({ DURANDAL_THEME: "frost" }).theme, frost);
  assert.deepEqual(options(env, ["--trust-project", "--theme", "frost"]).theme, frost);
  assert.equal(options(env, ["--trust-project", "--theme", "system"]).theme, undefined);
  assert.equal(themes.get("tokyonight-night")?.background, "#1a1b26");
});

test("tool overrides preserve other defaults unless by-tool is explicit", (t: TestContext): void => {
  const { options, local } = fixture(t);
  local('[tools]\nread_file = "deny"');
  const defaultPermissions = options().permissions;
  assert.equal(defaultPermissions.mode, "by-tool");
  if (defaultPermissions.mode === "by-tool")
    assert.equal(defaultPermissions.rules.get("read_file"), "allow-from-base");
  const trusted = options({}, ["--trust-project", "--tool", "question=ask"]);
  const { permissions } = trusted;
  assert.equal(permissions.mode, "by-tool");
  assert.equal(permissions.rules.get("read_file"), "deny");
  assert.equal(permissions.rules.get("question"), "ask");
  assert.equal(permissions.rules.get("list_directory"), "allow-from-base");
  assert.deepEqual(options({}, ["--trust-project", "--permissions", "by-tool"]).permissions, {
    mode: "by-tool",
    rules: new Map([["read_file", "deny"]]),
  });
});

test("changing permission modes clears inherited grants", (t: TestContext): void => {
  const { options, user, local } = fixture(t);
  user('permissions = "by-tool"\ntools.read_file = "allow"');
  local('permissions = "deny-all"');
  assert.deepEqual(options().permissions, {
    mode: "by-tool",
    rules: new Map([["read_file", "allow"]]),
  });
  assert.deepEqual(options({}, ["--trust-project"]).permissions, { mode: "deny-all" });
  assert.deepEqual(options({ DURANDAL_CONFIG: '{"permissions":"by-tool"}' }).permissions, {
    mode: "by-tool",
    rules: new Map([["read_file", "allow"]]),
  });
});

test("config errors identify the source and --help remains accessible", (t: TestContext): void => {
  const { options, local } = fixture(t);
  assert.throws(
    (): Options => options({ DURANDAL_CONFIG: "missing.toml" }),
    /missing.toml.*ENOENT/,
  );
  assert.throws((): Options => options({ DURANDAL_CONFIG: "{broken" }), /DURANDAL_CONFIG/);
  for (const value of [
    { theme: "unknown" },
    { themes: { dusk: { base: "system" } } },
    { themes: { dusk: { cyan: "blue" } } },
    { themes: { dusk: { typo: "#123456" } } },
    { themes: { eldritch: {} } },
    { themes: { marathon: {} } },
    { launchLogo: "false" },
    { notifications: "false" },
    { session: "../bad" },
    { model: "bad" },
    { permissions: "invalid" },
    { permissions: "by-tool", tools: { bad: "allow" } },
    { permissions: "by-tool", tools: { read_file: "always" } },
    { permissions: "ask", tools: { read_file: "allow" } },
    { typo: true },
  ]) {
    assert.throws(
      (): Options => options({ DURANDAL_CONFIG: JSON.stringify(value) }),
      /DURANDAL_CONFIG/,
    );
  }
  local("theme = ");
  assert.equal(options().help, undefined);
  assert.throws((): Options => options({}, ["--trust-project"]), /durandal.toml/);
  assert.equal(options({ DURANDAL_THEME: "dusk" }, ["--help"]).help, true);
  assert.equal(options({}, ["-h"]).help, true);
  assert.throws((): Options => options({}, ["--unknown"]), /Unknown option/);
  assert.throws((): Options => options({}, ["--model"]), /argument/);
});

const examplePath = join(import.meta.dirname, "../durandal.example.toml");

test("the example leaves defaults intact and documents every setting", (t: TestContext): void => {
  const { home, cwd, options, user } = fixture(t);
  const defaults = options();
  assert.deepEqual(options({ DURANDAL_CONFIG: examplePath }), defaults);

  // Single hashes mark settings and table headers. Double hashes mark prose.
  const example = readFileSync(examplePath, "utf8");
  assert.doesNotMatch(example, /^\s*[^#\s]/m);
  user(example.replace(/^# /gm, ""));
  const { permissions } = defaults;
  assert.equal(permissions.mode, "by-tool");
  assert.deepEqual(new Set(permissions.rules.keys()), toolNames);
  assert.deepEqual(structuredClone(loadConfig({ HOME: home }, cwd, true)), {
    model: "openai/gpt-4.1-mini",
    intelligent: {
      default: "review",
      threshold: 0.95,
      timeoutMs: 30000,
      contextBytes: 131072,
      builtinRules: true,
      rules: builtinRules,
      disclosure: visibilityDefaults,
      redaction: { builtinRules: true, rules: redactionDefaults },
    },
    decisionModel: "openai/gpt-6-luna",
    session: "notes",
    theme: "marathon",
    launchLogo: defaults.launchLogo,
    notifications: defaults.notifications,
    maxConcurrentCompletions: defaults.maxConcurrentCompletions,
    turnBudget: defaultTurnBudget,
    web: {
      searxngUrl: "https://search.example.org",
      allowedDomains: ["example.org"],
      deniedDomains: ["private.example.org"],
    },
    permissions: permissions.mode,
    tools: Object.fromEntries(permissions.rules),
    themes: new Map([["dusk", { base: "marathon", ...defaults.theme }]]),
  } satisfies Required<Config>);
  assert.deepEqual(options({}, ["--trust-project", "--theme", "dusk"]).theme, defaults.theme);
});

test("web settings merge by key and reject invalid server URLs and domain rules", (t: TestContext): void => {
  const { options, user, local } = fixture(t);
  user('[web]\nsearxngUrl = "http://localhost:8080"\nallowedDomains = ["example.com"]');
  local('[web]\ndeniedDomains = ["blocked.example.com"]');
  assert.deepEqual(
    options({ DURANDAL_CONFIG: '{"web":{"allowedDomains":[]}}' }, ["--trust-project"]).web,
    {
      searxngUrl: "http://localhost:8080",
      allowedDomains: [],
      deniedDomains: ["blocked.example.com"],
    },
  );
  for (const web of [
    { searxngUrl: "file:///etc/hosts" },
    { searxngUrl: "https://user:password@example.org/" },
    { searxngUrl: "https://example.org?q=foo" },
    { allowedDomains: ["*.example.com"] },
    { deniedDomains: ["https://example.org"] },
    { allowedDomains: ["foo..example.org"] },
    { deniedDomains: "example.org" },
    { blocklist: false },
  ])
    assert.throws(
      (): Options => options({ DURANDAL_CONFIG: JSON.stringify({ web }) }),
      /DURANDAL_CONFIG/,
    );
  assert.equal(
    options({}, ["--tool", "web_get=deny", "--tool", "web_search=deny"]).permissions.mode,
    "by-tool",
  );
});

test("the example lists all choices for themes, permission modes, tool rules and bases", (): void => {
  const example = readFileSync(examplePath, "utf8");
  const bases = new Set(themes.keys());
  bases.delete("system");
  const blocks = example.split(/\r?\n\r?\n/);
  const choices = blocks.map((block: string): Set<string> => {
    const values = new Set<string>();
    for (const [, value] of block.matchAll(/^## +"([^"]+)"/gm)) {
      if (value) values.add(value);
    }
    return values;
  });
  assert.deepEqual(
    choices.filter((values: Set<string>): boolean => values.size > 0),
    [new Set(themes.keys()), new Set(permissionModes), new Set(toolRules), bases],
  );
});

test("completion concurrency defaults to ten, accepts config and CLI overrides, and rejects invalid limits", (t: TestContext): void => {
  const { options, local } = fixture(t);
  assert.equal(options().maxConcurrentCompletions, 10);
  local("maxConcurrentCompletions = 3");
  assert.equal(options().maxConcurrentCompletions, 10);
  assert.equal(options({}, ["--trust-project"]).maxConcurrentCompletions, 3);
  assert.equal(options({}, ["--max-concurrent-completions", "5"]).maxConcurrentCompletions, 5);
  assert.throws(
    (): Options => options({}, ["--max-concurrent-completions", "0"]),
    /positive integer/,
  );
  local("maxConcurrentCompletions = 1.5");
  assert.throws((): Options => options({}, ["--trust-project"]), /maxConcurrentCompletions/);
});

test("turn budgets merge only through trusted configuration layers", (t: TestContext): void => {
  const { options, user, local } = fixture(t);
  user("[turnBudget]\ngoalReviews = 16");
  local("[turnBudget]\ngoalReviews = 32");
  assert.deepEqual(options().turnBudget, { goalReviews: 16 });
  assert.deepEqual(options({}, ["--trust-project"]).turnBudget, { goalReviews: 32 });
  const env = { DURANDAL_CONFIG: '{"turnBudget":{"goalReviews":64}}' };
  assert.deepEqual(options(env, ["--trust-project"]).turnBudget, { goalReviews: 64 });
  for (const key of [
    "modelAttempts",
    "toolAttempts",
    "agentLaunches",
    "agentDepth",
    "durationMs",
  ]) {
    assert.throws(
      (): Options => options({ DURANDAL_CONFIG: JSON.stringify({ turnBudget: { [key]: 1 } }) }),
      /turnBudget/,
    );
  }
  for (const value of [0, -1, 1.5, 2_147_483_648]) {
    assert.throws(
      (): Options =>
        options({ DURANDAL_CONFIG: JSON.stringify({ turnBudget: { goalReviews: value } }) }),
      /turnBudget/,
    );
  }
});

test("allow-from-base parses in configuration, CLI and per-tool rules", (t: TestContext): void => {
  const { options, local } = fixture(t);
  local('permissions = "allow-from-base"');
  assert.deepEqual(options().permissions.mode, "by-tool");
  assert.deepEqual(options({}, ["--trust-project"]).permissions, { mode: "allow-from-base" });
  local('permissions = "by-tool"\ntools.read_file = "allow-from-base"');
  assert.deepEqual(options({}, ["--trust-project"]).permissions, {
    mode: "by-tool",
    rules: new Map([["read_file", "allow-from-base"]]),
  });
  assert.deepEqual(options({}, ["--permissions", "allow-from-base"]).permissions, {
    mode: "allow-from-base",
  });
});

test("intelligent is global only and accepts overrides", (t: TestContext): void => {
  const { options, local } = fixture(t);
  local('[tools]\nread_file="intelligent"');
  assert.throws((): Options => options({}, ["--trust-project"]));
  assert.throws((): Options => options({}, ["--tool", "read_file=intelligent"]));
  const { permissions } = options({}, [
    "--permissions",
    "intelligent",
    "--tool",
    "read_file=allow-all",
  ]);
  assert.equal(permissions.overrides?.get("read_file"), "allow-all");
});
test("intelligent is a launch mode in configuration and CLI", (t: TestContext): void => {
  const { options, local } = fixture(t);
  assert.deepEqual(options({}, ["--permissions", "intelligent"]).permissions, {
    mode: "intelligent",
  });
  local('permissions = "intelligent"');
  assert.deepEqual(options({}, ["--trust-project"]).permissions, { mode: "intelligent" });
});

test("CLI decision model overrides configuration without changing the chat model", (t: TestContext): void => {
  const { options, local } = fixture(t);
  local('model = "openai/gpt-4.1-mini"\ndecisionModel = "openai/gpt-6-luna"');
  assert.equal(options().decisionModel, undefined);
  assert.equal(options({}, ["--trust-project"]).decisionModel, "openai/gpt-6-luna");
  const cli = options({}, ["--decision-model", "gpt-6-luna"]);
  assert.equal(cli.decisionModel, "gpt-6-luna");
  assert.equal(cli.defaultModel, undefined);
  assert.throws((): Options => options({}, ["--decision-model", " "]), /decision-model/);
});

test("review rules merge across layers and projects cannot alter disclosure", (t: TestContext): void => {
  const { options, user, local } = fixture(t);
  user('[intelligent.rules.guard]\npaths=["a","b"]\naction="ask"\npriority=1');
  local('[intelligent.rules.guard]\npaths=["c"]');
  const configured = options(
    { DURANDAL_CONFIG: '{"intelligent":{"rules":{"guard":{"priority":3}}}}' },
    ["--trust-project"],
  );
  assert.deepEqual(configured.intelligent?.rules?.["guard"], {
    paths: ["c"],
    priority: 3,
    action: "ask",
  });
  for (const setting of ["disclosure", "redaction"]) {
    local("[intelligent." + setting + "]");
    assert.throws((): Options => options({}, ["--trust-project"]), /Project configuration cannot/);
  }
});
