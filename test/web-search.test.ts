import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { type TestContext, test } from "node:test";
import type { Approvals } from "@durandal/hooks/approvals";
import { cleanSearch } from "@durandal/tools";
import type { ToolHookCall } from "@earendil-works/pi-durable";
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import type { Line, ServiceLine } from "../src/chat/line.ts";
import { parsePolicy } from "../src/cli/parse-policy.ts";
import { ContainerRuntime } from "../src/tools/core/container/index.ts";
import { managedEndpoint, searchImage } from "../src/tools/web/search/container.ts";
import { Transcript } from "../src/ui/transcript.ts";
import { containerFixture } from "./container-fixture.ts";
import { toolFixture } from "./tool-fixture.ts";
import { webFixture } from "./web-fixture.ts";

const permissions = parsePolicy("allow-all");
const web = { searxngUrl: "https://search.example.org/base/" };
const query = "a + b & c#é";

function launchNotes(lines: Line[]): ServiceLine[] {
  return lines.filter((line: Line): line is ServiceLine => line.role === "service");
}

test("search requires a runtime or configured server, GET works independently", async (t: TestContext): Promise<void> => {
  const runtime = await containerFixture(t);
  await runtime.install("docker", "offline");
  const offline = await toolFixture(t, { permissions, discoverTools: true });
  assert.match(await offline.request("list", {}), /web_get/);
  assert.match(await offline.invoke("web_search", { query }), /not available/);
  const server = await toolFixture(t, { permissions, discoverTools: true, web });
  assert.match(await server.request("list", {}), /web_search/);
  server.chat.permissions.setMode("deny-all");
  assert.match(await server.invoke("web_search", { query }), /use is not available/);
});

test("default permissions see edited arguments before any web requests or container launches", async (t: TestContext): Promise<void> => {
  const runtime = await containerFixture(t);
  await runtime.install("docker");
  const requests = webFixture(t);
  const { chat, invoke } = await toolFixture(t, {
    discoverTools: true,
    hooks: {
      preTool(call: ToolHookCall): { arguments: { query: string } } | undefined {
        if (call.name === "web_search") return { arguments: { query: "edited" } };
        return undefined;
      },
    },
  });
  const prompted: unknown[] = [];
  chat.permissions.prompt = async (call: ToolHookCall): Promise<"deny"> => {
    prompted.push(call.arguments);
    return "deny";
  };
  const url = "https://example.org/";
  assert.match(await invoke("web_search", { query }), /Permission denied/);
  assert.match(await invoke("web_get", { url }), /Permission denied/);
  assert.match(JSON.stringify(prompted[0]), /"query":"edited"/);
  assert.match(JSON.stringify(prompted[0]), /ghcr.io\/searxng\/searxng@sha256:/);
  assert.deepEqual(prompted[1], { url });
  assert.deepEqual(requests, []);
  assert.deepEqual(await runtime.calls(), [["docker", "info"]]);
});

test("a search grant does not authorize credential-bearing queries", async (t: TestContext): Promise<void> => {
  const requests = webFixture(t, (): Response => Response.json({ results: [] }));
  const { chat, invoke } = await toolFixture(t, { web });
  const scopes: unknown[] = [];
  const secret = "api_key=unusual-secret";
  const prompt: NonNullable<Approvals["prompt"]> = async (call, _signal, _agent, _base, scope) => {
    scopes.push(scope);
    if (scopes.length === 1) return "session-tool";
    assert.equal(scope, "once");
    assert.match(JSON.stringify(call.arguments), /\[CREDENTIAL\]/);
    assert.doesNotMatch(JSON.stringify(call.arguments), /unusual-secret/);
    assert.match(JSON.stringify(call.arguments), /search\.example\.org/);
    return scopes.length === 3 ? "once" : "session-tool";
  };
  chat.permissions.prompt = prompt;
  assert.equal(await invoke("web_search", { query }), "[]");
  const count = requests.length;
  assert.match(await invoke("web_search", { query: secret }), /Permission denied/);
  assert.equal(requests.length, count);
  assert.equal(await invoke("web_search", { query: secret }), "[]");
  assert.equal(requests.at(-1)?.searchParams.get("q"), secret);
  assert.match(await invoke("web_search", { query: secret }), /Permission denied/);
  assert.equal(await invoke("web_search", { query }), "[]");
  assert.deepEqual(scopes, [undefined, "once", "once", "once"]);
  assert.equal(requests.length, count + 2);
});

