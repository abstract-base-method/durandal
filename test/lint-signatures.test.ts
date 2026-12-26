import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { fileURLToPath } from "node:url";

function lint(t: TestContext, source: string): { status: number | null; stderr: string } {
  const cwd = mkdtempSync(join(tmpdir(), "durandal-lint-"));
  t.after((): void => rmSync(cwd, { recursive: true, force: true }));
  writeFileSync(join(cwd, "tsconfig.check.json"), JSON.stringify({ files: ["sample.ts"] }));
  writeFileSync(join(cwd, "sample.ts"), source);
  const script = fileURLToPath(new URL("../lint-signatures.ts", import.meta.url));
  return spawnSync(process.execPath, [script], { cwd, encoding: "utf8" });
}

test("lint flags inferred inputs and returns, including nested callbacks", (t: TestContext): void => {
  const result = lint(
    t,
    `function scale(factor = 2): number { return factor; }
class Example {
  constructor(value = 1) {}
  async run(value: number) { return value; }
}
const values = [{ n: 1 }].map(({ n }) => n);
const f = function (...args) { return args; };
const untyped: unknown = () => 1;
const extra: () => number = (x = 1) => x;
`,
  );
  assert.equal(result.status, 1, result.stderr);
  assert.deepEqual(result.stderr.trim().split("\n"), [
    "sample.ts:1:16 Missing explicit parameter type",
    "sample.ts:3:15 Missing explicit parameter type",
    "sample.ts:4:3 Missing explicit return type",
    "sample.ts:6:32 Missing explicit parameter type",
    "sample.ts:6:31 Missing explicit return type",
    "sample.ts:7:21 Missing explicit parameter type",
    "sample.ts:7:11 Missing explicit return type",
    "sample.ts:8:26 Missing explicit return type",
    "sample.ts:9:30 Missing explicit parameter type",
  ]);
});

test("lint accepts explicit signatures and declared function types", (t: TestContext): void => {
  const result = lint(
    t,
    `type Transform = (n: number) => number;
const double: Transform = n => n * 2;
class Example {
  constructor(value: number = 1) {}
  set value(n: number) {}
  get value(): number { return 1; }
  transform: Transform = function (n) { return n; };
}
async function run(fn: Transform = n => n): Promise<void> {
  [{ n: 1 }].map(({ n }: { n: number }): number => fn(n));
}
`,
  );
  assert.equal(result.status, 0, result.stderr);
});
