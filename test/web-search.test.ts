import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { type TestContext, test } from "node:test";
import { cleanSearch } from "@durandal/tools";
import type { ToolHookCall } from "@earendil-works/pi-durable";
import { parsePolicy } from "../src/cli/parse-policy.ts";
import { containerFixture } from "./container-fixture.ts";
import { toolFixture } from "./tool-fixture.ts";
import { webFixture } from "./web-fixture.ts";

const permissions = parsePolicy("allow-all");
const web = { searxngUrl: "https://search.example.org/base/" };
const query = "a + b & c#é";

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
  assert.deepEqual(prompted, [{ query: "edited" }, { url }]);
  assert.deepEqual(requests, []);
  assert.deepEqual(await runtime.calls(), [["docker", "info"]]);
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

test("first search starts one private service across harnesses and clean stops only the owned ID", async (t: TestContext): Promise<void> => {
  const runtime = await containerFixture(t);
  await runtime.install("podman");
  const requests = webFixture(t, (): Response => Response.json({ results: [] }));
  const options = { permissions, discoverTools: true };
  const first = await toolFixture(t, options);
  const second = await toolFixture(t, options);
  assert.deepEqual(await runtime.calls(), [
    ["podman", "info"],
    ["podman", "info"],
  ]);
  assert.equal(requests.length, 0);
  for (const { invoke } of [first, second]) {
    assert.equal(await invoke("web_search", { query }), "[]");
    assert.equal(requests.at(-1)?.origin, "http://127.0.0.1:45678");
  }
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
    [["podman", "stop", "--", "012345abcdef"]],
  );
});
