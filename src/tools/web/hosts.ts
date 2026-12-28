import { deadline, readBody } from "./http.ts";

const source =
  "https://raw.githubusercontent.com/StevenBlack/hosts/master/alternates/gambling-porn-social/hosts";

function parseHosts(text: string): ReadonlySet<string> {
  const count = /^# Number of unique domains: ([\d,]+)\r?$/m.exec(text)?.[1];
  const names = new Set<string>();
  for (const match of text.matchAll(/^0\.0\.0\.0[ \t]+([^\s#]+)/gm)) {
    const name = match[1]?.toLowerCase().replace(/\.$/, "");
    if (name && name !== "0.0.0.0") names.add(name);
  }
  // The standard hosts-file preamble includes a self-entry for 0.0.0.0.
  if (!names.size || names.size !== Number(count?.replaceAll(",", "")))
    throw new Error("Invalid or incomplete StevenBlack hosts file.");
  return names;
}

export class Blocklist {
  private cached?: { expires: number; names: ReadonlySet<string> };

  async load(signal?: AbortSignal): Promise<ReadonlySet<string>> {
    signal?.throwIfAborted();
    if (this.cached && this.cached.expires > Date.now()) return this.cached.names;
    try {
      const response = await fetch(source, { signal: deadline(signal, 20000), redirect: "error" });
      if (response.status !== 200) {
        await response.body?.cancel();
        throw new Error("Cannot download StevenBlack hosts file.");
      }
      const names = parseHosts(await readBody(response, 16 * 1024 * 1024));
      this.cached = { expires: Date.now() + 3600000, names };
      return names;
    } catch (cause) {
      signal?.throwIfAborted();
      throw new Error("Cannot verify the StevenBlack blocklist. Web access blocked.", { cause });
    }
  }
}
