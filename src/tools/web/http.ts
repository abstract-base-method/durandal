export function httpUrl(value: string, base?: URL): URL | undefined {
  if (value.length > 8192 || (!base && !/^https?:\/\//i.test(value))) return;
  const url = URL.parse(value, base?.href);
  if (!url || (url.protocol !== "http:" && url.protocol !== "https:")) return;
  if (url.username || url.password || !url.hostname || url.hostname.length > 254) return;
  return url;
}

export function deadline(signal: AbortSignal | undefined, milliseconds: number): AbortSignal {
  const timeout = AbortSignal.timeout(milliseconds);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

// Enforce the limit on decoded bytes even when Content-Length is absent or compressed.
export async function readBody(response: Response, maximum: number): Promise<string> {
  if (!response.body) throw new Error("Missing HTTP response body.");
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > maximum) throw new Error("HTTP response too large.");
    text += decoder.decode(chunk, { stream: true });
  }
  return text + decoder.decode();
}
