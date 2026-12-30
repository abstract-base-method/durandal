import assert from "node:assert/strict";
import { test } from "node:test";
import type { Prompt } from "../src/chat/session.ts";
import {
  type CommandContext,
  type CommandEntry,
  commandEntries,
  dispatchCommand,
  type Setting,
} from "../src/commands/index.ts";

function run(text: string, busy: boolean = false): string[] {
  const events: string[] = [];
  const context: CommandContext = {
    busy,
    actions: {
      skills: new Map([["first", "Example"]]),
      send(prompt: Prompt): void {
        events.push(`${prompt.kind}:${prompt.text}`);
      },
      login(query: string): void {
        events.push(`login:${query}`);
      },
      newSession(): void {
        events.push("new");
      },
      reset(): void {
        events.push("clear");
      },
      quit(): void {
        events.push("quit");
      },
      warn(error: unknown): void {
        events.push(`warn:${String(error)}`);
      },
    },
    edit(value: string): void {
      events.push(`edit:${value}`);
    },
    settings(kind: Setting, query: string): void {
      events.push(`${kind}:${query}`);
    },
    showSkills(): void {
      events.push("skill");
    },
    showTodos(): void {
      events.push("todo");
    },
    showAgents(): void {
      events.push("agents");
    },
    showHelp(): void {
      events.push("help");
    },
  };
  dispatchCommand(context, text);
  return events;
}

test("every registered command has a unique name and dispatches without a terminal", (): void => {
  const names = commandEntries.map((entry: CommandEntry): string => entry.name);
  assert.equal(new Set(names).size, names.length);
  for (const { name, command } of commandEntries) {
    if (command.name === "skill") {
      assert.deepEqual(run(`/${name}`), ["skill"]);
      assert.deepEqual(run(`/${name} first second`), ["message:Use the first skill.\n\nsecond"]);
      continue;
    }
    const argument = command.argument ? "  first\nsecond  " : "";
    assert.deepEqual(run(`/${name}${argument}`), [
      command.argument ? `${command.name}:first\nsecond` : command.name,
    ]);
  }
  assert.deepEqual(run("/goal  "), ["edit:/goal "]);
});

test("dispatch checks exact names, turn availability and arguments before invoking handlers", (): void => {
  assert.deepEqual(run("/qui"), ["warn:Unknown command. Use /help for shortcuts."]);
  assert.deepEqual(run("/new x", true), [
    "edit:/new x",
    "warn:That command is unavailable during a turn.",
  ]);
  assert.deepEqual(run("/agents x", true), ["warn:/agents takes no arguments."]);
  assert.deepEqual(run("/agents", true), ["agents"]);
  assert.deepEqual(run("/subagents", true), ["agents"]);
  assert.deepEqual(run("/todo", true), ["todo"]);
});

test("/exit follows /quit restrictions and preserves the typed alias", (): void => {
  assert.deepEqual(run("/exit extra"), ["warn:/exit takes no arguments."]);
  assert.deepEqual(run("/exit", true), [
    "edit:/exit",
    "warn:That command is unavailable during a turn.",
  ]);
});
