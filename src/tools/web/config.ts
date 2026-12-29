import { domainToASCII } from "node:url";
import { arr, obj, opt, type Static, str } from "@earendil-works/pi-schema";
import { httpUrl } from "./http.ts";

const domains = arr(str({ minLength: 1, maxLength: 254 }));
export const webSchema = obj({
  searxngUrl: opt(str({ minLength: 1 })),
  allowedDomains: opt(domains),
  deniedDomains: opt(domains),
});
export type WebConfig = Static<typeof webSchema>;

export function domainName(value: string): string {
  const name = domainToASCII(value).toLowerCase().replace(/\.$/, "");
  if (
    /[\s/\\?#%@:]/.test(value) ||
    !name ||
    name.length > 253 ||
    !name
      .split(".")
      .every((label: string): boolean => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
  )
    throw new Error("Expected a bare domain name in web.allowedDomains or web.deniedDomains.");
  return name;
}

export function searchEndpoint(value: string): URL {
  const url = httpUrl(value);
  if (!url || /[\s\\?#]/.test(value))
    throw new Error(
      "web.searxngUrl requires an HTTP(S) base URL without credentials, query or fragment.",
    );
  const path = url.pathname.replace(/\/+$/, "");
  url.pathname = path.endsWith("/search") ? path : `${path}/search`;
  return url;
}

export function validateWebConfig(config: WebConfig): void {
  if (config.searxngUrl !== undefined) searchEndpoint(config.searxngUrl);
  for (const name of config.allowedDomains ?? []) domainName(name);
  for (const name of config.deniedDomains ?? []) domainName(name);
}