test("configured search filters before limiting, normalizes hostnames and only exposes result fields", async (t: TestContext): Promise<void> => {
  const runtime = await containerFixture(t);
  await runtime.install("docker");
  const requests = webFixture(
    t,
    (): Response =>
      Response.json({
        answers: ["private"],
        results: [
          null,
          { url: 10 },
          { url: "file:///private" },
          { url: "invalid" },
          { url: "https://ok.example.org:pass@social.example.net" },
          { url: "https://sub.BLOCKED.example.org./" },
          { url: "https://social.example.net/" },
          { url: "https://sub.bad.example.org/" },
          { url: "https://example.org/?to=https%3A%2F%2Fblocked.example.org%2F" },
          { url: "https://example.org/", content: "See https://blocked.example.org/page" },
          { url: "https://example.org/mirror", title: "See www.BLOCKED.example.org." },
          { url: "https://notexample.org/" },
          { url: "https://example.org.evil/" },
          {
            url: "https://docs.example.org",
            title: " Title ",
            content: "  content ",
            thumbnail: "private",
          },
          { url: "https://docs.EXAMPLE.org/", title: "duplicate" },
          { url: "https://xn--bcher-kva.de/test", content: null },
          { url: "https://last.example.org/" },
        ],
      }),
  );
  const { invoke } = await toolFixture(t, {
    permissions,
    discoverTools: true,
    web: {
      ...web,
      allowedDomains: ["Example.org.", "social.example.net", "bücher.de"],
      deniedDomains: ["bad.example.org"],
    },
  });
  assert.deepEqual(JSON.parse(await invoke("web_search", { query, limit: 2 })), [
    { url: "https://docs.example.org/", title: "Title", snippet: "content" },
    { url: "https://xn--bcher-kva.de/test", title: "", snippet: "" },
  ]);
  const search = requests[1];
  assert.equal(search?.origin, "https://search.example.org");
  assert.equal(search.pathname, "/base/search");
  assert.deepEqual(Object.fromEntries(search.searchParams), { q: query, format: "json" });
  assert.deepEqual(await runtime.calls(), [["docker", "info"]]);
});

test("fallback to news retains the date cutoff and domain rules for engines without time_range", async (t: TestContext): Promise<void> => {
  const now = new Date(Date.now() - 10000).toISOString();
  const requests = webFixture(t, (url: URL): Response => {
    if (url.searchParams.has("time_range"))
      return Response.json({ results: [{ url: "https://undated.example.org" }] });
    return Response.json({
      results: [
        { url: "https://example.org/old", publishedDate: "2001-02-03T00:00:00Z" },
        { url: "https://blocked.example.org/", publishedDate: now },
        { url: "https://example.org/news", pubdate: now.slice(0, -1) },
      ],
    });
  });
  const { invoke } = await toolFixture(t, { permissions, web });
  const result = await invoke("web_search", { query, freshness: "hour" });
  assert.deepEqual(JSON.parse(result), [
    { url: "https://example.org/news", title: "", snippet: "", publishedDate: now },
  ]);
  assert.equal(requests.length, 3);
  assert.equal(requests[2]?.searchParams.get("categories"), "news");
  assert.equal(requests[2]?.searchParams.get("q"), query);
});

test("every freshness window enforces dates locally and requests a supported SearXNG range", async (t: TestContext): Promise<void> => {
  const windows = [
    ["hour", 1, "day"],
    ["day", 24, "day"],
    ["week", 168, "month"],
    ["month", 720, "month"],
    ["year", 8760, "year"],
  ] as const;
  let age = 0;
  const url = "https://example.org/";
  const date = (hours: number): string => new Date(Date.now() - hours * 3600000).toISOString();
  const requests = webFixture(
    t,
    (): Response =>
      Response.json({
        results: [
          { url, title: "undated" },
          { url, title: "invalid", publishedDate: "invalid" },
          { url, title: "old", publishedDate: date(age + 0.5) },
          { url, title: "future", publishedDate: date(-1) },
          { url, title: "recent", publishedDate: date(age - 0.5) },
        ],
      }),
  );
  const { invoke } = await toolFixture(t, { permissions, web });
  for (const [freshness, hours, range] of windows) {
    age = hours;
    const result = await invoke("web_search", { query, freshness });
    assert.match(result, /recent/);
    assert.doesNotMatch(result, /undated|old|invalid|future/);
    assert.equal(requests.at(-1)?.searchParams.get("time_range"), range);
  }
  assert.equal(requests.length, windows.length + 1);
  assert.match(await invoke("web_search", { query }), /undated/);
});

