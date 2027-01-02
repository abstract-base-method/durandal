import assert from "node:assert/strict";
import { test } from "node:test";
import { eligibility } from "../src/chat/permission-eligibility.ts";
import { inspectOperation } from "../src/chat/review-facts.ts";
import { predicate } from "../src/chat/review-match.ts";
import { redactor } from "../src/chat/review-redaction.ts";

const base = "/project";
const input = {
  name: "read_file",
  facts: { canonicalPath: "/project/.ENV", sensitivePath: true },
  args: {},
  unknown: new Set<string>(),
};

test("case defaults, priority, field overrides and ties", (): void => {
  assert.equal(eligibility({}, base)(input).rule, "sensitive-files");
  const match = eligibility(
    { rules: { example: { paths: [".env"], priority: 1, action: "review" } } },
    base,
  );
  assert.equal(match(input).action, "ask");
  assert.equal(
    match({ ...input, facts: { canonicalPath: "/project/.env", sensitivePath: true } }).action,
    "review",
  );
  assert.equal(
    match({ ...input, facts: { canonicalPath: "/other/.env", sensitivePath: true } }).action,
    "ask",
  );
  assert.equal(
    eligibility({ rules: { example: { paths: [".ENV"], action: "review" } } }, base)(input).action,
    "ask",
  );
  assert.equal(
    eligibility({ rules: { "sensitive-files": { enabled: false } } }, base)(input).action,
    "review",
  );
  assert.equal(eligibility({ builtinRules: false, default: "ask" }, base)(input).action, "ask");
});

test("unknown facts matter only when a possible ask can win", (): void => {
  const target = { ...input, unknown: new Set(["fileExists"]) };
  for (const priority of [-1, 0, 1]) {
    const decide = eligibility(
      {
        builtinRules: false,
        rules: {
          protect: { action: "ask", facts: { fileExists: true } },
          exception: { priority, action: "review", tools: ["read_file"] },
        },
      },
      base,
    );
    assert.equal(decide(target).action, priority > 0 ? "review" : "ask");
    assert.equal(decide(input).action, "review");
  }
});

test("operators handle omitted fields, empty collections and same-element conditions", (): void => {
  assert.equal(predicate({ ne: true })(undefined), false);
  assert.equal(predicate({ notIn: ["a"] })(undefined), false);
  assert.equal(predicate({ exists: false })(undefined), true);
  assert.equal(predicate({ all: { gt: 0 } })([]), false);
  assert.equal(predicate({ none: { gt: 0 } })([]), true);
  assert.equal(predicate({ count: { gte: 2, lte: 4 } })([1, 2]), true);
  const check = predicate({ any: { id: { in: [1, 3] }, name: { regex: "^key" } } });
  assert.equal(
    check([
      { id: 1, name: "other" },
      { id: 2, name: "key" },
    ]),
    false,
  );
  assert.equal(check([{ id: 3, name: "key" }]), true);
  assert.throws((): unknown => predicate({ regex: "[" }));
  assert.throws((): unknown =>
    eligibility({ rules: { invalid: { action: "ask", facts: { bad: true } } } }, base),
  );
});
test("effective directory depth follows execution defaults", async (): Promise<void> => {
  for (const recursive of [true, false, undefined]) {
    const args = { path: base, maxDepth: 4, ...(recursive !== undefined && { recursive }) };
    const { facts } = await inspectOperation(
      { name: "search_directory", type: "toolCall", id: "x", arguments: args },
      base,
      {},
    );
    assert.equal(facts.depth, recursive === false ? 1 : 4);
  }
});
test("review redaction handles nested credentials, assignments, URLs and user extensions", (): void => {
  const clean = redactor({ redaction: { rules: { company: { regex: "ACME-[0-9]+" } } } });
  const original = {
    password: "unusual",
    nested: [
      "TOKEN=orange",
      "https://bob:secret@host/?api_key=green",
      "Authorization: Bearer xyz",
      "ACME-123",
      "sk-abcdefghijklm",
      "-----BEGIN PRIVATE KEY-----\nkeydata\n-----END PRIVATE KEY-----",
    ],
  };
  const result = JSON.stringify(clean(original));
  assert.doesNotMatch(result, /unusual|orange|bob|green|xyz|ACME|abcdefgh|keydata/);
  assert.equal(original.password, "unusual");
  assert.deepEqual(redactor({ redaction: { builtinRules: false } })(original), original);
});

test("named rules validate nested Pi argument types and reject ineffective restrictions", (): void => {
  const validate = eligibility(
    {
      rules: {
        ports: {
          tools: ["launch_container"],
          action: "ask",
          arguments: { ports: { any: { host: { lt: 1024 } } } },
        },
      },
    },
    base,
  );
  const launch = {
    ...input,
    name: "launch_container",
    facts: {},
    args: { ports: [{ host: 80, container: 80 }] },
  };
  assert.equal(validate(launch).action, "ask");
  for (const condition of [
    { maxDepth: { gt: "five" } },
    { maxDepth: { above: 5 } },
    { typo: true },
  ]) {
    assert.throws((): unknown =>
      eligibility(
        { rules: { bad: { tools: ["list_directory"], action: "ask", arguments: condition } } },
        base,
      ),
    );
  }
});
test("built-in rules cover external containers and outbound data without blocking ordinary web or directory reviews", (): void => {
  const decide = eligibility({}, base);
  for (const name of [
    "exec_container",
    "copy_to_container",
    "extract_container_files",
    "stop_container",
  ]) {
    assert.equal(
      decide({ ...input, name, facts: { externalContainer: true } }).rule,
      "external-containers",
    );
    assert.equal(decide({ ...input, name, facts: { externalContainer: false } }).action, "review");
  }
  for (const name of ["web_search", "web_get"]) {
    assert.equal(
      decide({ ...input, name, facts: { sensitiveContentDetected: true } }).rule,
      "sensitive-outbound",
    );
    assert.equal(
      decide({ ...input, name, facts: { sensitiveContentDetected: false } }).action,
      "review",
    );
  }
  assert.equal(
    decide({
      ...input,
      name: "search_directory",
      args: { target: "content" },
      facts: { canonicalPath: "/project/.config", recursive: true },
    }).action,
    "review",
  );
});

test("image rules ask when the launch image cannot be resolved", async (): Promise<void> => {
  const decide = eligibility(
    { rules: { pin: { action: "ask", facts: { image: "protected" } } } },
    base,
  );
  const call = {
    name: "launch_container",
    type: "toolCall",
    id: "x",
    arguments: { image: "tag" },
  } as const;
  for (const image of [undefined, "protected", "other"]) {
    const inspection = await inspectOperation(call, base, image ? { image } : {});
    const decision = decide({ name: call.name, args: call.arguments, ...inspection });
    assert.equal(decision.action, image === "other" ? "review" : "ask");
    assert.equal(decision.uncertain, image ? undefined : true);
  }
});

test("an argument named all is validated against its field schema", (): void => {
  const decide = eligibility(
    {
      rules: { external: { tools: ["list_containers"], arguments: { all: true }, action: "ask" } },
    },
    base,
  );
  const list = { ...input, name: "list_containers", facts: {} };
  assert.equal(decide(list).action, "review");
  assert.equal(decide({ ...list, args: { all: true } }).rule, "external");
});

test("malformed service metadata cannot be used as review evidence", async (): Promise<void> => {
  await assert.rejects(
    inspectOperation({ name: "web_search", type: "toolCall", id: "x", arguments: {} }, base, {
      service: { image: false },
    }),
    /Invalid review facts/,
  );
});
