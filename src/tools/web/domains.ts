import { domainName, type WebConfig } from "./config.ts";
import { Blocklist } from "./hosts.ts";

export type Allows = (url: URL) => boolean;

export interface DomainFilter {
  allows: Allows;
  denied(hostname: string): boolean;
}

function matches(names: ReadonlySet<string>, hostname: string): boolean {
  let name = hostname;
  for (;;) {
    if (names.has(name)) return true;
    const dot = name.indexOf(".");
    if (dot < 0) return false;
    name = name.slice(dot + 1);
  }
}

export class WebPolicy {
  readonly searxngUrl: string | undefined;
  private readonly allowed: ReadonlySet<string> | undefined;
  private readonly denied: ReadonlySet<string>;
  private readonly blocklist = new Blocklist();

  constructor(config: WebConfig = {}) {
    this.searxngUrl = config.searxngUrl;
    if (config.allowedDomains) this.allowed = new Set(config.allowedDomains.map(domainName));
    this.denied = new Set(config.deniedDomains?.map(domainName));
  }

  async filter(signal?: AbortSignal): Promise<DomainFilter> {
    const blocked = await this.blocklist.load(signal);
    const denied = (host: string): boolean => matches(blocked, host) || matches(this.denied, host);
    const allows: Allows = (url) => {
      const host = url.hostname.toLowerCase().replace(/\.+$/, "");
      return !!host && !denied(host) && (!this.allowed || matches(this.allowed, host));
    };
    return { allows, denied };
  }
}
