import http, { type IncomingMessage } from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import { publicAddress } from "./address.ts";

type Download =
  { kind: "redirect"; location: string } | { kind: "body"; html: boolean; text: string };

const maxBytes = 2 * 1024 * 1024;

async function receive(response: IncomingMessage): Promise<Download> {
  const { statusCode = 0, headers } = response;
  if ([301, 302, 303, 307, 308].includes(statusCode) && headers.location)
    return { kind: "redirect", location: headers.location };
  if (statusCode < 200 || statusCode >= 300)
    throw new Error(`Web GET returned HTTP ${statusCode}.`);
  const type = headers["content-type"]?.split(";")[0]?.trim().toLowerCase() ?? "";
  if (!type.startsWith("text/") && !/^application\/(?:[\w.-]+\+)?(?:json|xml)$/.test(type))
    throw new Error("Web GET requires a text, JSON or XML response.");
  if (headers["content-encoding"] && headers["content-encoding"] !== "identity")
    throw new Error("Unsupported response encoding.");
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of response) {
    if (!Buffer.isBuffer(chunk)) throw new Error("Invalid response chunk.");
    bytes += chunk.length;
    if (bytes > maxBytes) throw new Error("Web page exceeds 2 MiB.");
    chunks.push(chunk);
  }
  const charset = /charset=["']?([\w-]+)/i.exec(headers["content-type"] ?? "")?.[1];
  const text = new TextDecoder(charset).decode(Buffer.concat(chunks));
  return { kind: "body", html: type === "text/html" || type === "application/xhtml+xml", text };
}

export async function requestPage(url: URL, signal: AbortSignal): Promise<Download> {
  // Pin the checked address for this connection, preserving the origin for Host and TLS.
  const address = await publicAddress(url.hostname, signal);
  const transport = url.protocol === "https:" ? https : http;
  const response = await new Promise<IncomingMessage>(
    (resolve: (response: IncomingMessage) => void, reject: (error: Error) => void): void => {
      transport
        .get(
          {
            hostname: address,
            port: url.port || (url.protocol === "https:" ? 443 : 80),
            path: url.pathname + url.search,
            headers: { host: url.host, "user-agent": "Durandal", "accept-encoding": "identity" },
            ...(isIP(url.hostname) || url.hostname.startsWith("[")
              ? {}
              : { servername: url.hostname }),
            agent: false,
            signal,
          },
          resolve,
        )
        .once("error", reject);
    },
  );
  try {
    return await receive(response);
  } finally {
    response.destroy();
  }
}
