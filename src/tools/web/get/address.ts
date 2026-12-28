import dns from "node:dns/promises";
import { BlockList, isIP } from "node:net";

// Only global unicast addresses are eligible for a model-supplied URL.
const reserved = new BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const)
  reserved.addSubnet(address, prefix);
const unicast = new BlockList();
unicast.addSubnet("2000::", 3, "ipv6");
reserved.addSubnet("2001::", 23, "ipv6");
reserved.addSubnet("2001:db8::", 32, "ipv6");
reserved.addSubnet("2002::", 16, "ipv6");
reserved.addSubnet("3fff::", 20, "ipv6");

function isPublic(address: string): boolean {
  if (isIP(address) === 4) return !reserved.check(address);
  return isIP(address) === 6 && unicast.check(address, "ipv6") && !reserved.check(address, "ipv6");
}

export async function publicAddress(hostname: string, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted();
  const host = hostname.replace(/^\[|\]$/g, "");
  // DNS lookup has no signal option. An expired request must never initiate a connection.
  const cancelled = Promise.withResolvers<never>();
  const abort = (): void => cancelled.reject(signal.reason);
  signal.addEventListener("abort", abort, { once: true });
  try {
    const addresses = await Promise.race([
      dns.lookup(host, { all: true, order: "ipv4first" }),
      cancelled.promise,
    ]);
    signal.throwIfAborted();
    const first = addresses[0];
    if (!first || addresses.some(({ address }: { address: string }): boolean => !isPublic(address)))
      throw new Error("Web GET requires a public IP address.");
    return first.address;
  } finally {
    signal.removeEventListener("abort", abort);
  }
}
