import assert from "node:assert/strict";
import type { TestContext } from "node:test";

const hosts = `# Number of unique domains: 2
127.0.0.1 localhost
0.0.0.0 0.0.0.0
0.0.0.0 blocked.example.org # test
0.0.0.0\tsocial.example.net
`;

export function webFixture(t: TestContext, respond?: (url: URL) => Response): URL[] {
  const requests: URL[] = [];
  const request: typeof fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    requests.push(url);
    assert.ok(init?.signal);
    assert.equal(init.redirect, "error");
    if (url.hostname === "raw.githubusercontent.com") {
      assert.equal(url.pathname, "/StevenBlack/hosts/master/alternates/gambling-porn-social/hosts");
      return new Response(hosts);
    }
    if (url.pathname === "/healthz") return new Response("OK");
    assert.ok(respond, "Unexpected web request");
    return respond(url);
  };
  t.mock.method(globalThis, "fetch", request);
  return requests;
}
