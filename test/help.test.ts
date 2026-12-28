import assert from "node:assert/strict";
import { test } from "node:test";
import { permissionModes, toolRules } from "@durandal/hooks";
import { type Flag, flags } from "../src/cli/flags.ts";
import { help } from "../src/cli/help.ts";
import { commands } from "../src/commands/index.ts";
import { themes } from "../src/ui/theme/themes.ts";

test("help lists each command once with its arguments, aliases and shortcut", (): void => {
  const rows = help()
    .split("\n")
    .filter((row: string): boolean => row.startsWith("/"));
  assert.equal(rows.length, commands.length);
  for (const [index, command] of commands.entries()) {
    const row = rows[index];
    assert.ok(row, command.name);
    assert.ok(row.startsWith(`/${command.name}`));
    assert.ok(row.includes(command.description));
    if (command.argument) assert.ok(row.includes(command.argument));
    if (command.shortcut) assert.ok(row.includes(command.shortcut));
    for (const alias of command.aliases ?? []) assert.ok(row.includes(`/${alias}`));
  }
});

test("help covers the parser's flags, short forms, toggles and repeatable options", (): void => {
  const text = help();
  const rows = text.split("\n").filter((row: string): boolean => row.startsWith("-"));
  assert.equal(rows.length, Object.keys(flags).length);
  for (const [name, flag] of Object.entries<Flag>(flags)) {
    const row = rows.find((line: string): boolean => line.includes(`--${name}`));
    assert.ok(row, name);
    assert.ok(row.includes(flag.description), name);
    if (flag.short) assert.ok(row.startsWith(`-${flag.short}, `));
    if (flag.type === "string") {
      assert.ok(row.includes(flag.argument));
      if (flag.multiple) assert.match(row, /repeatable/);
    } else if (flag.fallback !== undefined) {
      assert.ok(row.includes(`--no-${name}`));
    }
  }
  for (const value of [...themes.keys(), ...permissionModes, ...toolRules]) {
    assert.ok(text.includes(value), value);
  }
});