test("invalid inputs do no I/O and download, format and server failures fail closed", async (t: TestContext): Promise<void> => {
  const replies = [
    new Response("not a list"),
    new Response("# Number of unique domains: 2\n0.0.0.0 example.org\n"),
    new Response("", { status: 503 }),
    new Response("# Number of unique domains: 1\n0.0.0.0 example.org\n"),
    new Response("untrusted", { status: 403 }),
    new Response("<html>private</html>"),
    Response.json({ results: "bad" }),
    Response.json({ results: [{ url: "https://example.org" }] }),
  ];
  const fetchMock = t.mock.method(globalThis, "fetch", async (): Promise<Response> => {
    const reply = replies.shift();
    assert.ok(reply);
    return reply;
  });
  const { invoke } = await toolFixture(t, { permissions, web });
  for (const args of [
    { query: " " },
    { query, limit: 0 },
    { query, limit: 21 },
    { query, freshness: "minute" },
    { query, server: "https://bad.example/" },
  ])
    assert.match(await invoke("web_search", args), /Validation failed/);
  assert.equal(fetchMock.mock.callCount(), 0);
  for (let i = 0; i < 3; i++) assert.match(await invoke("web_search", { query }), /StevenBlack/);
  assert.match(await invoke("web_search", { query }), /403/);
  assert.match(await invoke("web_search", { query }), /Expected JSON/);
  assert.match(await invoke("web_search", { query }), /Invalid SearXNG/);
  assert.equal(await invoke("web_search", { query }), "[]");
});

for (const engine of ["docker", "podman"] as const) {
  test(`first ${engine} search starts one private service across harnesses and clean stops only the owned ID`, async (t: TestContext): Promise<void> => {
    const runtime = await containerFixture(t);
    await runtime.install(engine);
    const requests = webFixture(t, (): Response => Response.json({ results: [] }));
    const options = { permissions, discoverTools: true };
    const first = await toolFixture(t, options);
    const second = await toolFixture(t, options);
    assert.deepEqual(await runtime.calls(), [
      [engine, "info"],
      [engine, "info"],
    ]);
    assert.equal(requests.length, 0);
    for (const { invoke } of [first, second]) {
      assert.equal(await invoke("web_search", { query }), "[]");
      assert.equal(requests.at(-1)?.origin, "http://127.0.0.1:45678");
    }
    const started = launchNotes(await first.chat.history());
    assert.equal(started.length, 1);
    assert.equal(started[0]?.service, "searxng");
    assert.equal(started[0]?.runtime, engine);
    assert.equal(started[0]?.image, searchImage);
    assert.equal(
      started[0]?.containerId,
      "012345abcdef012345abcdef012345abcdef012345abcdef012345abcdef0123",
    );
    assert.deepEqual(launchNotes(await second.chat.history()), []);
    const clean = execFileSync(
      process.execPath,
      ["--conditions=development", "src/index.ts", "clean"],
      { encoding: "utf8" },
    );
    assert.match(clean, /Stopped/);
    assert.equal(await cleanSearch(), false);
    const calls = await runtime.calls();
    const launches = calls.filter(
      (call: unknown): boolean => Array.isArray(call) && call[1] === "run",
    );
    assert.equal(launches.length, 1);
    const launch = JSON.stringify(launches);
    assert.match(launch, /--rm/);
    assert.match(launch, /127\.0\.0\.1::8080/);
    assert.match(launch, /formats: \[html, json\]/);
    assert.ok(!launch.includes(query));
    assert.deepEqual(
      calls.filter((call: unknown): boolean => Array.isArray(call) && call[1] === "stop"),
      [[engine, "stop", "--", "012345abcdef012345abcdef012345abcdef012345abcdef012345abcdef0123"]],
    );
  });
}

