import { domainToASCII } from "node:url";
import { arr, compile, nullable, obj, opt, str, unknown } from "@earendil-works/pi-schema";
import type { DomainFilter } from "../domains.ts";
import { httpUrl } from "../http.ts";
import type { Search } from "./schema.ts";

const response = compile(obj({ results: arr(unknown()) }, { open: true }));
const text = opt(nullable(str()));
const result = compile(
  obj(
    {
      url: str({ maxLength: 4096 }),
      title: text,
      content: text,
      publishedDate: text,
      pubdate: text,
    },
    { open: true },
  ),
);

const hour = 3600000;
const day = 24 * hour;
const ages = { hour, day, week: day * 7, month: day * 30, year: day * 365 };

function published(value: string): number {
  // SearXNG can emit an ISO datetime without a zone. The container uses UTC.
  const naive = /^\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d(?:\.\d+)?$/.test(value);
  return Date.parse(naive ? `${value.replace(" ", "T")}Z` : value);
}

// A result can carry additional destinations in its snippet or a redirect parameter.
function hasBlockedLink(text: string, filter: DomainFilter): boolean {
  for (const [link] of text.matchAll(/https?:\/\/[^\s<>"'(),]+/gi)) {
    const url = httpUrl(link);
    if (!url || !filter.allows(url)) return true;
  }
  // Check bare domain mentions too, without treating filenames as allowlist targets.
  for (const [word] of text.matchAll(/[\p{L}\p{N}_.-]+/gu)) {
    if (!word.includes(".") || word.length > 254) continue;
    const host = domainToASCII(word).toLowerCase().replace(/\.+$/, "");
    if (host && filter.denied(host)) return true;
  }
  return false;
}

export function results(
  value: unknown,
  { freshness, limit = 5 }: Search,
  filter: DomainFilter,
  now: number,
): string[] {
  if (!response.check(value)) throw new Error("Invalid SearXNG search response.");
  const seen = new Set<string>();
  const rows: string[] = [];
  let bytes = 2;
  for (const item of value.results) {
    if (!result.check(item)) continue;
    const url = httpUrl(item.url);
    if (!url || !filter.allows(url) || seen.has(url.href)) continue;
    const date = published(item.publishedDate || item.pubdate || "");
    if (freshness && !(date >= now - ages[freshness] && date <= now)) continue;
    const title = item.title?.trim().slice(0, 300) ?? "";
    const snippet = item.content?.trim().slice(0, 1000) ?? "";
    if (
      hasBlockedLink(title, filter) ||
      hasBlockedLink(snippet, filter) ||
      hasBlockedLink(url.pathname, filter) ||
      [...url.searchParams.values()].some((value: string): boolean => hasBlockedLink(value, filter))
    )
      continue;
    const row = JSON.stringify({
      url: url.href,
      title,
      snippet,
      ...(Number.isFinite(date) && { publishedDate: new Date(date).toISOString() }),
    });
    // Preserve valid JSON within the harness output budget.
    bytes += Buffer.byteLength(row) + 1;
    if (bytes > 50 * 1024) break;
    seen.add(url.href);
    rows.push(row);
    if (rows.length === limit) break;
  }
  return rows;
}
