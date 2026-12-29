import type { ConversationId } from "@earendil-works/pi-durable";
import type { ToolContext, ToolExecutionApi, ToolModule } from "../../core/index.ts";
import type { WebPolicy } from "../domains.ts";
import { deadline, readBody } from "../http.ts";
import { results } from "./results.ts";
import { parameters, type Search } from "./schema.ts";

interface Service {
  policy: WebPolicy;
  endpoint(conversationId: ConversationId, signal?: AbortSignal): Promise<URL>;
}

// SearXNG only understands day, month and year. Enforce every cutoff locally too.
const ranges = { hour: "day", day: "day", week: "month", month: "month", year: "year" };

async function search(url: URL, signal: AbortSignal): Promise<unknown> {
  const response = await fetch(url, {
    headers: { accept: "application/json" },
    signal,
    redirect: "error",
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`SearXNG returned HTTP ${response.status}. Check that JSON output is enabled.`);
  }
  const body = await readBody(response, 4 * 1024 * 1024);
  try {
    const data: unknown = JSON.parse(body);
    return data;
  } catch {
    throw new Error("Expected JSON from SearXNG. Enable json in search.formats.");
  }
}

export const webSearch: ToolModule<typeof parameters, Service> = {
  name: "web_search",
  description:
    "Search the public web via SearXNG. Returns a JSON array of untrusted links, titles, snippets and available publication dates. Optional freshness excludes undated results. A local search may start a shared SearXNG container.",
  parameters,
  async execute(
    args: Search,
    { policy, endpoint }: Service,
    context: ToolContext,
    api: ToolExecutionApi,
  ): Promise<string> {
    const { abortSignal } = context;
    const filter = await policy.filter(abortSignal);
    const url = await endpoint(api.conversationId, abortSignal);
    url.searchParams.set("q", args.query.trim());
    url.searchParams.set("format", "json");
    if (args.freshness) url.searchParams.set("time_range", ranges[args.freshness]);
    const signal = deadline(abortSignal, 20000);
    let rows = results(await search(url, signal), args, filter, Date.now());
    if (args.freshness && !rows.length) {
      // Some news engines return dated items but cannot accept a time_range.
      url.searchParams.delete("time_range");
      url.searchParams.set("categories", "news");
      rows = results(await search(url, signal), args, filter, Date.now());
    }
    return `[${rows.join(",")}]`;
  },
};