test("managed search refuses a labeled container with elevated privileges", async (t: TestContext): Promise<void> => {
  const fixture = await containerFixture(t);
  await fixture.install("podman", "privileged");
  const runtime = await ContainerRuntime.detect();
  assert.ok(runtime);
  await assert.rejects(managedEndpoint(runtime), /Unexpected privileges or security options/);
  const calls = await fixture.calls();
  assert.equal(
    calls.some((call: unknown): boolean => Array.isArray(call) && call[1] === "run"),
    false,
  );
  assert.equal(
    calls.some((call: unknown): boolean => Array.isArray(call) && call[1] === "stop"),
    false,
  );
});

for (const state of ["shared-tmpfs", "executable-tmpfs"] as const) {
  test(`managed search refuses a Podman service with ${state}`, async (t: TestContext): Promise<void> => {
    const fixture = await containerFixture(t);
    await fixture.install("podman", state);
    const runtime = await ContainerRuntime.detect();
    assert.ok(runtime);
    await assert.rejects(managedEndpoint(runtime), /Unexpected tmpfs mount options/);
    const calls = await fixture.calls();
    assert.equal(
      calls.some(
        (call: unknown): boolean =>
          Array.isArray(call) && (call[1] === "run" || call[1] === "stop"),
      ),
      false,
    );
  });
}

test("a managed service launch stays in the timeline when the search request fails", async (t: TestContext): Promise<void> => {
  const runtime = await containerFixture(t);
  await runtime.install("docker");
  let available = false;
  webFixture(
    t,
    (): Response =>
      available ? Response.json({ results: [] }) : new Response("", { status: 503 }),
  );
  const { chat, invoke } = await toolFixture(t, { permissions, discoverTools: true });
  assert.match(await invoke("web_search", { query }), /SearXNG returned HTTP 503/);
  assert.equal(launchNotes(await chat.history()).length, 1);
  available = true;
  assert.equal(await invoke("web_search", { query }), "[]");
  assert.equal(launchNotes(await chat.history()).length, 1);
});

test("search approval displays its destination and authorizes its managed service without a second prompt", async (t: TestContext): Promise<void> => {
  const runtime = await containerFixture(t);
  await runtime.install("docker");
  const requests = webFixture(t, (): Response => Response.json({ results: [] }));
  const remote = await toolFixture(t, { web });
  const prompted: ToolHookCall[] = [];
  remote.chat.permissions.prompt = async (call: ToolHookCall): Promise<"deny"> => {
    prompted.push(call);
    return "deny";
  };
  assert.match(await remote.invoke("web_search", { query }), /Permission denied/);
  assert.match(
    JSON.stringify(prompted[0]?.arguments),
    /https:\/\/search.example.org\/base\/search/,
  );
  assert.deepEqual(requests, []);
  const managed = await toolFixture(t, {
    discoverTools: true,
    permissions: {
      mode: "by-tool",
      rules: new Map([
        ["web_search", "ask"],
        ["launch_container", "deny"],
      ]),
    },
  });
  const managedPrompts: ToolHookCall[] = [];
  managed.chat.permissions.prompt = async (call: ToolHookCall): Promise<"once"> => {
    managedPrompts.push(call);
    return "once";
  };
  assert.equal(await managed.invoke("web_search", { query }), "[]");
  assert.deepEqual(
    managedPrompts.map((call: ToolHookCall): string => call.name),
    ["web_search"],
  );
  assert.match(JSON.stringify(managedPrompts[0]?.arguments), /ghcr.io\/searxng\/searxng@sha256:/);
  assert.match(
    JSON.stringify(managedPrompts[0]?.arguments),
    /Local SearXNG may start or be reused/,
  );
  const history = await managed.chat.history();
  assert.equal(launchNotes(history).length, 1);
  const transcript = new Transcript();
  transcript.setHistory(history);
  assert.match(
    stripTerminalSequences(transcript.render(200).join("\n")),
    /durandal started SearXNG container/,
  );
  assert.match(
    await managed.invoke("launch_container", { image: "alpine" }),
    /not available|Permission denied/,
  );
  assert.deepEqual(
    managedPrompts.map((call: ToolHookCall): string => call.name),
    ["web_search"],
  );
  assert.equal(await managed.invoke("web_search", { query }), "[]");
  assert.deepEqual(
    managedPrompts.map((call: ToolHookCall): string => call.name),
    ["web_search", "web_search"],
  );
  assert.equal(launchNotes(await managed.chat.history()).length, 1);
  assert.equal(
    (await runtime.calls()).filter(
      (call: unknown): boolean => Array.isArray(call) && call[1] === "run",
    ).length,
    1,
  );
});
